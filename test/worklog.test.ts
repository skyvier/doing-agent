import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Doing, totals } from "../src/worklog.ts";

test("edits a disposable Doing log and refuses unapproved deletion", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "doing-agent-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const log = new Doing(join(directory, "worklog.md"));
  const start = new Date();
  start.setHours(8, 0, 0, 0);
  const end = new Date(start.getTime() + 60 * 60_000);
  await log.add("Original", start, end);
  let [entry] = await log.entries();
  assert.deepEqual(totals([entry], end), { completed: 60, ongoing: 0 });
  await log.change(entry, { action: "append_note", value: "A note" });
  [entry] = await log.entries();
  assert.match(entry.note, /A note/);
  await log.change(entry, { action: "rename", value: "Renamed" });
  [entry] = await log.entries();
  assert.match(entry.title, /^Renamed @done/);
  assert.match(entry.note, /A note/);
  await log.change(entry, { action: "move", value: "Archive" });
  [entry] = await log.entries();
  assert.equal(entry.section, "Archive");
  await assert.rejects(log.change(entry, { action: "delete" }), /approval/i);
  await log.change(entry, { action: "delete" }, true);
  assert.deepEqual(await log.entries(), []);
});

test("switches at a shared minute and refuses a stale target", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "doing-agent-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const log = new Doing(join(directory, "worklog.md"));
  const start = new Date();
  start.setHours(8, 0, 0, 0);
  const boundary = new Date(start.getTime() + 60 * 60_000);
  await log.add("Previous", start);
  const [previous] = await log.entries();
  await log.switchTo(previous, "Current", boundary);
  const [finished, current] = await log.entries();
  assert.equal(finished.end_date, current.date);
  assert.equal(current.end_date, "");
  await assert.rejects(log.switchTo(previous, "Unexpected", boundary), /latest/);
  assert.equal((await log.entries()).length, 2);
});
