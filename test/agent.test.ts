import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FakeToolCallingModel } from "langchain";
import { AzureChatOpenAI, ChatOpenAI } from "@langchain/openai";
import { azureModel, worklogAgent } from "../src/agent.ts";
import { Doing } from "../src/worklog.ts";

test("Azure model can be constructed from deployment settings", () => {
  const model = azureModel({
    AZURE_OPENAI_ENDPOINT: "https://example.openai.azure.com",
    AZURE_OPENAI_DEPLOYMENT: "test-deployment",
    AZURE_OPENAI_API_KEY: "test-key",
  });
  assert.ok(model instanceof AzureChatOpenAI);
  assert.equal(model.azureOpenAIApiDeploymentName, "test-deployment");
});

test("Azure v1 uses Responses with the deployment name as model", () => {
  const model = azureModel({
    AZURE_OPENAI_ENDPOINT: "https://example.openai.azure.com/openai/v1",
    AZURE_OPENAI_DEPLOYMENT: "test-codex-deployment",
    AZURE_OPENAI_API_KEY: "test-key",
  });
  assert.ok(model instanceof ChatOpenAI);
  assert.equal(model.useResponsesApi, true);
  assert.equal(model.model, "test-codex-deployment");
});

test("one prompt can add multiple entries in successive tool calls", async () => {
  const added: string[] = [];
  const log = new Doing();
  log.add = async (title) => { added.push(title); };
  const model = new FakeToolCallingModel({
    toolCalls: [
      [{ name: "add_worklog_entry", args: { title: "First meeting" } }],
      [{ name: "add_worklog_entry", args: { title: "Second meeting" } }],
    ],
  });
  const chat = worklogAgent(model, log, async () => assert.fail("Adding an entry needs no approval"), () => {});

  await chat("Add First meeting and Second meeting.");

  assert.deepEqual(added, ["First meeting", "Second meeting"]);
});

test("a failed write blocks further writes until the next prompt", async () => {
  const attempted: string[] = [];
  const log = new Doing();
  log.add = async (title) => {
    attempted.push(title);
    if (title === "Failed entry") throw new Error("Write failed");
  };
  const model = new FakeToolCallingModel({
    toolCalls: [
      [{ name: "add_worklog_entry", args: { title: "Failed entry" } }],
      [{ name: "add_worklog_entry", args: { title: "Blocked entry" } }],
      [],
      [{ name: "add_worklog_entry", args: { title: "Next prompt entry" } }],
    ],
  });
  const chat = worklogAgent(model, log, async () => assert.fail("Adding an entry needs no approval"), () => {});

  await chat("Add two entries.");
  assert.deepEqual(attempted, ["Failed entry"]);
  await chat("Add Next prompt entry.");
  assert.deepEqual(attempted, ["Failed entry", "Next prompt entry"]);
});

test("successive history calls ask separately and a decline blocks further writes", async () => {
  const approvals: string[][] = [];
  const revisions: string[] = [];
  const log = new Doing();
  log.history = async (action) => { revisions.push(action); };
  const model = new FakeToolCallingModel({
    toolCalls: [
      [{ name: "worklog_history", args: { action: "undo" } }],
      [{ name: "worklog_history", args: { action: "redo" } }],
      [{ name: "worklog_history", args: { action: "undo" } }],
    ],
  });
  const chat = worklogAgent(model, log, async (changes) => {
    approvals.push(changes);
    return approvals.length === 1;
  }, () => {});

  await chat("Undo, redo, then undo.");

  assert.deepEqual(approvals, [
    ["undo the most recent Doing log revision"],
    ["redo the most recent Doing log revision"],
  ]);
  assert.deepEqual(revisions, ["undo"]);
});

test("a partially applied edit batch blocks the next write", async () => {
  const attempted: string[] = [];
  const log = new Doing();
  log.entries = async () => ["first", "second"].map((id) => ({
    id, title: id, date: "2026-12-15 09:00", section: "Currently", note: "", end_date: "",
  }));
  log.change = async (entry) => {
    attempted.push(entry.id);
    if (entry.id === "second") throw new Error("Write failed");
  };
  log.add = async (title) => { attempted.push(title); };
  const model = new FakeToolCallingModel({
    toolCalls: [
      [{ name: "edit_worklog_entries", args: { edits: [
        { id: "first", action: "rename", value: "First meeting" },
        { id: "second", action: "rename", value: "Second meeting" },
      ] } }],
      [{ name: "add_worklog_entry", args: { title: "Blocked entry" } }],
    ],
  });
  const chat = worklogAgent(model, log, async () => true, () => {});

  await chat("Rename the two entries and add another.");

  assert.deepEqual(attempted, ["first", "second"]);
});

test("LangChain routes deletion through the approval callback", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "doing-agent-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const log = new Doing(join(directory, "worklog.md"));
  await log.add("Review target", new Date());
  const [entry] = await log.entries();

  for (const approved of [false, true]) {
    const model = new FakeToolCallingModel({
      toolCalls: [[{ name: "edit_worklog_entries", args: { edits: [{ id: entry.id, action: "delete" }] } }]],
    });
    let requests = 0;
    const chat = worklogAgent(model, log, async (changes) => {
      requests++;
      assert.match(changes.join("\n"), /delete.*Review target/);
      assert.equal((await log.entries()).length, 1);
      return approved;
    }, () => {});
    await chat("Delete Review target.");
    assert.equal(requests, 1);
    assert.equal((await log.entries()).length, approved ? 0 : 1);
  }
});
