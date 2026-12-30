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
  const env = { home, platform: "linux", now: () => now, run: async (_cmd, args) => {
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
  mkdirSync(join(project, OTHER));
  writeFileSync(join(project, OTHER, "subagents"), "not a folder");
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

async function readOne(t, text, live = [], extra = {}) {
  const home = mkdtempSync(join(tmpdir(), "waitdeck-claude-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const project = join(home, ".claude", "projects", "demo");
  mkdirSync(project, { recursive: true });
  const file = join(project, ID + ".jsonl");
  writeFileSync(file, text);
  utimesSync(file, new Date(END), new Date(END));
  const env = { home, platform: "linux", now: () => Date.parse(END), run: async () => ({ code: 0, stdout: JSON.stringify(live) }), ...extra };
  return (await claude.list(env))[0];
}
const say = (text, stop = "end_turn", extra) => line(assistant([{ type: "text", text }], stop, extra));

test("Claude edit evidence is private and a failed tool cannot supply a version", async t => {
  const edit = text => line(user("Change the banner", {uuid:"user-turn"})) + line(assistant([
    { type:"tool_use", id:"edit", name:"Edit", input:{ file_path:"banner.js", old_string:"old", new_string:text } },
  ], "tool_use"));
  const ended = failed => line(user([{ type:"tool_result", tool_use_id:"edit", is_error:failed, content:"Result" }])) + say("Done.");
  const a = await readOne(t,edit("fixture-one")+ended(false)), b = await readOne(t,edit("fixture-two")+ended(false));
  assert.ok(a.editLog[0].turn && a.editLog[0].patch);
  assert.notEqual(a.editLog[0].patch,b.editLog[0].patch);
  assert.doesNotMatch(JSON.stringify(a.editLog),/banner|fixture-one|user-turn/);
  assert.deepEqual((await readOne(t,edit("fixture-one")+ended(true))).editLog,[]);
  assert.equal((await readOne(t,edit("fixture-one"))).editLog[0].patch,null);
});

test("Claude never drops a second applied edit from the version when its path is missing", async t => {
  const entry = line(user("Change the banner", {uuid:"user-turn"})) + line(assistant([
    { type:"tool_use", id:"a", name:"Edit", input:{file_path:"banner.js",old_string:"A",new_string:"B"} },
    { type:"tool_use", id:"b", name:"Write", input:{content:"omitted"} },
  ], "tool_use")) + line(user(["a","b"].map(tool_use_id=>({type:"tool_result",tool_use_id,content:"Result"})))) + say("Done.");
  const s = await readOne(t,entry);
  assert.equal(s.edits.length,1);
  assert.equal(s.counts.files,1);
  assert.equal(s.editLog.length,2);
  assert.equal(s.editLog[1].patch,null);
});

test("Claude attributes changes to the editing messages, ignoring failed edits and later replies", async (t) => {
  const edit = (model, id) => line(assistant([], "tool_use", { message: { model, stop_reason: "tool_use",
    content: [{ type: "tool_use", name: "Edit", id, input: { file_path: "/work/demo/banner.js" } }] } }));
  const start = line(user("Edit the banner")) + edit("gpt-6.3-astra", "one");
  const failed = line(user([{ type: "tool_result", tool_use_id: "two", is_error: true, content: "Declined" }]));
  const later = edit("claude-sonnet-5-6", "two");
  for (const [history, expected] of [[start, "gpt-6.3-astra"], [start + later, null],
    [start + later + failed, "gpt-6.3-astra"], [start + edit(undefined, "two"), null]]) {
    const s = await readOne(t, history + say("Done."));
    assert.equal(s.modelId, "claude-opus-5-6");
    assert.equal(s.reviewModelId, expected);
    assert.ok(s.edits.every(e => !Object.hasOwn(e, "modelId")));
  }
});

test("Claude's own rows are not taken for requests", async (t) => {
  const ended = line(user("Build it")) + say("Ready. Shall I ship it?");
  const local = await readOne(t, ended + line(user("<command-name>/model</command-name>\n<command-args></command-args>")) +
    line(user("<local-command-stdout>Set model</local-command-stdout>")));
  assert.equal(local.state, "done");
  assert.equal(local.turns.length, 1);
  assert.equal(local.lastText, "Ready. Shall I ship it?");

  const stopped = await readOne(t, ended + line(user("Now the docs")) + line(user([{ type: "text", text: "[Request interrupted by user]" }])));
  assert.equal(stopped.state, "error");
  assert.equal(stopped.stateReason, "interrupted");
  assert.deepEqual(stopped.turns.map((turn) => [turn.asked, turn.state]), [["Build it", "done"], ["Now the docs", "cut"]]);

  const notice = ended + line(user("<task-notification>\n<status>completed</status></task-notification>"));
  assert.equal((await readOne(t, notice)).state, "unknown");
  const carried = await readOne(t, notice + say("The helper is done too."));
  assert.equal(carried.state, "done");
  assert.deepEqual(carried.turns.map((turn) => turn.asked), ["Build it"]);

  const reminder = ended + line(user("<system-reminder>Internal</system-reminder>"));
  const quiet = await readOne(t, reminder);
  assert.deepEqual([quiet.state, quiet.turns[0].state], ["done", "done"]);
  const reminded = await readOne(t, reminder + say("Noted."));
  assert.deepEqual([reminded.state, reminded.turns.length], ["done", 1]);

  const skill = await readOne(t, line(user("<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>src</command-args>")) + say("Fine."));
  assert.equal(skill.turns[0].asked, "/review src");
});

test("Claude says why a turn was cut, until it goes on", async (t) => {
  const failed = (error) => line(user("Build it")) + say("API Error", "stop_sequence", { isApiErrorMessage: true, error });
  for (const [error, reason] of [["rate_limit", "quota"], ["server_error", "connection"], ["authentication_failed", null]]) {
    const row = await readOne(t, failed(error));
    assert.deepEqual([row.state, row.stateReason, row.turns[0].state], ["error", reason, "cut"]);
  }
  const back = await readOne(t, failed("rate_limit") + say("Done now."));
  assert.deepEqual([back.state, back.stateReason, back.turns[0].state], ["done", null, "done"]);
});

test("Claude keeps a session whose request is outside the part that is read", async (t) => {
  const picture = line(user([{ type: "image", source: { data: "z".repeat(250 * 1024) } }]));
  const row = await readOne(t, picture + line({ type: "attachment", padding: "z".repeat(900 * 1024) }) + line(assistant([
    { type: "tool_use", id: "edit-1", name: "Edit", input: { file_path: "/work/demo/a.js" } }], "tool_use")) +
    line(user([{ type: "tool_result", tool_use_id: "edit-1", content: "ok" }])),
  [{ sessionId: ID, status: "waiting", waitingFor: "permission" }]);
  assert.equal(row.title, "Untitled");
  assert.equal(row.state, "waiting_permission");
  assert.equal(row.turns.length, 1);
  assert.equal(row.edits.length, 1);
});

test("Claude shows what was asked when only its own record of it is read", async (t) => {
  const gap = line({ type: "attachment", padding: "z".repeat(1000 * 1024) });
  const typed = await readOne(t, line(user("First")) + gap + say("Going on.") + line({ type: "last-prompt", lastPrompt: "Now the second" }));
  assert.deepEqual(typed.turns.map((turn) => turn.asked), ["Now the second"]);

  const scheduled = await readOne(t, line(user('<scheduled-task name="nightly" file="/x/nightly.md">\nDo it\n</scheduled-task>')) + gap +
    say("Going on.") + line({ type: "last-prompt" }));
  assert.deepEqual([scheduled.title, scheduled.turns[0].asked], ["nightly", "nightly"]);

  const stopped = await readOne(t, line(user("First")) + gap + line(user("[Request interrupted by user]")) +
    line({ type: "last-prompt", lastPrompt: "Now the second" }));
  assert.deepEqual([stopped.state, ...stopped.turns.map((turn) => [turn.asked, turn.state])], ["error", ["Now the second", "cut"]]);

  const older = await readOne(t, line(user("First")) + gap + say("The end of something.") + line(user('<pasted_content id="1f">\nThe log\n</pasted_content id="1f">\nFix it')));
  assert.deepEqual(older.turns.map((turn) => turn.asked), ["The log\n\nFix it"]);
});

test("Claude installed with npm on Windows is started through cmd.exe", async (t) => {
  let call;
  const row = await readOne(t, line(user("Build it")), [], { platform: "win32", run: async (...args) => {
    call = args;
    return { code: 0, stdout: JSON.stringify([{ sessionId: ID, status: "busy" }]) };
  } });
  assert.deepEqual(call.slice(0, 2), ["cmd.exe", ["/d", "/s", "/c", "claude agents --json"]]);
  assert.equal(row.state, "working");
});

test("Claude reports a format it does not know instead of an empty board", async (t) => {
  await assert.rejects(readOne(t, line({ kind: "message", padding: "z".repeat(5000) })), { code: "format_changed" });
  assert.equal(await readOne(t, line({ kind: "greeting" })), undefined);
});

test("Claude: a request cut before a word does not show the answer to the one before", async (t) => {
  const row = await readOne(t, line(user("Build it")) + say("Should I deploy?") + line(user("No, do not")) +
    line(user([{ type: "text", text: "[Request interrupted by user]" }])));
  assert.equal(row.turns.length, 2);
  assert.equal(row.lastText, "");
});
