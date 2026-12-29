import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);

export interface Entry {
  id: string;
  section: string;
  title: string;
  note: string;
  date: string;
  end_date: string;
}

export const actions = [
  "finish", "set_start", "set_interval", "reopen", "cancel", "rename",
  "append_note", "replace_note", "tag", "untag", "move", "delete",
] as const;
export type Edit = { action: (typeof actions)[number]; value?: string; end?: string };

export function localDate(date = new Date()): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function timestamp(date: Date): string {
  if (!Number.isFinite(date.getTime())) throw new Error("Provide a valid local date and time.");
  return `${localDate(date)} ${date.toTimeString().slice(0, 5)}`;
}

export function parseLocalTime(value: string): Date {
  const date = new Date(value);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || timestamp(date).replace(" ", "T") !== value) {
    throw new Error("Provide a valid local timestamp in YYYY-MM-DDTHH:mm format.");
  }
  return date;
}

function line(value: string): string {
  if (!value.trim() || /[\x00-\x1f\x7f]/u.test(value)) throw new Error("Use nonempty text on one line.");
  return value.trim();
}

export function totals(entries: Entry[], now = new Date()) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  let completed = 0;
  let ongoing = 0;
  for (const entry of entries) {
    const start = new Date(entry.date).getTime();
    if (entry.end_date) {
      const end = Math.min(now.getTime(), new Date(entry.end_date).getTime());
      completed += Math.max(0, end - Math.max(start, midnight.getTime()));
    } else if (start >= midnight.getTime() && !/(?:^|\s)@(done|todo|cancelled)\b/i.test(entry.title)) {
      ongoing += Math.max(0, now.getTime() - start);
    }
  }
  return { completed: Math.floor(completed / 60_000), ongoing: Math.floor(ongoing / 60_000) };
}

export function needsApproval(edit: Edit): boolean {
  return ["delete", "replace_note", "reopen", "cancel"].includes(edit.action);
}

function shellQuote(value: string): string {
  // Doing launches its editor through Ruby's shell. Quote only trusted executable paths.
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

/** The model never supplies command names, flags, executable paths, or environment. */
export class Doing {
  private readonly file?: string;
  constructor(file?: string) { this.file = file; }

  private async run(args: string[], yes = false, editor?: { oldTitle: string; newTitle: string }) {
    const options = ["--no-color", "--no-pager", yes ? "--yes" : "--no"];
    if (this.file) options.push("--doing_file", resolve(this.file));
    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([key]) => !/^(AZURE_|OPENAI_|LANGSMITH_|LANGCHAIN_)/.test(key)));
    if (editor) {
      const script = fileURLToPath(new URL("./entry-editor.ts", import.meta.url));
      env.EDITOR = [process.execPath, script].map(shellQuote).join(" ");
      env.DOING_EDITOR_TEST = "1";
      env.DOING_AGENT_EDIT = JSON.stringify(editor);
    }
    try {
      const { stdout } = await execute("doing", [...options, ...args], { timeout: 15_000, env, maxBuffer: 8_000_000 });
      return stdout.trimEnd();
    } catch (error) {
      const failure = error as { stderr?: string; code?: string };
      throw new Error(failure.stderr?.trim() || (failure.code === "ENOENT"
        ? "Doing was not found on PATH." : "Doing could not complete the operation."));
    }
  }

  async today() {
    return await this.run(["today"]) || "No entries today.";
  }

  /** Read the same daily view as the CLI, using its structured output. */
  todayEntries() {
    return this.read(["today"]);
  }

  private async read(args: string[]): Promise<Entry[]> {
    const output = await this.run([...args, "--output=json"]);
    return output ? (JSON.parse(output) as { items: Entry[] }).items.map(({ id, section, title, note, date, end_date }) =>
      ({ id, section, title, note, date, end_date })) : [];
  }

  entries() {
    return this.read(["show", "--section=All"]);
  }

  async add(title: string, start: Date, end?: Date, section = "Currently") {
    if (end && timestamp(end) <= timestamp(start)) throw new Error("End must be after start.");
    const timing = end ? `--from=${timestamp(start)} to ${timestamp(end)}` : `--back=${timestamp(start)}`;
    await this.run(["now", `--section=${line(section)}`, timing, "--", this.newTitle(title)]);
  }

  private newTitle(title: string) {
    if (/(?:^|\s)@done\b/i.test(title)) throw new Error("Set completion using an end time.");
    return line(title);
  }

  /** Doing can finish and start at one timestamp when the target is last. */
  async switchTo(entry: Entry, title: string, at: Date) {
    const time = timestamp(at);
    if (time <= timestamp(new Date(entry.date)) || /(?:^|\s)@done\b/i.test(entry.title)) {
      throw new Error("Switch time must follow the start of an unfinished entry.");
    }
    const [last] = await this.read(["last", `--section=${entry.section}`]);
    const peers = (await this.entries()).filter((candidate) =>
      candidate.section === entry.section && candidate.date === entry.date);
    if (JSON.stringify(last) !== JSON.stringify(entry) || peers.length !== 1) {
      throw new Error("Doing can switch only from the latest unambiguous entry in the section.");
    }
    await this.run(["now", `--section=${entry.section}`, `--back=${time}`, "--finish_last", "--", this.newTitle(title)]);
  }

  /** Refuse stale snapshots or multiple matches before invoking a mutation. */
  async change(entry: Entry, edit: Edit, approved = false) {
    if (needsApproval(edit) && !approved) throw new Error("This change requires approval.");
    const literalTitle = entry.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("/", "\\x2f");
    // Doing searches the title followed by the note, whose first line starts with two tabs.
    const selector = [`--section=${entry.section}`, "--case=sensitive", `--search=/\\A${literalTitle}(?=\\t\\t|\\z)/`];
    const matches = await this.read(["show", ...selector]);
    if (matches.length !== 1 || JSON.stringify(matches[0]) !== JSON.stringify(entry)) {
      throw new Error("The entry changed or Doing could not select it uniquely. Search again.");
    }
    const value = edit.value ?? "";
    switch (edit.action) {
      case "delete":
        await this.run(["last", ...selector, "--delete"], true);
        break;
      case "rename":
        if (/@/.test(value)) throw new Error("Provide the new title without tags.");
        await this.run(["last", ...selector, "--editor"], false, { oldTitle: entry.title, newTitle: line(value) });
        break;
      case "append_note":
      case "replace_note": {
        const replace = edit.action === "replace_note";
        if (!replace && !value.trim()) throw new Error("Enter a note to append.");
        if (/[\x00-\x08\x0b-\x1f\x7f]/.test(value)) throw new Error("Unsupported control character in note.");
        await this.run(["note", ...selector, ...(replace ? ["--remove"] : []), ...(value ? ["--", value] : [])]);
        break;
      }
      case "tag":
      case "untag":
        if (!/^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(value) || /^done$/i.test(value)) {
          throw new Error("Enter a single tag name. Use the time operations for @done.");
        }
        await this.run(["tag", ...selector, "--count=1", ...(edit.action === "untag" ? ["--remove"] : []), "--", value]);
        break;
      case "move":
        await this.run(["move", ...selector.slice(1), "--no-label", `--to=${line(value)}`, "--", entry.section]);
        break;
      case "reopen":
      case "cancel":
        await this.run(["finish", ...selector, "--update", edit.action === "reopen" ? "--remove" : "--no-date", "1"]);
        break;
      case "finish":
      case "set_start":
      case "set_interval": {
        const time = timestamp(parseLocalTime(value));
        const start = timestamp(new Date(entry.date));
        const end = entry.end_date && timestamp(new Date(entry.end_date));
        if (edit.action === "finish" && time > start) {
          // The explicit finish time answers Doing's long-duration confirmation.
          await this.run(["finish", ...selector, "--update", `--at=${time}`, "1"], true);
        } else if (edit.action === "set_start" && (!end || time < end)) {
          await this.run(["reset", ...selector, "--no-resume", time]);
        } else if (edit.action === "set_interval") {
          const newEnd = timestamp(parseLocalTime(edit.end ?? ""));
          if (newEnd <= time) throw new Error("End must be after start.");
          await this.run(["reset", ...selector, `--from=${time} to ${newEnd}`]);
        } else {
          throw new Error("End must be after start.");
        }
      }
    }
    if ((await this.entries()).some((current) => JSON.stringify(current) === JSON.stringify(entry))) {
      throw new Error("Doing left the selected entry unchanged.");
    }
  }

  async history(action: "undo" | "redo", approved: boolean) {
    if (!approved) throw new Error("This change requires approval.");
    const options = this.file ? [`--file=${resolve(this.file)}`] : [];
    await this.run([action, ...options, "1"], true);
  }
}
