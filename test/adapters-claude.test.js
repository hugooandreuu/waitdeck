import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import claude from "../src/adapters/claude.js";

const ID = "11111111-2222-4333-8444-555555555555";
const OTHER = "22222222-3333-4444-8555-666666666666";
const DUPLICATE = "33333333-4444-4555-8666-777777777777";
const EMPTY = "44444444-5555-4666-8777-888888888888";
const OLD = "55555555-6666-4777-8888-999999999999";
const AT = "2026-03-10T12:00:00.000Z";
const END = "2026-03-10T12:05:00.000Z";
const user = (content, extra = {}) => ({ type: "user", timestamp: AT, cwd: "/work/demo", gitBranch: "sample",
  message: { content }, ...extra });
const assistant = (content, stop_reason, extra = {}) => ({ type: "assistant", timestamp: END,
  message: { model: "claude-opus-5-6", content, stop_reason }, ...extra });
const line = (row) => JSON.stringify(row) + "\n";

test("Claude combines live status and bounded logs, excluding duplicates and empty sessions", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "waitdeck-claude-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const project = join(home, ".claude", "projects", "demo");
  let now = Date.parse(END), calls = 0, live = [
    { sessionId: ID, status: "waiting", waitingFor: "permission", startedAt: AT },
    { sessionId: DUPLICATE, status: "busy" },
  ];
  const env = { home, platform: process.platform, now: () => now, run: async (_cmd, args) => {
    assert.deepEqual(args, ["agents", "--json"]);
    calls++;
    return { code: 0, stdout: JSON.stringify(live) };
  } };
  assert.equal((await claude.detect(env)).found, false);
  mkdirSync(join(project, ID, "subagents"), { recursive: true });

  const file = (id) => join(project, id + ".jsonl");
  const write = (id, text) => {
    writeFileSync(file(id), text);
    utimesSync(file(id), new Date(now), new Date(now));
  };
  const content = [
    line(user("<system-reminder>Internal noise</system-reminder>\nImplement the widget")),
    line({ type: "system", subtype: "compact_boundary", timestamp: AT }),
    line(user("Polish the widget")),
    "{broken json\n",
    line(assistant([
      { type: "tool_use", id: "edit-1", name: "Edit", input: { file_path: "src/widget.js" } },
      { type: "tool_use", id: "edit-2", name: "Write", input: { file_path: "src/failed.js" } },
      { type: "tool_use", id: "shell", name: "Bash", input: { command: "secret command" } },
    ], "tool_use")),
    line(user([{ type: "tool_result", tool_use_id: "edit-2", is_error: true, content: "failed" }])),
    line(assistant([{ type: "text", text: "*The widget is ready.*" }], "end_turn")),
  ];
  write(ID, content[0] + line({ type: "attachment", padding: "z".repeat(900 * 1024) }) + content.slice(1).join(""));
  writeFileSync(join(project, ID, "subagents", "agent-fake.jsonl"), line(user("Work on another task")));
  write(OTHER, line(user("Investigate the example")) + line(assistant([{ type: "text", text: "Still looking" }], "tool_use")));
  write(DUPLICATE, line(user("Do not duplicate this", { entrypoint: "t3-code" })) + content.join(""));
  write(EMPTY, line(assistant([{ type: "text", text: "Greeting" }], "end_turn")));
  write("66666666-7777-4888-8999-aaaaaaaaaaaa", line(user("Run by a script", { entrypoint: "sdk-cli" })));
  write(OLD, line(user("Old request")));
  utimesSync(file(OLD), new Date(now - 8 * 86400_000), new Date(now - 8 * 86400_000));

  const rows = await claude.list(env);
  assert.equal(rows.length, 2);
  const session = rows.find((row) => row.nativeId === ID);
  assert.equal(session.title, "Implement the widget");
  assert.equal(session.state, "waiting_permission");
  assert.equal(session.reply, "none");
  assert.equal(session.model, "Opus 5.6");
  assert.equal(session.lastText, "*The widget is ready.*");
  assert.equal(session.compactions, 1);
  assert.deepEqual(session.edits, [{ path: "/work/demo/src/widget.js", at: END, added: null, removed: null }]);
  assert.deepEqual(session.counts, { commands: 1, files: 1, searches: 0, subagents: 1 });
  assert.equal(rows.find((row) => row.nativeId === OTHER).state, "unknown");
  assert.equal((await claude.list(env)).length, 2);
  assert.equal(calls, 1);
  live = [];
  now += 3_000;
  assert.equal((await claude.list(env)).find((row) => row.nativeId === ID).state, "done");
  appendFileSync(file(ID), line(user("Open another turn")));
  utimesSync(file(ID), new Date(now), new Date(now));
  assert.equal((await claude.list(env)).find((row) => row.nativeId === ID).state, "unknown");
  assert.equal((await claude.list(env)).find((row) => row.nativeId === ID).closed, false);
  now += 3 * 86400_000;
  assert.equal((await claude.list(env)).find((row) => row.nativeId === ID).closed, true);
  assert.deepEqual(await claude.send(env, ID, "Reply"), { result: "unsupported", detail: null });
});
