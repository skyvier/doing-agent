import { strict as assert } from "node:assert";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FakeToolCallingModel } from "langchain";
import { worklogAgent } from "../src/agent.ts";
import { Doing } from "../src/worklog.ts";

test("finishes a historical nine-hour entry at the requested time", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "doing-finish-eval-"));
  const config = join(directory, "config.yml");
  const previousEnvironment = { HOME: process.env.HOME, DOING_CONFIG: process.env.DOING_CONFIG };
  context.after(async () => {
    for (const [key, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(directory, { recursive: true, force: true });
  });
  process.env.HOME = directory;
  process.env.DOING_CONFIG = config;
  await writeFile(config, "backup_dir: ~/backups\ninteraction:\n  confirm_longer_than: 5h\n");

  const log = new Doing(join(directory, "worklog.md"));
  const title = "Organize photo archive";
  await log.add(title, new Date("2024-02-13T08:00"));
  const [original] = await log.entries();
  assert.equal(original.date.slice(0, 16), "2024-02-13 08:00");
  assert.equal(original.end_date, "");

  const model = new FakeToolCallingModel({
    toolCalls: [
      [{ name: "search_worklog", args: { query: title, unfinished: true } }],
      [{ name: "edit_worklog_entries", args: {
        edits: [{ id: original.id, action: "finish", value: "2024-02-13T17:00" }],
      } }],
    ],
  });
  const chat = worklogAgent(model, log, async () => assert.fail("Finishing needs no agent approval"), () => {});
  const reply = await chat(`Finish "${title}" on February 13, 2024 at 17:00.`);

  const entries = await log.entries();
  assert.equal(entries.length, 1);
  const [finished] = entries;
  assert.equal(finished.date, original.date);
  assert.equal(finished.end_date.slice(0, 16), "2024-02-13 17:00", reply);
});
