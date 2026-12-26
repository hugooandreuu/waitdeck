import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import t3 from "../src/adapters/t3.js";
import { revisionOf } from "../src/state.js";

const ROOT = "11111111-2222-4333-8444-555555555555";
const CHILD = "22222222-3333-4444-8555-666666666666";
const SIDE = "33333333-4444-4555-8666-777777777777";
const CLOSED = "44444444-5555-4666-8777-888888888888";
const AT = "2026-03-10T12:00:00.000Z";
const END = "2026-03-10T12:05:00.000Z";
const P = "orchestration_v2_projection_";

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "waitdeck-t3-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return { home, platform: "win32", now: () => Date.parse(END) };
}

function database(env) {
  const folder = join(env.home, ".t3", "userdata");
  mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(join(folder, "statev2.sqlite"));
  db.exec("PRAGMA journal_mode = WAL");
  db.exec([
    ["projection_projects", "project_id,title,workspace_root"],
    [P + "threads", "thread_id,project_id,title,created_at,updated_at,archived_at,deleted_at,payload_json"],
    [P + "runs", "thread_id,run_id,ordinal,status,requested_at,completed_at,payload_json"],
    [P + "messages", "thread_id,message_id,run_id,role,created_at,payload_json"],
    [P + "subagents", "thread_id,status,started_at"],
    [P + "runtime_requests", "thread_id,kind,status,created_at"],
    [P + "plans", "thread_id,run_id,payload_json"],
    [P + "turn_items", "thread_id,run_id,type,updated_at,payload_json,status GENERATED ALWAYS AS (json_extract(payload_json, '$.status'))"],
  ].map(([table, columns]) => "CREATE TABLE " + table + " (" + columns + ")").join(";\n"));
  const insert = (table, ...values) =>
    db.prepare("INSERT INTO " + table + " VALUES (" + values.map(() => "?").join(",") + ")").run(...values);
  return { db, insert, folder };
}

test("projects T3 runs, children, activity and requests from a read-only snapshot", async (t) => {
  const env = fixture(t);
  assert.deepEqual(await t3.detect(env), { found: false, detail: null });
  assert.deepEqual(await t3.list(env), []);
  const root = join(env.home, ".t3");
  mkdirSync(join(root, "userdata"), { recursive: true });
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "t3.cmd"), "@rem test fixture");
  writeFileSync(join(root, "userdata", "environment-id"), "local env\n");
  const { db, insert } = database(env);
  insert("projection_projects", "demo", "Demo", "C:\\work\\demo");
  for (const [id, payload, archived] of [
    [ROOT, { modelSelection: { model: "gpt-6.2-sol" }, branch: "sample" }, null],
    [CHILD, { lineage: { relationshipToParent: "subagent", parentThreadId: ROOT } }, null],
    [SIDE, { lineage: { relationshipToParent: "side_chat", parentThreadId: ROOT } }, null],
    [CLOSED, {}, END],
  ]) insert(P + "threads", id, "demo", "Fixture", AT, END, archived, null, JSON.stringify(payload));

  insert(P + "runs", ROOT, "run-1", 1, "completed", AT, END, '{"userMessageId":"ask-1"}');
  insert(P + "runs", ROOT, "run-2", 2, "running", END, null, '{"userMessageId":"ask-2"}');
  insert(P + "runs", ROOT, "run-3", 3, "queued", END, null, '{}');
  insert(P + "messages", ROOT, "ask-1", "run-1", "user", AT,
    JSON.stringify({ text: "<environment_context>Noise</environment_context>\nBuild a small calculator", createdBy: "user" }));
  insert(P + "messages", ROOT, "answer", "run-1", "assistant", END, '{"text":"**Calculator ready.**"}');
  insert(P + "messages", ROOT, "ask-2", "run-2", "user", END, '{"text":"sigue","createdBy":"user"}');
  insert(P + "subagents", ROOT, "running", END);
  insert(P + "runtime_requests", ROOT, "user_input", "pending", END);
  insert(P + "plans", ROOT, "run-2", '{"steps":[{"status":"running","text":"Check keys"}]}');
  insert(P + "turn_items", ROOT, "run-1", "compaction", AT, "{}");
  insert(P + "turn_items", ROOT, "run-2", "file_change", AT,
    JSON.stringify({ fileName: "src/key.js", diffStr: "@@ -1 +1,2 @@\n-old\n+new\n+extra" }));
  insert(P + "turn_items", ROOT, "run-2", "command_execution", END, '{"input":"secret command"}');

  try {
    const rows = await t3.list(env);
    const parent = rows.find((row) => row.nativeId === ROOT);
    assert.equal(rows.length, 3);
    assert.equal(parent.project, "Demo");
    assert.equal(parent.state, "waiting_input");
    assert.equal(parent.since, END);
    assert.equal(parent.queued, true);
    assert.equal(parent.reply, "queued");
    assert.equal(parent.model, "Sol 6.2");
    assert.equal(parent.openUrl, "t3code://threads/local%20env/" + ROOT);
    assert.equal(parent.lastText, "", "it has not answered yet what it is on now");
    assert.deepEqual(parent.turns, [{ asked: "Build a small calculator", startedAt: AT, endedAt: null,
      state: "working", answer: "**Calculator ready.**" }]);
    assert.deepEqual(parent.tasks, [{ status: "in_progress", text: "Check keys" }]);
    assert.equal(parent.compactions, 1);
    assert.deepEqual(parent.counts, { commands: 1, files: 1, searches: 0, subagents: 1 });
    assert.deepEqual(parent.edits, [{ path: "C:\\work\\demo\\src\\key.js", at: AT, added: 2, removed: 1 }]);
    assert.equal(rows.find((row) => row.nativeId === CHILD).parentId, parent.id);
    assert.equal(rows.find((row) => row.nativeId === CLOSED).closed, true);
    assert.equal(rows.find((row) => row.nativeId === CLOSED).reply, "none");

    db.exec("UPDATE " + P + "runtime_requests SET status = 'resolved'");
    const refreshed = (await t3.list(env)).find((row) => row.nativeId === ROOT);
    assert.equal(refreshed.state, "working");
    assert.deepEqual(refreshed.activity, { code: "command", detail: null });
  } finally {
    db.exec("ALTER TABLE " + P + "threads RENAME COLUMN title TO renamed_title");
    await assert.rejects(t3.list(env), { code: "format_changed" });
    db.close();
  }
});

test("T3 send validates the UUID and uses stdin through a fixed Windows command", async () => {
  const text = 'Hello "world" & %PATH%\nSecond line';
  const calls = [];
  const env = { home: "C:\\Fixture Home", platform: "win32", run: async (...args) => {
    calls.push(args);
    return { code: 0, timedOut: false, stdout: "Sent.\n" };
  } };
  assert.equal((await t3.send(env, ROOT + "\n", text)).result, "failed");
  assert.equal((await t3.send(env, ROOT, "  ")).result, "failed");
  assert.equal(calls.length, 0);
  assert.deepEqual(await t3.send(env, ROOT, text), { result: "delivered", detail: null });
  assert.deepEqual(calls, [["cmd.exe", ["/d", "/s", "/c", '"".\\t3.cmd" thread send ' + ROOT + ' -"'], {
    input: text, timeoutMs: 60_000, cwd: join(env.home, ".t3", "bin"), windowsVerbatimArguments: true,
  }]]);
  env.run = async () => ({ code: 0, timedOut: false, stdout: "Queued.\n" });
  assert.deepEqual(await t3.send(env, ROOT, text), { result: "queued", detail: null });
  // Only what T3 Code says it did counts as done, and only what never started counts as not sent.
  const fail = (code) => async () => { throw Object.assign(new Error(code), { code }); };
  for (const [answer, detail] of [
    [async () => ({ code: null, timedOut: true, stdout: "" }), "check_thread_before_retry"],
    [async () => ({ code: null, timedOut: false, stdout: "" }), "check_thread_before_retry"],
    [async () => ({ code: 1, timedOut: false, stdout: "", stderr: "connection dropped after submit" }), "check_thread_before_retry"],
    [async () => ({ code: 0, timedOut: false, stdout: "" }), "check_thread_before_retry"],
    [async () => ({ code: 0, timedOut: false, stdout: "Something new" }), "check_thread_before_retry"],
    [fail("EPIPE"), "check_thread_before_retry"],
    [async () => ({ code: 127, timedOut: false, stdout: "" }), "send_failed"],
    [fail("ENOENT"), "send_failed"],
  ]) {
    env.run = answer;
    assert.deepEqual(await t3.send(env, ROOT, text), { result: "failed", detail });
  }
});

test("T3 at rest is read without leaving files, and a dead run is not working", async (t) => {
  const env = fixture(t), { db, insert, folder } = database(env);
  insert("projection_projects", "demo", "Demo", "/work/demo");
  insert(P + "threads", ROOT, "demo", "Fixture", AT, END, null, null, "{}");
  insert(P + "threads", CHILD, "demo", "Cut", AT, END, null, null, "{}");
  insert(P + "threads", SIDE, "demo", "Broken", AT, END, null, null, "{not json");
  insert(P + "threads", CLOSED, "demo", "Broken message", AT, END, null, null, "{}");
  insert(P + "messages", CLOSED, "answer", "run-1", "assistant", AT, "bad json");
  insert(P + "runs", ROOT, "run-1", 1, "running", AT, null, "{}");
  insert(P + "plans", ROOT, "run-1", '{"steps":{"text":"not a list"}}');
  insert(P + "runs", CHILD, "run-1", 1, "completed", AT, AT, "{}");
  insert(P + "runs", CHILD, "run-2", 2, "failed", AT, END, "{}");
  insert(P + "messages", CHILD, "answer", "run-1", "assistant", AT, '{"text":"Fixed the API Error notice."}');
  db.close();
  const before = readdirSync(folder), find = async (id) => (await t3.list(env)).find((row) => row.nativeId === id);
  assert.equal((await t3.list(env)).length, 2); // neither a thread nor a message that cannot be read hides the rest
  assert.equal((await find(ROOT)).state, "working");
  assert.deepEqual((await find(ROOT)).tasks, []);
  assert.equal((await find(CHILD)).stateReason, null);
  assert.deepEqual(readdirSync(folder), before);
  env.now = () => Date.parse(END) + 9 * 86_400_000;
  assert.equal((await find(ROOT)).state, "unknown");
  env.now = () => Date.parse(END);
  writeFileSync(join(folder, "server-runtime.json"), JSON.stringify({ pid: 2 ** 30 }));
  assert.equal((await find(ROOT)).state, "unknown");
  const again = new DatabaseSync(join(folder, "statev2.sqlite"));
  again.prepare("INSERT INTO " + P + "runtime_requests VALUES (?, ?, ?, ?)").run(ROOT, "user_input", "pending", END);
  again.close();
  assert.equal((await find(ROOT)).state, "unknown"); // nobody is there to take the answer
  rmSync(join(folder, "server-runtime.json"));
  assert.equal((await find(ROOT)).state, "waiting_input");
});

test("T3 reads again only the thread that moved", async (t) => {
  const env = fixture(t), { db, insert } = database(env);
  insert("projection_projects", "demo", "Demo", "/work/demo");
  for (const id of [ROOT, CHILD]) {
    insert(P + "threads", id, "demo", "Fixture", AT, AT, null, null, "{}");
    insert(P + "runs", id, "run-1", 1, "completed", AT, AT, "{}");
  }
  try {
    const first = await t3.list(env);
    db.prepare("UPDATE " + P + "threads SET updated_at = ? WHERE thread_id = ?").run(END, ROOT);
    insert(P + "messages", ROOT, "answer", "run-1", "assistant", END, '{"text":"New answer"}');
    const second = await t3.list(env), of = (rows, id) => rows.find((row) => row.nativeId === id);
    assert.equal(of(second, ROOT).lastText, "New answer");
    assert.equal(of(second, CHILD), of(first, CHILD));
  } finally {
    db.exec("DROP TABLE projection_projects");
    await assert.rejects(t3.list(env), { code: "format_changed" }); // and lets go of the file
    db.close();
  }
});

test("everything that moves a T3 thread changes the moment a reply is checked against", async (t) => {
  const env = fixture(t), { db, insert } = database(env);
  insert(P + "threads", ROOT, "demo", "Fixture", AT, AT, null, null, "{}");
  const add = (n, ask, answer, status = "completed") => {
    const at = new Date(Date.parse(AT) + n * 1000).toISOString();
    insert(P + "runs", ROOT, `run-${n}`, n, status, at, status === "completed" ? at : null, JSON.stringify({ userMessageId: `ask-${n}` }));
    insert(P + "messages", ROOT, `ask-${n}`, `run-${n}`, "user", at, JSON.stringify({ text: ask, createdBy: "user" }));
    if (answer) insert(P + "messages", ROOT, `answer-${n}`, `run-${n}`, "assistant", at, JSON.stringify({ text: answer }));
  };
  const say = (n, text) => db.prepare(`UPDATE ${P}messages SET payload_json = ? WHERE message_id = ?`).run(JSON.stringify({ text }), `answer-${n}`);
  const read = () => t3.read(env, ROOT);
  let last;
  const moved = async (what) => { const rev = revisionOf(await read()); assert.notEqual(rev, last, what); last = rev; };
  try {
    add(1, "Prepare staging now", "Should I deploy?");
    await moved("first");
    assert.equal(revisionOf(await read()), last);
    assert.equal(revisionOf((await t3.list(env))[0]), last, "the list and the last look agree");
    add(2, "Prod?", "Should I deploy?");
    await moved("a request too short to be a turn, with the same answer");
    const before = last;
    for (const status of ["completed", "failed"]) {
      add(2.5, "No", "", status);
      await moved(`a short request that ended without a word (${status})`);
      assert.equal((await read()).lastText, "", "what it asked before has already been answered");
      db.exec(`DELETE FROM ${P}runs WHERE run_id = 'run-2.5'; DELETE FROM ${P}messages WHERE run_id = 'run-2.5'`);
      last = before;
    }
    add(2.6, "Staging?", "Should I deploy staging?");
    add(2.7, "No", "");
    db.exec(`UPDATE ${P}messages SET created_at = '${END}' WHERE message_id = 'answer-2.6'`);
    assert.equal((await read()).lastText, "", "asked for while the one before was still talking");
    db.exec(`DELETE FROM ${P}runs WHERE ordinal IN (2.6, 2.7); DELETE FROM ${P}messages WHERE run_id IN ('run-2.6', 'run-2.7')`);
    add(3, "No, do not publish anything", "");
    await moved("a turn without a word");
    assert.equal((await read()).lastText, "", "the answer before is not the answer to it");
    add(4, "Do not deploy yet", "", "queued");
    await moved("a message that waits its turn");
    db.exec(`DELETE FROM ${P}runs WHERE status = 'queued'`);
    const long = "Should I deploy?\n\n" + "a".repeat(20_000);
    add(5, "Recheck staging again", long + "Only staging");
    await moved("long");
    say(5, long + "Only production");
    await moved("the end of a text that is too long to show");
    insert(P + "runtime_requests", ROOT, "approval", "pending", END);
    await moved("a permission");
    db.exec(`DELETE FROM ${P}runtime_requests`);
    add(6, "Now do the rest of it", "One", "running");
    await moved("working");
    say(6, "One, two");
    assert.equal(revisionOf(await read()), last, "while it writes nothing has changed");
    assert.equal(await t3.read(env, CHILD), null);
  } finally {
    db.exec("DROP TABLE projection_projects");
    await t3.list(env).catch(() => {}); // lets go of the file
    db.close();
  }
});

test("T3 files left by a bad close are not touched", async (t) => {
  const env = fixture(t), { db, folder } = database(env), copy = { ...env, home: join(env.home, "copy") };
  const there = join(copy.home, ".t3", "userdata");
  mkdirSync(there, { recursive: true });
  for (const end of ["", "-wal"]) copyFileSync(join(folder, "statev2.sqlite" + end), join(there, "statev2.sqlite" + end));
  db.close();
  await assert.rejects(t3.list(copy), { code: "not_running" });
  await assert.rejects(t3.read(copy, ROOT), { code: "not_running" });
  assert.deepEqual(readdirSync(there), ["statev2.sqlite", "statev2.sqlite-wal"]);
});

test("a T3 sign-in waits until the user writes or a turn ends well, and a message handed to the turn at work cuts nothing", async (t) => {
  const env = fixture(t), { db, insert } = database(env);
  const at = (minute) => `2026-02-02T10:${minute}:00.000Z`;
  env.now = () => Date.parse(at(50));
  insert("projection_projects", "demo", "Demo", "C:\\work\\demo");
  insert(P + "threads", ROOT, "demo", "Fixture", at(10), at(40), null, null, "{}");
  insert(P + "runs", ROOT, "run-1", 1, "running", at(10), null, JSON.stringify({ startedAt: at(10) }));
  insert(P + "turn_items", ROOT, "run-1", "link_request", at(20), '{"status":"waiting"}');
  const state = async () => (await t3.read(env, ROOT)).state;

  insert(P + "messages", ROOT, "wake", "run-2", "user", at(25), '{"createdBy":"agent","text":"A command finished."}');
  insert(P + "runs", ROOT, "run-2", 2, "running", at(25), null, '{"userMessageId":"wake"}');
  assert.equal(await state(), "waiting_input", "a turn that starts by itself does not answer it");
  insert(P + "messages", ROOT, "task", "run-2", "user", at(26), '{"createdBy":"user","scheduledTaskId":"daily","text":"Daily."}');
  assert.equal(await state(), "waiting_input", "nor does a scheduled message");
  db.exec(`UPDATE ${P}runs SET status = 'completed', completed_at = '${at(30)}' WHERE run_id = 'run-2'`);
  assert.equal(await state(), "done", "a later turn that ends well does");
  db.exec(`UPDATE ${P}messages SET payload_json = '{"createdBy":"agent","text":"/compact"}' WHERE message_id = 'wake'`);
  assert.equal(await state(), "waiting_input", "but not one that only compacts");
  db.exec(`UPDATE ${P}messages SET payload_json = '{"createdBy":"user","idleCompaction":{},"text":"/compact"}' WHERE message_id = 'wake'`);
  assert.equal(await state(), "waiting_input", "even when T3 Code signs it as the user");
  db.exec(`DELETE FROM ${P}runs WHERE run_id = 'run-2'`);
  insert(P + "messages", ROOT, "reply", "run-1", "user", at(35), '{"createdBy":"user","text":"Signed in."}');
  assert.equal(await state(), "working", "the user answers in the same turn");

  insert(P + "runs", ROOT, "run-3", 3, "cancelled", at(35), at(36), '{"startedAt":null}');
  assert.equal(await state(), "working", "its message went into the turn at work");
  db.exec(`UPDATE ${P}runs SET status = 'completed', completed_at = '${at(38)}' WHERE run_id = 'run-1'`);
  assert.equal(await state(), "done");
  db.exec(`UPDATE ${P}runs SET payload_json = '{"startedAt":"${at(35)}"}' WHERE run_id = 'run-3'`);
  assert.equal(await state(), "error", "one that did start was cut");
  db.exec(`UPDATE ${P}runs SET payload_json = '{}', completed_at = '${at(39)}' WHERE run_id = 'run-3'`);
  assert.equal(await state(), "error", "and so was one that nobody took over");
  db.close();
});

test("T3 cards that ask the user, turns that were undone and the quota of each account", async (t) => {
  const env = fixture(t), { db, insert } = database(env);
  const later = "2026-02-02T10:30:00.000Z", first = "2026-02-02T10:00:00.000Z";
  env.now = () => Date.parse(later) + 60_000;
  insert("projection_projects", "demo", "Demo", "C:\\work\\demo");
  insert(P + "threads", ROOT, "demo", "Fixture", first, later, null, null, "{}");
  insert(P + "runs", ROOT, "run-1", 1, "running", first, null, '{"providerInstanceId":"one"}');
  insert(P + "turn_items", ROOT, "run-1", "secret_request", later, '{"status":"waiting","label":"Key"}');
  const now = () => t3.read(env, ROOT);
  assert.equal((await now()).state, "waiting_input");
  db.exec(`UPDATE ${P}runs SET status = 'completed', completed_at = '${later}'`);
  assert.equal((await now()).state, "done", "the password was asked for by a turn that is over");
  db.exec(`UPDATE ${P}turn_items SET type = 'link_request'`);
  assert.equal((await now()).state, "waiting_input", "a sign-in outlives its turn");

  const last = "2026-02-02T10:30:30.000Z";
  insert(P + "messages", ROOT, "good", "run-1", "assistant", later, '{"text":"It works."}');
  insert(P + "runs", ROOT, "run-2", 2, "rolled_back", last, last, '{"providerInstanceId":"one"}');
  insert(P + "messages", ROOT, "bad", "run-2", "assistant", last, '{"text":"Undone."}');
  assert.equal((await now()).state, "waiting_input", "an undone turn does not move past it");
  db.exec(`DELETE FROM ${P}turn_items`);
  assert.deepEqual([(await now()).state, (await now()).lastText], ["done", "It works."]);

  insert(P + "runs", ROOT, "run-3", 3, "failed", last, last, '{"providerInstanceId":"two"}');
  insert(P + "turn_items", ROOT, "run-3", "error", last, JSON.stringify({ failure: { class: "usage_limit", resetAt: "2026-02-02T15:00:00.000Z" } }));
  insert(P + "runs", ROOT, "run-4", 4, "running", last, null, '{"providerInstanceId":"two"}');
  assert.deepEqual((await now()).place.accounts, { one: { goodAt: later }, two: { cutAt: last, resetAt: "2026-02-02T15:00:00.000Z" } });

  const end = "2026-02-02T10:30:40.000Z";
  db.exec(`UPDATE ${P}runs SET status = 'failed', completed_at = '${end}', payload_json = '{"providerInstanceId":"three"}' WHERE run_id = 'run-4'`);
  insert(P + "messages", ROOT, "words", "run-4", "assistant", end, '{"text":"You\'ve hit your session limit."}');
  const cut = await now();
  assert.deepEqual([cut.stateReason, cut.place.lastRun, cut.place.accounts.three], ["quota", "run-4", { cutAt: end, resetAt: null }], "a limit told only in words counts for its account");
  db.close();
});

test("T3 exposes the thread's current account and only auto-resumes the failed run named in its recovery entry", async (t) => {
  const env = fixture(t), { db, insert } = database(env);
  const set = db.prepare(`UPDATE ${P}threads SET payload_json = ? WHERE thread_id = ?`);
  const details = (runId, autoResume = true, providerInstanceId = "selected") =>
    JSON.stringify({ providerInstanceId, limitRecovery: { runId, autoResume, resetAt: END } });
  insert(P + "threads", ROOT, "demo", "Fixture", AT, END, null, null, details("failed"));
  insert(P + "runs", ROOT, "failed", 1, "failed", AT, END, '{"providerInstanceId":"previous"}');
  insert(P + "turn_items", ROOT, "failed", "error", END, '{"failure":{"class":"usage_limit"}}');
  try {
    const [first] = await t3.list(env);
    assert.deepEqual([first.place.nextAccount, first.place.autoResume, first.place.accounts.previous.cutAt], ["selected", true, END]);
    set.run(details("earlier", true, "switched"), ROOT);
    const [next] = await t3.listFresh(env);
    assert.deepEqual([next.place.nextAccount, next.place.autoResume], ["switched", false]);
    set.run(details("failed", false), ROOT);
    assert.equal((await t3.read(env, ROOT)).place.autoResume, false);
    set.run(details("failed"), ROOT);
    insert(P + "runs", ROOT, "newer", 2, "failed", END, END, "{}");
    assert.equal((await t3.read(env, ROOT)).place.autoResume, false);
  } finally {
    db.exec("DROP TABLE projection_projects");
    await assert.rejects(t3.list(env), { code: "format_changed" });
    db.close();
  }
});
