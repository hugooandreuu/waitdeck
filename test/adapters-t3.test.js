import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import t3 from "../src/adapters/t3.js";
import { buildMap } from "../src/map/data.js";
import { createWaitdeck } from "../src/server.js";
import { buildState, revisionOf } from "../src/state.js";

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

test("T3 reports need a matching, ordered request and answer, even when only the messages change", async t => {
  const env = fixture(t), { db, insert } = database(env);
  const marker = "WD1-"+"a".repeat(20)+"."+"b".repeat(20);
  const request = text => JSON.stringify({text, createdBy:"user"});
  const mid = "2026-03-10T12:02:00.000Z";
  const late = "2026-03-10T12:04:00.000Z";
  try {
    insert("projection_projects","demo","Demo","C:\\work\\demo");
    insert(P+"threads",CHILD,"demo","Review",AT,END,null,null,
      JSON.stringify({lineage:{relationshipToParent:"subagent",parentThreadId:ROOT}}));
    insert(P+"runs",CHILD,"look",1,"completed",AT,END,JSON.stringify({userMessageId:"ask"}));
    insert(P+"messages",CHILD,"ask","look","user",AT,request("Read this."));
    insert(P+"messages",CHILD,"answer","look","assistant",mid,JSON.stringify({text:marker+" OK\nChecked synthetic-evidence."}));
    const read = async () => (await t3.list(env))[0].reports.length;
    assert.equal(await read(),0);
    db.prepare("UPDATE "+P+"messages SET payload_json=? WHERE message_id='ask'").run(request(marker));
    assert.equal(await read(),1,"a first request can arrive after the thread timestamp");
    insert(P+"messages",CHILD,"more","look","user",late,request("Actually, please wait."));
    assert.equal(await read(),0,"the user corrected the request");
    db.exec("DELETE FROM "+P+"messages WHERE message_id='more'");
    db.prepare("UPDATE "+P+"messages SET created_at=? WHERE message_id='ask'").run(late);
    assert.equal(await read(),0,"the response predates the request");
    db.prepare("UPDATE "+P+"messages SET created_at=? WHERE message_id='ask'").run(AT);
    assert.equal(await read(),1);
    db.prepare("UPDATE "+P+"messages SET created_at=? WHERE message_id='answer'").run("2026-03-10T14:00:00.000Z");
    assert.equal(await read(),0,"the response is outside the completed run");
  } finally {
    db.exec("DROP TABLE projection_projects");
    await t3.list(env).catch(() => {});
    db.close();
  }
});

test("T3 invalidates cached reports on same-size edits even without a new thread time, and keeps diffs private", async t => {
  const env = fixture(t), { db, insert } = database(env);
  try {
    insert("projection_projects", "demo", "Demo", "C:\\work\\demo");
    insert(P+"threads",ROOT,"demo","Same",AT,END,null,null,"{}");
    const run = (model, userMessageId) => JSON.stringify({ modelSelection:{model}, userMessageId });
    insert(P+"runs",ROOT,"writer",1,"completed",AT,AT,run("gpt-6.3-astra"));
    const diff = line => JSON.stringify({ fileName:"private.js", diffStr:"@@ -1 +1 @@\n-old\n+" + line });
    insert(P+"turn_items",ROOT,"writer","file_change",AT,diff("sensitive-A"));
    const read = async () => buildState({ sessions: await t3.list(env), now: env.now() }).sessions[0];
    const { task, version } = (await read()).trace;
    assert.ok(task && version);
    const ref = "WD1-" + task + "." + version;
    const lineage = { relationshipToParent:"subagent", parentThreadId:ROOT };
    insert(P+"threads",CHILD,"demo","Review",AT,END,null,null,JSON.stringify({lineage}));
    insert(P+"runs",CHILD,"look",1,"completed",AT,END,run("claude-sonnet-5-6","request"));
    insert(P+"messages",CHILD,"request","look","user",AT,JSON.stringify({ text:"Read only\n\n"+ref, createdBy:"user" }));
    insert(P+"messages",CHILD,"response","look","assistant",END,JSON.stringify({ text:ref+" OK\nChecked synthetic-evidence." }));
    const first = await read();
    assert.equal(first.trace.status,"ok");
    assert.equal(first.trace.writers[0].number,1);
    assert.equal(first.trace.reviews[0].number,1);
    assert.doesNotMatch(JSON.stringify(first),/sensitive-A|private\.js|synthetic-evidence/);
    db.prepare("UPDATE "+P+"turn_items SET payload_json=?").run(diff("sensitive-B"));
    assert.equal((await read()).trace.status,"previous");
    db.prepare("UPDATE "+P+"turn_items SET payload_json=?").run(diff("sensitive-A"));
    assert.equal((await read()).trace.status,"ok");
    db.prepare("UPDATE "+P+"messages SET payload_json=? WHERE role='assistant'").run(
      JSON.stringify({text:ref+" CHANGES\nOne check failed."}));
    assert.equal((await read()).trace.status,"changes");
    insert(P+"turn_items",CHILD,"look","file_change",AT,diff("also-wrote"));
    assert.equal((await read()).trace.reviews.length,0);
    db.prepare("DELETE FROM "+P+"turn_items WHERE thread_id=?").run(CHILD);
    assert.equal((await read()).trace.status,"changes");
    db.exec("UPDATE "+P+"messages SET run_id='other' WHERE role='assistant'");
    assert.equal((await read()).trace.status,"unknown");
    db.exec("UPDATE "+P+"runs SET status='rolled_back' WHERE run_id='writer'");
    assert.equal((await read()).trace.version,null);
  } finally {
    db.exec("DROP TABLE projection_projects");
    await t3.list(env).catch(() => {}); // release the read-only WAL snapshot
    db.close();
  }
});

test("a delegated T3 edit with no displayable path still identifies a writer", async (t) => {
  const env = fixture(t), { db, insert } = database(env);
  try {
    db.exec("PRAGMA journal_mode = DELETE");
    insert("projection_projects", "demo", "Demo", "C:\\work\\demo");
    for (const [id, model] of [[ROOT, "gpt-6.3-astra"], [CHILD, "claude-sonnet-5-6"]]) {
      const lineage = id === CHILD ? { relationshipToParent: "subagent", parentThreadId: ROOT } : undefined;
      const data = JSON.stringify({ modelSelection: {model}, lineage });
      insert(P + "threads", id, "demo", id === ROOT ? "Plan" : "Write", AT, END, null, null, data);
      insert(P + "runs", id, "run-" + id, 1, "completed", AT, END, data);
    }
    const edit = id => insert(P + "turn_items", id, "run-" + id, "file_change", AT, "{}");
    const check = async expected => {
      const sessions = await t3.listFresh(env), now = env.now();
      const card = buildState({ sessions, now }).sessions[0];
      const map = buildMap({ sessions, now }).projects[0].groups[0].threads[0];
      assert.equal(card.coach.reviewModelId, expected);
      assert.deepEqual(map.coach, card.coach);
      assert.equal(card.coach.modelId, "gpt-6.3-astra");
      assert.equal(Object.hasOwn(card, "hasEdits"), false);
      assert.equal(card.coach.collisions.length, 0);
    };
    edit(CHILD);
    await check("claude-sonnet-5-6");
    edit(ROOT);
    await check(null);
  } finally {
    db.close();
  }
});

test("review uses the runs that changed files, not a later question or a queued model change", async (t) => {
  const env = fixture(t), { db, insert } = database(env);
  try {
    db.exec("PRAGMA journal_mode = DELETE"); // No live WAL reader between fixture changes.
    const codex = "gpt-6.3-astra", claude = "claude-sonnet-5-6";
    const run = (model, instanceId = "fixture-account") => JSON.stringify({
      providerInstanceId: "fixture-account", modelSelection: {model, instanceId},
    });
    insert("projection_projects", "demo", "Demo", "C:\\work\\demo");
    insert(P + "threads", ROOT, "demo", "Fixture", AT, END, null, null, run(claude));
    insert(P + "runs", ROOT, "writer", 1, "completed", AT, END, run(codex));
    insert(P + "runs", ROOT, "later", 2, "completed", AT, END, run(claude));
    const edit = id => insert(P + "turn_items", ROOT, id, "file_change", AT, JSON.stringify({
      fileName: "src/fixture.js", diffStr: "@@ -1 +1,2 @@\n-old\n+new\n+extra",
    }));
    const change = payload => db.prepare("UPDATE " + P + "runs SET payload_json=? WHERE run_id='writer'").run(payload);
    const check = async (expected, queued = false) => {
      const sessions = await t3.listFresh(env), now = env.now();
      const card = buildState({ sessions, now }).sessions[0];
      const thread = buildMap({ sessions, now }).projects[0].groups[0].threads[0];
      assert.equal(card.coach.reviewModelId, expected);
      assert.equal(Object.hasOwn(card, "reviewModelId"), false);
      assert.doesNotMatch(JSON.stringify(card.coach), /fixture-account|private|fixture\.js/);
      assert.deepEqual(thread.coach, queued ? undefined : card.coach);
      assert.equal(card.model, "Sonnet 5.6", "the thread selection stays distinct");
      assert.equal(card.queued, queued);
      assert.equal(card.reply, "none", "this profile has no T3 executable");
    };
    await check(claude);
    edit("writer");
    await check(codex);
    for (const bad of [run(codex, "other"), run("/private/unrelated"), "{}", run(null)]) {
      change(bad);
      await check(null);
    }
    change(run(codex));
    insert(P + "turn_items", ROOT, "later", "file_change", AT, "{}");
    await check(null); // the second editor still counts when the path can't be displayed
    edit("later");
    await check(null);
    change(run(claude));
    await check(claude);
    insert(P + "runs", ROOT, "future", 3, "queued", END, null, run(codex));
    await check(claude, true);
  } finally {
    db.close();
  }
});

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
    assert.equal(parent.place.activeHelpers, 1);
    const clock = env.now;
    env.now = () => clock() + 7 * 3_600_000;
    const silent = await t3.list(env); // reuse the same read-only connection
    env.now = clock;
    assert.equal(silent.find(s => s.id === parent.id)?.place.activeHelpers, 0, "a stale heartbeat is not evidence of live work");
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

// Projections only. A fake launcher makes reply capabilities visible but cannot start T3.
function nightly(t) {
  const home = mkdtempSync(join(tmpdir(), "waitdeck-nightly-"));
  const env = { home, platform: "win32", now: () => Date.parse(END) };
  const { db, insert } = database(env);
  t.after(async () => {
    db.close();
    env.home = join(home, "missing");
    await t3.list(env); // release the read-only WAL snapshot before removing the fixture on Windows
    rmSync(home, { recursive: true, force: true });
  });
  mkdirSync(join(env.home, ".t3", "bin"));
  writeFileSync(join(env.home, ".t3", "bin", "t3.cmd"), "@exit /b 127");
  const calls = [];
  env.run = async (...args) => { calls.push(args); return { code: 0, stdout: "Sent." }; };
  const thread = (id, data = {}) => insert(P + "threads", id, "p", "Fixture", AT, END, null, null, JSON.stringify(data));
  thread(ROOT);
  const run = (id, order, status, data = {}, tid = ROOT) =>
    insert(P + "runs", tid, id, order, status, AT, ["completed", "cancelled"].includes(status) ? END : null, JSON.stringify(data));
  const read = () => t3.read(env, ROOT);
  const state = async () => buildState({ sessions: await t3.listFresh(env), adapters: [], now: env.now(), repliesEnabled: true }).sessions[0];
  return { env, db, insert, calls, thread, run, read, state };
}

test("a T3 chat opened by MCP accepts one answer to the same visible turn, never to its helper", async t => {
  const { env, thread, insert, calls, run } = nightly(t);
  const id = "mcp:launch:" + "ab51".repeat(16);
  thread(id);
  thread(CHILD, { lineage: { relationshipToParent: "subagent", parentThreadId: id } });
  run("question", 1, "completed", {}, id);
  insert(P + "messages", id, "prompt", "question", "assistant", END, '{"text":"¿Preparo el borrador?"}');
  assert.equal((await t3.read(env, id)).reply, "now");
  assert.equal((await t3.read(env, CHILD)).reply, "none");
  const deck = createWaitdeck({ env, adapters: [t3], allowReplies: true });
  const { origin } = new URL(await deck.listen(0));
  t.after(() => deck.server.close());
  const headers = { origin, Authorization: "Bearer " + deck.token, "content-type": "application/json" };
  const state = await (await fetch(origin + "/api/state", { headers })).json();
  const s = state.sessions.find(s => s.id === "t3:" + id);
  assert.equal(s.reply, "now");
  assert.equal(s.children.length, 1);
  const text = "Sí, solo el borrador. & %PATH%";
  const reply = async (target, rev) => (await fetch(origin + "/api/send", { method: "POST", headers,
    body: JSON.stringify({ id: target, rev, run: state.run, text, attempt: crypto.randomUUID() }) })).json();
  const child = await t3.read(env, CHILD);
  assert.notEqual((await reply(child.id, revisionOf(child))).result, "delivered");
  const results = await Promise.all([reply(s.id, s.rev), reply(s.id, s.rev)]);
  assert.ok(results.some(r => r.result === "delivered"));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].at(-1), '"".\\t3.cmd" thread send ' + id + ' -"');
  assert.equal(calls[0][2].input, text);
  insert(P + "runs", id, "later", 2, "queued", END, null, '{"queueHeld":true}');
  assert.equal((await t3.read(env, id)).reply, "none");
  assert.notEqual((await reply(s.id, s.rev)).result, "delivered");
  assert.equal(calls.length, 1);
});

test("only exact launch IDs or UUIDs can reach the T3 launcher, on either shell", async () => {
  const id = "mcp:launch:" + "f0".repeat(32);
  for (const platform of ["linux", "win32"]) {
    const calls = [];
    const env = { platform, home: "fixture", run: async (...args) => { calls.push(args); return { code: 0, stdout: "Sent." }; } };
    for (const bad of [id + "\n", id + "\r", id.slice(1), id + "a", id.slice(0, -1), id.toUpperCase(), id.replace("f", "g"),
      id.replace("f", "&"), id.replace("f", "%"), id.replace("f", " "), "thread:delegated-task:" + ROOT, "-v", null]) {
      assert.equal((await t3.send(env, bad, "Yes")).detail, "invalid_reply");
    }
    assert.equal(calls.length, 0);
    assert.equal((await t3.send(env, id, "Yes")).result, "delivered");
    assert.equal(calls.length, 1);
    assert.equal(calls[0][2].input, "Yes");
    if (platform !== "win32") assert.deepEqual(calls[0][1], ["thread", "send", id, "-"]);
  }
});

test("T3 compact recovery keeps held messages out of the round across a second restart", async t => {
  const { db, insert, run, read, state, calls } = nightly(t);
  run("compact", 1, "cancelled", { userMessageId: "cmd", startedAt: AT });
  insert(P + "messages", ROOT, "cmd", "compact", "user", AT, '{"text":"/compact","createdBy":"user"}');
  run("paused", 2, "queued", { queueHeld: true });
  run("later", 3, "queued", { queueHeld: true });
  run("retry", 4, "cancelled", { restartContinuationOfRunId: "compact", startedAt: AT });
  run("retry2", 5, "running", { restartContinuationOfRunId: "retry", startedAt: AT });
  const held = await read();
  assert.equal(held.reply, "none");
  assert.equal(held.queueHeld, true);
  db.exec("UPDATE " + P + "runs SET status='completed' WHERE run_id='retry2'");
  insert(P + "turn_items", ROOT, "retry2", "compaction", END, '{"status":"failed"}');
  const failed = await state();
  assert.equal(failed.urgency.code, "queued_unsent");
  const map = buildMap({ sessions: [await read()], now: Date.parse(END) + 86_400_000, canResume: true });
  const heldRow = map.projects[0].groups[0].threads[0];
  assert.equal(heldRow.state, "queueHeld");
  assert.equal(heldRow.old, false);
  assert.equal(heldRow.resume, undefined);
  assert.deepEqual(failed.asks, []);
  db.exec("UPDATE " + P + "turn_items SET payload_json='{\"status\":\"completed\"}'");
  db.exec("UPDATE " + P + "runs SET payload_json='{}' WHERE run_id='later'");
  const partial = await state();
  assert.notEqual(failed.rev, partial.rev);
  assert.equal(partial.reply, "none", "a message paused before the restart stays held");
  db.exec("UPDATE " + P + "runs SET status='running',ordinal=6 WHERE run_id='later'");
  assert.equal((await read()).state, "working");
  assert.equal((await read()).queueHeld, true);
  assert.deepEqual(calls, []);
});

test("T3 Stop after the last read blocks the HTTP send and map resume until a fresh turn", async t => {
  const { env, insert, run, calls, read, state } = nightly(t);
  run("cut", 1, "cancelled", { startedAt: AT });
  insert(P + "messages", ROOT, "ask", "cut", "assistant", END, '{"text":"Should I deploy now?"}');
  const deck = createWaitdeck({ env, adapters: [t3], allowReplies: true });
  const { origin } = new URL(await deck.listen(0));
  t.after(() => deck.server.close());
  const headers = { origin, Authorization: "Bearer " + deck.token, "content-type": "application/json" };
  const first = await (await fetch(origin + "/api/state", { headers })).json();
  const post = rev => fetch(origin + "/api/send", { method: "POST", headers,
    body: JSON.stringify({ id: "t3:" + ROOT, text: "continue", attempt: crypto.randomUUID(), rev, run: first.run }) });
  assert.equal(first.sessions[0].reply, "now");
  insert(P + "turn_items", ROOT, "cut", "run_interrupt_request", END, '{"status":"completed"}');
  assert.equal((await post(first.sessions[0].rev)).status, 409);
  const stopped = await state();
  assert.equal(stopped.reply, "none");
  assert.deepEqual(stopped.asks, []);
  assert.equal((await (await post(stopped.rev)).json()).result, "unsupported");
  const map = buildMap({ sessions: [await read()], now: env.now(), canResume: true });
  assert.equal(map.projects[0].groups[0].threads[0].resume, undefined);
  assert.equal(map.totals.yours, 0);
  assert.equal(map.projects[0].groups[0].threads[0].state, "stopped");
  assert.deepEqual(calls, []);
  run("new", 2, "completed", { startedAt: END });
  assert.equal((await read()).reply, "now");
});

test("a helper that asks after the page refresh blocks even simultaneous submissions until resolved", async t => {
  const {env, db, insert, run, thread, read, calls} = nightly(t);
  run("parent", 1, "completed");
  insert(P + "messages", ROOT, "q", "parent", "assistant", END, '{"text":"Should I add the time?"}');
  const deck = createWaitdeck({env, adapters:[t3], allowReplies:true});
  const {origin} = new URL(await deck.listen(0));
  t.after(() => deck.server.close());
  const headers = {origin, Authorization: "Bearer " + deck.token, "content-type":"application/json"};
  const before = await (await fetch(origin + "/api/state", {headers})).json();
  const s = before.sessions[0];
  assert.equal(s.reply, "now");
  const answer = () => fetch(origin + "/api/send", {method:"POST", headers,
    body: JSON.stringify({id:s.id, rev:s.rev, run:before.run, text:"Yes", attempt:crypto.randomUUID()})});
  const sub = parentThreadId => ({lineage:{relationshipToParent:"subagent",parentThreadId}});
  thread(CHILD, sub(ROOT));
  thread("nested", sub(CHILD));
  insert(P+"runtime_requests", "nested", "approval", "pending", END);
  const replies = await Promise.all([answer(), answer()]);
  assert.equal(calls.length, 0, "a group of waiting requests cannot grant permission");
  for (const res of replies) assert.notEqual((await res.json()).result, "delivered");
  assert.equal((await read()).reply, "none");
  db.exec("UPDATE " + P + "runtime_requests SET status='resolved'");
  assert.equal((await read()).reply, "now");
  await Promise.all([answer(), answer()]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2].input, "Yes");
});

test("a helper's absorbed cancellation cannot hide its running turn at delegation time", async t => {
  const {env, run, thread, read} = nightly(t);
  run("parent", 1, "completed");
  thread(CHILD, {lineage:{relationshipToParent:"subagent",parentThreadId:ROOT}});
  run("live", 1, "running", {}, CHILD);
  run("absorbed", 2, "cancelled", {}, CHILD);
  assert.equal((await t3.read(env, CHILD)).state, "working");
  assert.equal((await read()).reply, "now");
  assert.equal((await t3.read(env, ROOT, {requireIdle:true})).reply, "none");
});

test("a steer still pending in a helper blocks delegation before it has a queued turn", async t => {
  const {env, run, thread, insert} = nightly(t);
  run("parent", 1, "completed");
  thread(CHILD, {lineage:{relationshipToParent:"subagent",parentThreadId:ROOT}});
  const idle = async () => (await t3.read(env,ROOT,{requireIdle:true})).reply;
  run("latest", 1, "completed", {}, CHILD);
  assert.equal(await idle(),"now");
  insert(P+"turn_items", CHILD, "latest", "user_message", END, '{"status":"pending","inputIntent":"steer"}');
  assert.equal(await idle(),"none");
  run("later", 2, "completed", {}, CHILD);
  assert.equal(await idle(),"now", "old signals do not block later turns");
});

test("a T3 delegation rechecks idle descendants in the last SQLite snapshot before invoking the CLI", async t => {
  const {env, db, insert, run, thread, read, calls} = nightly(t);
  run("parent", 1, "completed");
  const deck = createWaitdeck({env, adapters:[t3], allowReplies:true});
  const {origin} = new URL(await deck.listen(0));
  t.after(() => deck.server.close());
  const headers = {origin, Authorization: "Bearer " + deck.token, "content-type":"application/json"};
  const shown = await (await fetch(origin + "/api/state", {headers})).json();
  const s = shown.sessions[0];
  const text = "Use delegate_task once to review this poster.";
  const submit = (attempt = crypto.randomUUID(), requireIdle = true) => fetch(origin + "/api/send", {method:"POST", headers,
    body: JSON.stringify({id:s.id, rev:s.rev, run:shown.run, text, attempt, requireIdle})});
  const link = parentThreadId => ({lineage:{relationshipToParent:"subagent",parentThreadId}});
  thread(CHILD, link(ROOT)); run("first",1,"completed",{},CHILD);
  thread("nested", link(CHILD)); run("second",1,"running",{},"nested");
  assert.equal((await read()).reply, "now", "normal replies keep their policy");
  const blocked = async () => {
    const response = await submit();
    assert.equal(response.status, 409);
    assert.equal((await response.json()).detail, "not_sent");
    assert.equal(calls.length, 0);
  };
  await blocked();
  db.exec("UPDATE " + P + "runs SET status='queued' WHERE run_id='second'");
  await blocked();
  db.exec("UPDATE " + P + "runs SET status='completed' WHERE run_id='second'");
  insert(P+"subagents", CHILD, "running", END);
  await blocked();
  db.exec("UPDATE " + P + "subagents SET status='completed'");
  const attempt = crypto.randomUUID();
  const pair = await Promise.all([submit(attempt),submit(attempt)]);
  for (const res of pair) assert.equal((await res.json()).result,"delivered");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2].input, text);
  assert.equal((await submit(attempt,false)).status,409);
  assert.equal(calls.length, 1);
});

test("only requests in the active helper tree count, including pending sign-in and secret cards", async t => {
  const {db, insert, run, thread, read, calls} = nightly(t);
  run("parent", 1, "completed");
  const helper = {lineage:{relationshipToParent:"subagent", parentThreadId:ROOT}};
  thread(CHILD, helper);
  thread(SIDE, {lineage:{relationshipToParent:"side_chat",parentThreadId:ROOT}});
  thread(CLOSED, {...helper, settledAt:END});
  thread("unrelated");
  for (const id of [SIDE, CLOSED, "unrelated"]) insert(P+"runtime_requests", id, "user_input", "pending", END);
  assert.equal((await read()).reply, "now");
  run("edit", 1, "running", {}, CHILD);
  insert(P + "turn_items", CHILD, "edit", "secret_request", END, '{"status":"waiting"}');
  assert.equal((await read()).reply, "none");
  db.prepare("UPDATE " + P + "runs SET status='cancelled' WHERE thread_id=?").run(CHILD);
  assert.equal((await read()).reply, "now");
  insert(P + "turn_items", CHILD, "edit", "link_request", END, '{"status":"waiting"}');
  assert.equal((await read()).reply, "none");
  db.prepare("UPDATE " + P + "threads SET archived_at = ? WHERE thread_id = ?").run(END, CHILD);
  assert.equal((await read()).reply, "now");
  assert.deepEqual(calls, []);
});

test("T3 pending helper survives a cancelled run and finishes on its answer without leaking output", async t => {
  const { db, insert, run, state, thread, calls } = nightly(t);
  thread(CHILD, { lineage: { relationshipToParent: "subagent", parentThreadId: ROOT } });
  run("parent", 1, "completed");
  run("cut", 1, "cancelled", { outputSchema: { type: "object" }, startedAt: AT }, CHILD);
  insert(P + "runtime_requests", CHILD, "user_input", "pending", END);
  const parent = await state();
  assert.equal(parent.urgency.childId, "t3:" + CHILD);
  assert.equal(parent.children[0].state, "waiting_input");
  db.exec("UPDATE " + P + "runtime_requests SET status='resolved'");
  run("answer", 2, "running", { outputSchema: { type: "object" } }, CHILD);
  assert.equal((await state()).children[0].state, "working");
  db.exec("UPDATE " + P + "runs SET status='completed',payload_json='{\"output\":{\"note\":\"synthetic-secret\"}}' WHERE run_id='answer'");
  const finished = await state();
  assert.equal(finished.children[0].state, "done");
  assert.equal(finished.urgency.childId, undefined);
  assert.doesNotMatch(JSON.stringify(finished), /synthetic-secret|outputSchema/);
  assert.deepEqual(calls, []);
});

test("T3 late Antigravity steer hides the older question without inferring execution", async t => {
  const { db, insert, run, state, calls } = nightly(t);
  run("old", 1, "completed", { providerInstanceId: "antigravity", userMessageId: "start" });
  insert(P + "messages", ROOT, "question", "old", "assistant", AT, '{"text":"Should I publish the report?"}');
  assert.equal((await state()).asks.length, 1);
  insert(P + "messages", ROOT, "late", "old", "user", END, '{"text":"Yes","createdBy":"user"}');
  insert(P + "turn_items", ROOT, "old", "user_message", END, '{"status":"completed","messageId":"late","inputIntent":"steer"}');
  assert.deepEqual((await state()).asks, []);
  run("own", 2, "queued", { userMessageId: "late" });
  assert.equal((await state()).queued, true);
  db.exec("UPDATE " + P + "runs SET status='running' WHERE run_id='own'");
  assert.equal((await state()).state, "working");
  db.exec("UPDATE " + P + "runs SET status='completed' WHERE run_id='own'");
  insert(P + "messages", ROOT, "new", "own", "assistant", END, '{"text":"Should I archive the report?"}');
  assert.equal((await state()).asks.length, 1);
  assert.deepEqual(calls, []);
});

for (const t3Only of [false, true]) test(`read-only CLI shows a paused queue using only an isolated home (${t3Only ? "T3 only" : "all tools"})`, async t => {
  const { env: { home }, run, insert } = nightly(t);
  run("before", 1, "completed");
  insert(P + "messages", ROOT, "q", "before", "assistant", END, '{"text":"Should I publish now?"}');
  run("next", 2, "queued", { queueHeld: true });
  const cli = fileURLToPath(new URL("../bin/waitdeck.js", import.meta.url));
  const child = spawn(process.execPath, [cli, "--no-open", "--port", "0", ...(t3Only ? ["--t3-only"] : [])], {
    cwd: home, windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
    env: { SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home, PATH: join(home, "empty"),
      CODEX_HOME: join(home, "codex"), CLAUDE_CONFIG_DIR: join(home, "claude") },
  });
  const ended = once(child, "close"), lines = createInterface({ input: child.stdout });
  const timer = setTimeout(() => child.kill(), 15_000);
  try {
    for await (const line of lines) {
      if (!/^http:\/\/127\.0\.0\.1:\d+\/#t=/.test(line.trim())) continue;
      const { origin, hash } = new URL(line.trim());
      assert.equal((await fetch(origin)).status, 200);
      const response = await fetch(origin + "/api/state", { headers: { Authorization: "Bearer " + hash.slice(3) } });
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.repliesEnabled, false);
      assert.deepEqual(data.adapters.map(a => a.id).sort(), t3Only ? ["t3"] : ["claude", "codex", "t3"]);
      assert.equal(data.sessions.length, 1);
      const [s] = data.sessions;
      assert.equal(s.id, "t3:" + ROOT);
      assert.ok(s.queued && s.queueHeld);
      assert.equal(s.reply, "none");
      assert.deepEqual(s.asks, []);
      return;
    }
    assert.fail("Waitdeck did not announce a loopback URL");
  } finally {
    clearTimeout(timer);
    child.kill();
    await ended;
  }
});

test("pending steers wait for T3 even before a queued run exists, regardless of timestamp order", async t => {
  const { db, env, run, state, insert } = nightly(t);
  run("old", 1, "failed", { startedAt: AT });
  insert(P + "messages", ROOT, "late", "old", "user", AT, '{"text":"Already answered","createdBy":"user"}');
  insert(P + "messages", ROOT, "question", "old", "assistant", END, '{"text":"Should I publish now?"}');
  const before = await state();
  for (const inputIntent of ["steer", "promoted_queued_to_steer"]) {
    insert(P + "turn_items", ROOT, "old", "user_message", END, JSON.stringify({ status: "pending", inputIntent, messageId: "late" }));
    const [s] = await t3.list(env);
    assert.equal(s.reply, "none");
    assert.notEqual(revisionOf(s), before.rev);
    assert.equal(s.queued, false);
    assert.deepEqual((await state()).asks, []);
    const thread = buildMap({ sessions: [s], now: env.now(), canResume: true }).projects[0].groups[0].threads[0];
    assert.equal(thread.resume, undefined);
    assert.equal(thread.state, "pendingSteer");
    db.exec("DELETE FROM " + P + "turn_items");
    assert.equal((await t3.list(env))[0].reply, "now");
  }
});
