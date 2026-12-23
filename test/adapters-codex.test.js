import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import codex from "../src/adapters/codex.js";

const AT = "2026-03-10T12:00:00.000Z";
const END = "2026-03-10T12:05:00.000Z";
const line = (type, payload, timestamp = AT) => JSON.stringify({ type, timestamp, payload }) + "\n";
const event = (type, extra = {}, timestamp) => line("event_msg", { type, ...extra }, timestamp);
const meta = (id, originator = "codex") => line("session_meta",
  { id, originator, timestamp: AT, cwd: "/work/demo", git: { branch: "sample" } });
const prompt = line("response_item", { type: "message", role: "user", content: [
  { type: "input_text", text: "# AGENTS.md instructions for the project\n\n<INSTRUCTIONS>Noise</INSTRUCTIONS>\n" +
    "<environment_context>Noise</environment_context>\nImplement the calculator" },
] });

test("Codex reads first-line metadata, recent turn markers and the current quota", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "waitdeck-codex-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  let now = Date.parse(END);
  const env = { home, now: () => now };
  const root = join(home, ".codex"), day = join(root, "sessions", "2026", "03", "10");
  assert.equal((await codex.detect(env)).found, false);
  mkdirSync(day, { recursive: true });
  const write = (name, text, time = now) => {
    const path = join(day, name + ".jsonl");
    writeFileSync(path, text);
    utimesSync(path, new Date(time), new Date(time));
    return path;
  };
  const active = write("active", meta("active") + prompt +
    line("unrelated", { padding: "z".repeat(2 * 1024 * 1024 + 128) }) +
    event("task_started", { turn_id: "one", started_at: Date.parse(AT) / 1000 }) + prompt +
    "malformed record\n" +
    line("turn_context", { model: "gpt-6.2-sol" }) +
    event("token_count", { rate_limits: { primary: { used_percent: 32, resets_at: Date.parse(END) / 1000 },
      secondary: { used_percent: 81, resets_at: Date.parse(END) / 1000 } } }) +
    event("item_completed", { item: { type: "FileChange", changes: { "src/index.js": { type: "add", content: "a\nb\n" } } } }) +
    event("item_completed", { item: { type: "CommandExecution", command: "secret command" } }));
  write("duplicate", meta("duplicate", "T3 Code") + event("task_started") + prompt);
  write("empty", meta("empty") + event("task_started"));
  write("old", meta("old") + event("task_started") + prompt, now - 8 * 86400_000);
  write("stale", meta("stale") + event("task_started") + prompt, now - 11 * 60_000);

  const database = new DatabaseSync(join(root, "state_5.sqlite"));
  try { database.exec("CREATE TABLE threads (id, title); INSERT INTO threads VALUES ('active', 'Calculator')"); }
  finally { database.close(); }
  const rows = await codex.list(env);
  assert.equal(rows.length, 2);
  const current = rows.find((row) => row.nativeId === "active");
  assert.equal(current.title, "Calculator");
  assert.equal(current.state, "working");
  assert.equal(current.model, "Sol 6.2");
  assert.equal(current.branch, "sample");
  assert.equal(current.turns[0].asked, "Implement the calculator");
  assert.deepEqual(current.quota, { usedPercent: 81, resetsAt: END });
  assert.deepEqual(current.edits, [{ path: "/work/demo/src/index.js", at: AT, added: 2, removed: 0 }]);
  assert.deepEqual(current.activity, { code: "command", detail: null });
  const stale = rows.find((row) => row.nativeId === "stale");
  assert.equal(stale.state, "unknown");
  assert.equal(stale.title, "Implement the calculator");
  assert.equal((await codex.send(env, "active", "reply")).result, "unsupported");

  appendFileSync(active, event("task_complete", { turn_id: "one", last_agent_message: "**Ready.**" }, END));
  utimesSync(active, new Date(now), new Date(now));
  const ended = (await codex.list(env)).find((row) => row.nativeId === "active");
  assert.equal(ended.state, "done");
  assert.equal(ended.closed, false);
  now += 3 * 86400_000;
  assert.equal((await codex.list(env)).find((row) => row.nativeId === "active").closed, true);
  assert.equal(ended.turns[0].state, "done");
  assert.equal(ended.turns[0].endedAt, END);
  assert.equal(ended.lastText, "**Ready.**");
  now += 5 * 86400_000;
  assert.deepEqual(await codex.list(env), []);
});
