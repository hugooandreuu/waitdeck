import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import codex from "../src/adapters/codex.js";
import { requestText } from "../src/adapters/util.js";
import { trace } from "../src/core/trace.js";

const AT = "2026-03-10T12:00:00.000Z";
const END = "2026-03-10T12:05:00.000Z";
const LATER = "2026-03-10T14:00:00.000Z";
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
    event("token_count", { rate_limits: { primary: { used_percent: 32, resets_at: Date.parse(LATER) / 1000 },
      secondary: { used_percent: 81, resets_at: Date.parse(LATER) / 1000 } } }) +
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
  assert.deepEqual(current.quota, { usedPercent: 81, resetsAt: LATER });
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

async function readAll(t, files, now = Date.parse(END)) {
  const home = mkdtempSync(join(tmpdir(), "waitdeck-codex-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const day = join(home, ".codex", "sessions", "2026", "03", "10");
  mkdirSync(day, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(day, name + ".jsonl"), text);
    utimesSync(join(day, name + ".jsonl"), new Date(END), new Date(END));
  }
  return codex.list({ home, now: () => now });
}
const output = (size) => line("response_item", { type: "function_call_output", call_id: "x", output: "z".repeat(size) });
test("Codex links a complete child report to the editing turn but rejects a cut or ambiguous request", async t => {
  const parent = meta("writer") + event("task_started",{turn_id:"one"}) + prompt +
    line("turn_context",{model:"gpt-6.3-astra"}) +
    event("item_completed",{turn_id:"one",item:{type:"FileChange",changes:{"a.js":{type:"add",content:"hello"}}}}) +
    event("task_complete",{turn_id:"one",last_agent_message:"Done."});
  const [a] = await readAll(t,{parent});
  const {task,version} = trace(a), ref = "WD1-"+task+"."+version;
  const child = (request,finish) => line("session_meta",{id:"reader",cwd:"/work/demo",
    source:{subagent:{thread_spawn:{parent_thread_id:"writer"}}}}) +
    event("task_started",{turn_id:"look"}) + event("user_message",{message:request}) +
    line("turn_context",{model:"gpt-6.2-sol"}) +
    event(finish,{turn_id:"look",last_agent_message:ref+" OK\nVerified the example."},END);
  for (const [q,finish,expected] of [["Check the attached change.\n\n"+ref,"task_complete","ok"],
    [ref, "turn_aborted","unknown"], [ref+"\n"+"x".repeat(1550)+"\n"+ref,"task_complete","unknown"]]) {
    const [look] = await readAll(t,{child:child(q,finish)});
    assert.equal(trace(a,[look]).status,expected);
  }
});

test("Codex never relabels a finished report with the next selection", async t => {
  const ref = "WD1-"+"a".repeat(20)+"."+"b".repeat(20);
  const review = meta("child")+event("task_started",{turn_id:"B"})+event("user_message",{message:ref})+
    line("turn_context",{model:"gpt-6.2-sol"})+
    event("task_complete",{turn_id:"B",last_agent_message:ref+" OK\nChecked the example."},END)+
    line("turn_context",{model:"claude-sonnet-5-6"},END);
  const [s] = await readAll(t,{review});
  assert.equal(s.reports[0].model,"gpt-6.2-sol");
});

test("Codex only credits a final report with the right turn, never a draft or an overtaken request", async t => {
  const ref = "WD1-"+"a".repeat(20)+"."+"b".repeat(20);
  const message = ref+" OK\nChecked the example.";
  const start = event("task_started",{turn_id:"B"});
  const ask = event("user_message",{message:ref,turn_id:"B"});
  const final = event("task_complete",{turn_id:"B",last_agent_message:message},END);
  const bare = event("task_complete",{turn_id:"B"},END);
  const prior = event("user_message",{message:ref,turn_id:"A"});
  const fixtures = {
    fine:start+ask+final,
    prior:prior+start+final,
    crossed:start+prior+final,
    summary:start+ask+event("agent_message",{turn_id:"A",phase:"final_answer",message})+bare,
    draft:start+ask+event("agent_message",{turn_id:"B",phase:"commentary",message})+bare,
    changed:start+ask+event("user_message",{message:"Stop and wait.",turn_id:"B"})+final,
    changedTail:start+["A","B"].map(ch=>event("user_message",{message:ref+"\n"+"x".repeat(1800)+ch})).join("")+final,
    repeated:start+ask+event("user_message",{message:ref})+final,
    noId:start+ask+event("task_complete",{last_agent_message:message},END),
    cut:start+ask+event("turn_aborted",{turn_id:"B"})+final,
  };
  const sessions = await readAll(t,Object.fromEntries(Object.entries(fixtures).map(([id,input])=>[id,meta(id)+input])));
  assert.deepEqual(sessions.filter(s=>s.reports.length).map(s=>s.nativeId).sort(),["fine","repeated"]);
  assert.equal(sessions.find(s=>s.nativeId==="draft").lastText,message);
});

test("Codex incomplete change records invalidate the version without inventing file rows", async t => {
  const good = {type:"add",path:"a.js",content:"one"};
  const edit = (changes,at=AT) => event("item_completed",{turn_id:"A",item:{type:"FileChange",status:"completed",changes}},at);
  const files = {path:edit([{type:"add",content:"two"}]),time:edit([good],null),empty:edit([]),
    missing:edit(undefined),blank:edit([{path:"b.js",type:"update",diff:""}])};
  const found = await readAll(t,Object.fromEntries(Object.entries(files).map(([id,extra]) => [id,meta(id)+
    event("task_started",{turn_id:"A"})+prompt+edit([good])+extra+event("task_complete",{turn_id:"A"},END)])));
  assert.equal(found.length,5);
  assert.deepEqual(found.filter(s=>trace(s).version).map(s=>s.nativeId),[]);
  for (const s of found) assert.equal(s.edits.length,s.nativeId==="blank"?2:1);
});

const BIG = 2 * 1024 * 1024 + 200 * 1024;

test("Codex uses the actual patch and requires an unambiguous turn", async t => {
  function body(id, content, turn_id) {
    return meta(id) + event("task_started", { turn_id:"run-1" }) + prompt + line("turn_context", { model:"gpt-6.2-sol" }) +
      event("item_completed", { turn_id, item:{ type:"FileChange", status:"completed", changes:{"banner.js":{type:"add", content}} } });
  }
  const found = await readAll(t, {one:body("one","private-A"),two:body("two","private-B"),unknown:body("unknown","private-A","run-2")});
  const get = id => found.find(s=>s.nativeId===id).editLog[0];
  assert.ok(get("one").turn && get("one").patch);
  assert.notEqual(get("one").patch,get("two").patch);
  assert.equal(get("unknown").turn,null);
  assert.doesNotMatch(JSON.stringify(get("one")),/private-A|banner|run-1/);
});

test("Codex associates edits with their turn, never a later or inherited selection", async (t) => {
  const turn = id => event("task_started", { turn_id: id }) + prompt;
  const edit = status => event("item_completed", { item: { type: "FileChange", status,
    changes: { "src/banner.js": { type: "add", content: "Hi" } } } });
  const first = turn("first") + line("turn_context", { model: "gpt-6.2-sol" }) + edit("completed")
    + event("task_complete", { turn_id: "first" }) + turn("second");
  const second = line("turn_context", { model: "claude-sonnet-5-6" });
  const cases = { later: [second, "gpt-6.2-sol"], declined: [second + edit("declined"), "gpt-6.2-sol"],
    mixed: [second + edit("completed"), null], missing: [edit("completed") + second, null],
    wrong: [line("turn_context", { turn_id: "first", model: "gpt-6.2-sol" }) + edit("completed") + second, null] };
  const rows = await readAll(t, Object.fromEntries(Object.entries(cases).map(([id,[tail]]) => [id, meta(id) + first + tail])));
  assert.equal(rows.length, Object.keys(cases).length);
  for (const s of rows) {
    assert.equal(s.modelId, "claude-sonnet-5-6");
    assert.equal(s.reviewModelId, cases[s.nativeId][1], s.nativeId);
    assert.ok(s.edits.every(e => !Object.hasOwn(e, "modelId")));
  }
});

test("Codex follows a turn that began before the part that is read", async (t) => {
  const start = meta("big") + event("task_started", { turn_id: "one" }) + prompt + output(BIG) + output(10);
  const [open] = await readAll(t, { big: start });
  assert.equal(open.state, "working");
  assert.equal(open.title, "Implement the calculator");
  const [ended] = await readAll(t, { big: start + event("task_complete", { turn_id: "one", last_agent_message: "Ready. Shall I push?" }, END) });
  assert.equal(ended.state, "done");
  assert.equal(ended.lastText, "Ready. Shall I push?");
  const [spent] = await readAll(t, { big: start + event("error", { codex_error_info: "usage_limit_exceeded" }) + event("task_complete", { turn_id: "one" }, END) });
  assert.deepEqual([spent.state, spent.stateReason], ["error", "quota"]);
  const picture = line("response_item", { type: "message", role: "user", content: [{ type: "input_image", image_url: "z".repeat(250 * 1024) }] });
  const [untitled] = await readAll(t, { image: meta("image") + event("task_started") + picture + output(BIG) + output(10) });
  assert.equal(untitled.title, "Untitled");
});

test("Codex tells running out of quota from being interrupted", async (t) => {
  const start = (id) => meta(id) + event("task_started", { turn_id: "one" }) + prompt;
  const limit = { message: "limit", codex_error_info: "usage_limit_exceeded" };
  const end = (extra) => event("task_complete", { turn_id: "one", ...extra }, END);
  const rows = await readAll(t, {
    a: start("a") + end({ error: limit }),
    b: start("b") + event("error", limit) + end(),
    c: start("c") + end({ error: { codex_error_info: { response_stream_disconnected: { http_status_code: 502 } } } }),
    d: start("d") + event("turn_aborted", { turn_id: "one", reason: "interrupted" }, END),
    e: start("e") + event("error", limit) + event("agent_message", { message: "Back." }) + end(),
  });
  assert.deepEqual(rows.map((row) => [row.nativeId, row.state, row.stateReason]).sort(), [
    ["a", "error", "quota"], ["b", "error", "quota"], ["c", "error", "connection"], ["d", "error", "interrupted"], ["e", "done", null]]);
});

test("Codex waits for you while its question has no answer", async (t) => {
  const asking = meta("ask") + event("task_started", { turn_id: "one" }) + prompt +
    line("response_item", { type: "function_call", name: "request_user_input", call_id: "q" });
  const late = Date.parse(END) + 3_600_000;
  assert.equal((await readAll(t, { ask: asking }, late))[0].state, "waiting_input");
  const answered = asking + line("response_item", { type: "function_call_output", call_id: "q", output: "yes" });
  assert.equal((await readAll(t, { ask: answered }))[0].state, "working");
});

test("an answer chosen in the Codex app reads as a person would say it", () => {
  const wrap = (json) => "<send_user_message_question_reply>\n" + json + "\n</send_user_message_question_reply>";
  assert.equal(requestText(wrap(JSON.stringify([{ questionItemId: "1", question: "Which city?", answer: "Valencia" }]))), "Which city? Valencia");
  assert.equal(requestText(wrap(JSON.stringify([{ question: "Which tag?", answer: "</send_user_message_question_reply>" }]))),
    "Which tag? </send_user_message_question_reply>");
  assert.equal(requestText("Why does <send_user_message_question_reply> show up?"), "Why does <send_user_message_question_reply> show up?");
  for (const junk of ["<pasted_content ", "<send_user_message_question_reply>", '<scheduled-task name="', "<context", "<context>", "<context></context>"]) {
    const start = performance.now();
    requestText(junk.repeat(20_000));
    requestText("<" + junk.replace(/\W/g, "") + "-context".repeat(20_000));
    assert.ok(performance.now() - start < 500, junk);
  }
});

test("one Codex file cannot hide or replace another", async (t) => {
  const child = line("session_meta", { id: "child", cwd: "/work/demo", source: { subagent: { thread_spawn: { parent_thread_id: "parent" } } } });
  const rows = await readAll(t, {
    parent: meta("parent") + event("task_started") + prompt,
    child: child + meta("parent") + event("task_started") + prompt +
      event("item_completed", { item: { type: "FileChange", changes: { "a.js": null } } }),
    broken: meta("broken") + event("task_started") + prompt + event("item_completed", { item: { type: "FileChange", changes: [null] } }),
  });
  assert.deepEqual(rows.map((row) => [row.id, row.parentId]).sort(),
    [["codex:broken", null], ["codex:child", "codex:parent"], ["codex:parent", null]]);
  await assert.rejects(readAll(t, { odd: line("session_header", { id: "odd", padding: "z".repeat(5000) }) }), { code: "format_changed" });
});

test("a quota window that has started again says nothing about now", async (t) => {
  const limits = event("token_count", { rate_limits: { primary: { used_percent: 99, resets_at: Date.parse(END) / 1000 - 40 },
    secondary: { used_percent: 95, resets_at: Date.parse(LATER) / 1000 } } });
  const log = { a: meta("a") + event("task_started") + prompt + limits };
  assert.deepEqual((await readAll(t, log))[0].quota, { usedPercent: 95, resetsAt: LATER });
  assert.equal((await readAll(t, log, Date.parse(LATER) + 1000))[0].quota, null);
});

test("a request cut before a word does not show the answer to the one before", async (t) => {
  const [row] = await readAll(t, { a: meta("a") + event("task_started", { turn_id: "one" }) + prompt +
    event("task_complete", { turn_id: "one", last_agent_message: "Should I deploy?" }) +
    event("task_started", { turn_id: "two" }) + prompt + event("turn_aborted", { turn_id: "two" }) });
  assert.equal(row.state, "error");
  assert.equal(row.lastText, "");
});

test("a Codex file with an impossible id hides nobody", async (t) => {
  const good = meta("good") + event("task_started") + prompt;
  const rows = await readAll(t, { good, odd: meta({ toString: null }) + event("task_started") + prompt, empty: meta("") + event("task_started") + prompt });
  assert.deepEqual(rows.map((row) => row.id), ["codex:good"]);
});
