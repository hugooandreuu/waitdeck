// A busy local inbox. Only the fake server below can receive a test reply.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, settle, storage } from "./helpers/page.js";
import { buildState } from "../src/state.js";
import { demoSessions } from "../src/demo.js";

const time = Date.now(), ago = min => new Date(time - min * 60_000).toISOString();
const thread = (id, project, group, title, text, age, more = {}) => ({
  ...demoSessions(time)[0], id: "t3:" + id, nativeId: id, project: group || project, title, model: "Model " + id,
  place: { projectName: project, projectId: project, groupName: group, groupId: group },
  lastText: text, since: ago(age), lastActivityAt: ago(age), tasks: [], edits: [], branch: null,
  turns: [{ asked: title, answer: text, state: "done", startedAt: ago(age + 1), endedAt: ago(age) }], ...more
});
const newest = thread("poster", "Studio", "Shows", "Workshop", "¿Añado la hora de cierre al cartel?", 1);
const older = thread("cover", "Press", "Shows", "Book cover", "Should I send the preview today?", 500);
const third = thread("leaflet", "Studio", "Books", "Leaflet", "Do you want the new design?", 4);
const root = thread("gallery", "Studio", "Shows", "Gallery", "", 15, { state: "working" });
const child = thread("helper", "Studio", "Shows", "Resize photos", "", 3, { parentId: root.id, state: "working" });
const nested = thread("nested", "Studio", "Shows", "Check contrast", "", 2, { parentId: child.id, state: "waiting_permission" });
const common = [older, root, child, nested, third, newest];

async function start(rows = common, options = {}, reply = { json: { result: "delivered" } }) {
  const w = { rows, run: "one", write: true };
  w.state = () => buildState({ sessions: w.rows, adapters: [{ id: "t3", name: "T3 Code", found: true }],
    version: "0", run: w.run, demo: false, repliesEnabled: w.write, now: time });
  const local = storage();
  local.setItem("waitdeck.lang", JSON.stringify("es"));
  w.p = openPage({ local, server: (path) => path === "api/state" ? { json: w.state() } : reply, ...options });
  await settle();
  return w;
}
const ids = (p, selector = ".map-thread") => p.doc.body.querySelectorAll(selector).map(e => e.dataset.id);

test("39 threads land on a map with the newest answerable question readable before touching any controls", async () => {
  const history = Array.from({ length: 35 }, (_, i) => thread("past" + i, "Studio", "Shows", "Archived issue " + i, "All done.", 1200 + i));
  const { p } = await start([...common, ...history]);
  assert.equal(p.act("layout", "map")?.getAttribute("aria-pressed"), "true");
  assert.match(p.find(".map-latest").textContent, /hora de cierre/);
  assert.match(p.find(".map-latest").textContent, /Studio.*Shows.*Workshop/);
  assert.match(p.find(".map-notice").textContent, /permiso/);
  assert.match(p.find(".map-notice").textContent, /Check contrast/);
  assert.deepEqual(ids(p).sort(), [root.id, newest.id].sort());
  assert.ok(!p.find(".card"));
  assert.ok(!p.act("inboxAnswer"));
  assert.ok(p.press("mapFinished"));
  assert.equal(ids(p).length, 37);
  assert.ok(p.press("mapOpen", newest.id));
  assert.deepEqual(ids(p, ".card"), [newest.id]);
  assert.ok(p.act("inboxAnswer", "yes"));
  assert.deepEqual(p.sent(), []);
});

test("the selected branch shows open questions beside their own titles without repeating the lead or hidden replies", async () => {
  const second = thread("invite", "Studio", "Shows", "Invitation", "¿Dónde pongo la hora del taller?", 5);
  const done = thread("sent", "Studio", "Shows", "Already sent", "Should I send the poster?", 10, {turnReceipt:"delivered"});
  const w = await start([...common, second, done]), {p} = w;
  assert.equal(p.doc.body.querySelectorAll(".map-excerpt").length, 1);
  const row = p.find(".map-excerpt").closest("button");
  assert.equal(row.dataset.id, second.id);
  assert.match(row.textContent, /Invitation/);
  assert.match(row.textContent, /Model invite/);
  assert.equal(p.find(".map-excerpt").textContent, second.lastText);
  assert.doesNotMatch(p.find(".map-branches").textContent, /hora de cierre|send the poster|new design/);
  w.rows = w.rows.map(s => s.id === second.id ? {...s, queued:true} : s);
  await p.poll();
  assert.ok(!p.find(".map-excerpt"));
  assert.deepEqual(p.sent(), []);
});

test("project and folder selection never mixes names, stays put on refresh and keeps a note on return", async () => {
  const w = await start(), { p } = w;
  const [book, project, leaf] = [older, newest, third].map(s => w.state().sessions.find(t => t.id === s.id).nav);
  assert.ok(p.press("mapProject", book?.key));
  assert.deepEqual(ids(p), [older.id]);
  assert.ok(p.press("mapProject", project.key));
  assert.ok(p.press("mapFolder", leaf.folderKey));
  assert.deepEqual(ids(p), [third.id]);
  w.rows = [thread("new", "Music", "Shows", "Evening", "Should I cancel the event?", 0), ...common];
  await p.poll();
  assert.deepEqual(ids(p), [third.id]);
  assert.ok(p.press("mapOpen", third.id));
  p.type(".reply textarea", "Keep this in the leaflet");
  assert.ok(p.press("mapBack"));
  assert.deepEqual(ids(p), [third.id]);
  p.type("#q", "Studio Books design");
  assert.deepEqual(ids(p), [third.id]);
  assert.ok(p.press("mapOpen", third.id));
  assert.equal(p.find(".reply textarea").value, "Keep this in the leaflet");
  assert.deepEqual(p.sent(), []);
});

test("a missing or blocked question is never replaced by a different destination, including in read-only", async () => {
  const w = await start(), { p } = w;
  assert.ok(p.press("layout", "questions"));
  assert.deepEqual(ids(p), [newest.id, third.id, older.id]);
  assert.ok(p.press("mapOpen", newest.id));
  w.rows = common.filter(s => s.id !== newest.id);
  await p.poll();
  assert.ok(!p.act("inboxAnswer"));
  assert.ok(!p.find(".card"));
  assert.ok(p.press("mapBack"));
  w.write = false; w.rows = [...common, { ...nested, id: "t3:other", parentId: third.id }];
  await p.poll();
  assert.deepEqual(ids(p), [newest.id, older.id]);
  assert.ok(p.press("mapOpen", newest.id));
  assert.ok(!p.act("inboxAnswer"));
  assert.deepEqual(p.sent(), []);
});

test("a subagent shows its actual parent, blocker and progress without becoming an independent recipient", async () => {
  const { p } = await start([ ...common.filter(s=>s.id!==child.id), { ...child, tasks: [
    { status:"completed",text:"Do not include" }, { status:"pending",text:"Nor this" }] } ]);
  assert.ok(p.press("layout", "agents"));
  assert.match(p.find(".agent-family").textContent, /Gallery.*Resize photos.*Check contrast/);
  assert.match(p.find(".agent-family").textContent, /permiso/);
  assert.match(p.find(".agent-family").textContent, /1.*2/);
  assert.doesNotMatch(p.find(".agent-family").textContent, /Do not include|Nor this/);
  assert.ok(p.find(".agent-kids .agent-kids"));
  assert.ok(!p.act("mapOpen", nested.id));
  assert.ok(p.press("mapOpen", root.id));
  assert.equal(p.find(".card").dataset.id, root.id);
  assert.ok(!p.act("inboxAnswer"));
  assert.ok(!p.find(".reply textarea"), "a helper permission cannot be granted by replying to the parent");
  assert.match(p.find(".map-blocked").textContent, /Check contrast/);
  assert.match(p.find(".map-blocked").textContent, /T3 Code/);
  assert.deepEqual(p.sent(), []);
});

test("map navigation and the first click after a change cannot send, a deliberate second action sends once", async () => {
  const w = await start(), {p} = w;
  assert.ok(p.press("mapOpen", newest.id));
  p.press("inboxAnswer", "yes");
  assert.deepEqual(p.sent(), []);
  p.wait(600);
  assert.ok(p.press("inboxAnswer", "yes"));
  p.press("inboxAnswer", "yes", 2);
  await settle();
  assert.deepEqual(p.sent().map(x=>[x.id,x.text]), [[newest.id, "Sí"]]);
  p.press("mapBack");
  assert.doesNotMatch(p.find(".map-latest")?.textContent ?? "", /hora de cierre/);
});

test("choosing a project or a folder scopes questions, notifications, helpers and the entire round until cleared", async () => {
  const w = await start(), { p } = w;
  const nav = w.state().sessions.find(s => s.id === older.id).nav;
  p.press("mapProject", nav.key);
  assert.match(p.find(".map-latest").textContent, /Book cover/);
  assert.ok(!p.find(".map-notice"));
  assert.ok(p.press("layout", "agents"));
  assert.ok(!p.find(".agent-family"));
  p.press("layout", "questions");
  assert.deepEqual(ids(p), [older.id]);
  assert.ok(p.press("round"));
  assert.match(p.text(), /Book cover/);
  assert.doesNotMatch(p.text(), /Workshop|Leaflet/);
  p.key("Escape");
  assert.ok(p.press("clear"));
  assert.deepEqual(ids(p), [newest.id, third.id, older.id]);
  p.press("layout", "map");
  p.press("mapFolder", w.state().sessions.find(s => s.id === third.id).nav.folderKey);
  assert.match(p.find(".map-latest").textContent, /Leaflet/);
  p.press("layout", "questions");
  assert.deepEqual(ids(p), [third.id]);
  assert.deepEqual(p.sent(), []);
});

test("the delegation picker is bounded, all suggestions stay editable and a second brief cannot replace a draft", async () => {
  const past = Array.from({length: 24}, (_,i) => thread("older" + i, "Studio", "Shows", "Old task " + i, "All done.", 1200 + i));
  const {p} = await start([...common, ...past]);
  p.press("layout", "agents"); p.press("mapBrief");
  assert.ok(p.act("mapPrepare", newest.id));
  assert.ok(ids(p).length <= 6);
  assert.ok(!p.act("mapPrepare", root.id));
  assert.ok(p.press("mapRole", "compare"));
  assert.ok(p.press("mapPrepare", newest.id));
  assert.match(p.find(".reply textarea").value, /compare dos formas/);
  p.type(".reply textarea", "Solo comparar el titular");
  p.press("mapBack");
  p.press("mapBrief");
  assert.ok(!p.act("mapPrepare", newest.id));
  p.press("layout", "map");
  p.press("mapOpen", newest.id);
  assert.equal(p.find(".reply textarea").value, "Solo comparar el titular");
  assert.deepEqual(p.sent(), []);
});

test("a T3 request names the delegation explicitly, survives reload and cannot report a child on delivery alone", async () => {
  const session = storage(), prompts = [];
  const {p} = await start([newest, older], {session});
  p.press("layout", "agents"); p.press("mapBrief");
  assert.match(p.find(".agent-sample textarea").value, /delegate_task/);
  p.press("mapRole", "compare");
  const text = p.find(".agent-sample textarea").value;
  assert.match(text, /delegate_task/);
  p.press("mapPrepare", newest.id);
  assert.equal(p.find(".reply textarea").value, text);
  assert.deepEqual(p.sent(), []);
  const w = await start([newest, older], {session, confirm: m => prompts.push(m) > 1}), q = w.p;
  q.press("mapOpen", newest.id);
  assert.match(q.find(".review-note").textContent, /cuota/);
  assert.match(q.find(".reply .send").textContent, /Pedir subagente/);
  q.submit(".reply");
  assert.equal(q.sent().length, 0);
  assert.ok(!q.find(".agent-receipt"));
  q.submit(".reply"); await settle();
  assert.ok(prompts.every(m => m.includes(text) && m.includes("Studio / Shows / Workshop")));
  assert.equal(q.sent().length, 1);
  assert.equal(q.sent()[0].text, text);
  assert.equal(q.sent()[0].id, newest.id);
  assert.match(q.find(".agent-receipt").textContent, /sin confirmar/i);
  q.press("layout", "agents");
  assert.match(q.find(".agent-receipt").textContent, /Workshop/);
  assert.ok(q.press("mapOpen", newest.id));
  assert.equal(q.find(".card").dataset.id, newest.id);
  q.press("mapBack");
  assert.ok(!q.find(".agent-worker"));
  assert.match(q.act("layout", "agents").textContent, /0/);
  w.rows.push({ ...child, parentId: older.id }); await q.poll();
  assert.ok(q.find(".agent-receipt"), "a different family cannot confirm it");
  w.rows.push({ ...child, id:"t3:inspector", parentId: newest.id, title: "Verify time" });
  await q.poll();
  assert.ok(!q.find(".agent-receipt"));
  assert.match(q.text(), /Verify time/);
  assert.equal(q.sent().length, 1);
});

test("a prepared request that is queued or unconfirmed never announces a new helper", async () => {
  for (const result of ["queued", "unknown"]) {
    const reply = result === "queued" ? {json:{result}} : {status:200};
    const {p} = await start([newest], { confirm: () => true }, reply);
    p.press("layout", "agents"); p.press("mapBrief"); p.press("mapPrepare", newest.id);
    p.submit(".reply"); await settle();
    assert.equal(p.sent().length, 1);
    assert.match(p.find(".card").textContent, result === "queued" ? /cola/i : /comprueba|sabe|confirmar/i);
    assert.ok(!p.find(".agent-receipt"));
    p.press("layout", "agents");
    assert.ok(!p.find(".agent-worker") && !p.find(".agent-receipt"));
    assert.equal(p.sent().length, 1);
  }
});

test("editing away the delegation instruction sends only the user's text, with the original confirmation", async () => {
  const prompts = [], {p} = await start([newest], { confirm: prompt => !!prompts.push(prompt) });
  p.press("layout", "agents"); p.press("mapBrief");
  p.type(".agent-sample textarea", "Explica solo la hora de cierre.");
  p.press("mapPrepare", newest.id);
  assert.equal(p.find(".reply .send").textContent, "Enviar");
  p.submit(".reply"); await settle();
  assert.equal(prompts.length, 1);
  assert.doesNotMatch(prompts[0], /delegate_task/);
  assert.deepEqual(p.sent().map(x => x.text), ["Explica solo la hora de cierre."]);
  assert.ok(!p.find(".agent-receipt"));
});

test("prior and nested helpers are not a new direct child and hiding the notice cannot re-send", async () => {
  const past = { ...child, state: "done", parentId: newest.id };
  const w = await start([newest, past], { confirm: () => true }), {p} = w;
  p.press("layout", "agents"); p.press("mapBrief"); p.press("mapPrepare", newest.id);
  p.submit(".reply"); await settle();
  assert.ok(p.find(".agent-receipt"));
  w.rows.push({ ...nested, state: "working" });
  await p.poll();
  assert.ok(p.find(".agent-receipt"));
  assert.ok(p.press("hideRequest", newest.id));
  assert.ok(!p.find(".agent-receipt"));
  p.press("layout", "agents");
  assert.ok(!p.find(".agent-receipt"));
  assert.equal(p.sent().length, 1);
});

async function prepareTask(reply, answers = () => true, extra = []) {
  const w = await start([newest, ...extra], {confirm: answers}, reply), {p} = w;
  p.press("layout", "agents"); p.press("mapBrief");
  assert.ok(p.press("mapPrepare", newest.id));
  assert.ok(p.find(".reply textarea"));
  return w;
}

test("cut and paste keeps the helper confirmation, even when the empty input event fires", async () => {
  const prompts = [], {p} = await prepareTask(undefined, value => { prompts.push(value); return false; });
  const original = p.find(".reply textarea").value;
  p.type(".reply textarea", "");
  p.type(".reply textarea", original);
  p.submit(".reply"); await settle();
  assert.deepEqual(p.sent(), []);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes(original));
});

test("reload between cutting and pasting a helper draft keeps confirmation, revision and idle policy", async () => {
  const session = storage(), prompts = [];
  const {p} = await start([newest], {session});
  p.press("layout","agents"); p.press("mapBrief"); p.press("mapPrepare",newest.id);
  const text = p.find(".reply textarea").value;
  p.type(".reply textarea", "");
  const {p:q} = await start([newest], {session, confirm:m => prompts.push(m)>1});
  q.press("mapOpen",newest.id);
  assert.equal(q.find(".reply textarea").value, "");
  q.type(".reply textarea",text);
  q.submit(".reply"); await settle();
  assert.equal(q.sent().length,0);
  assert.equal(prompts.length,1);
  q.submit(".reply"); await settle();
  assert.equal(q.sent().length,1);
  assert.equal(q.sent()[0].requireIdle,true);
  assert.equal(q.sent()[0].text,text);
});

test("cutting the request cannot quietly rebase the draft on a different question", async () => {
  const prompts = [], w = await prepareTask(undefined, value => !!prompts.push(value)), {p} = w;
  const original = p.find(".reply textarea").value;
  p.type(".reply textarea", "");
  w.rows[0] = {...newest, lastText:"¿Cambio la tipografía?"};
  await p.poll();
  p.type(".reply textarea", original);
  p.submit(".reply"); await settle();
  assert.equal(p.sent().length, 0);
  assert.deepEqual(prompts, []);
  assert.ok(p.find(".review-note"));
});

test("a missing receipt after reload cannot turn into a second send", async () => {
  const session = storage();
  const {p} = await start([newest], {session, confirm: () => true}, {status:200});
  p.press("layout","agents"); p.press("mapBrief"); p.press("mapPrepare",newest.id);
  p.submit(".reply"); await settle();
  const [first] = p.sent();
  const {p:q} = await start([newest], {session}, {status:404, json:{error:"unknown_attempt"}});
  q.press("mapOpen", newest.id);
  assert.equal(q.find(".reply .send").textContent, "Comprobar envío");
  q.submit(".reply"); await settle();
  q.submit(".reply"); await settle();
  assert.deepEqual(q.sent(), []);
  assert.deepEqual(q.calls.filter(([url]) => url === "api/receipt"), [["api/receipt", {
    id:first.id, attempt:first.attempt, rev:first.rev, run:first.run,
  }]]);
  assert.ok(!q.find(".reply .send"));
  assert.equal(q.find(".reply textarea").value, first.text);
});

test("new helper requests recheck the family and target at submit even if the parent's revision is unchanged", async () => {
  for (const change of ["child", "count", "queue", "orphan"]) {
    const prompts = [], w = await prepareTask(undefined, value => !!prompts.push(value)), {p} = w;
    const before = w.state().sessions[0].rev;
    if (change === "child") w.rows.push({ ...child, parentId:newest.id });
    if (change === "count") w.rows[0] = {...newest, place:{ ...newest.place, activeHelpers:1 }};
    if (change === "queue") w.rows[0] = {...newest, queued:true};
    if (change === "orphan") w.rows[0] = {...newest, parentId:"t3:missing"};
    await p.poll();
    assert.equal(w.state().sessions[0].rev, before);
    assert.ok(p.find(".reply textarea").value.includes("delegate_task"));
    // Simulate pressing Enter or a submit event from the previous render.
    p.submit(".reply"); await settle();
    assert.equal(p.sent().length, 0, change);
    assert.deepEqual(prompts, []);
    assert.ok(p.find(".reply .send").hasAttribute("disabled"));
  }
});

test("an older request notice does not remain alongside a new unknown delivery", async () => {
  const reply = {json: {result:"delivered"}}, w = await prepareTask(reply), {p} = w;
  p.submit(".reply"); await settle();
  assert.ok(p.find(".agent-receipt"));
  w.rows[0] = {...newest, lastText:"¿Cambio el tamaño de letra?"}; await p.poll();
  p.type(".reply textarea","Voy a revisarlo.");
  delete reply.json;
  p.submit(".reply"); await settle();
  assert.equal(p.sent().length, 2);
  assert.ok(!p.find(".agent-receipt"));
  assert.match(p.find(".card").textContent, /comprueba|sabe|confirmar/i);
});

test("a later uncertain round delivery also retires an older delegation notice", async () => {
  const reply = {json: {result:"delivered"}}, w = await prepareTask(reply), {p} = w;
  p.submit(".reply"); await settle();
  assert.ok(p.find(".agent-receipt"));
  w.rows[0] = {...newest, lastText:"Should I change the font size?"}; await p.poll();
  delete reply.json;
  p.press("layout","questions"); p.press("round"); p.wait(600);
  p.press("pick","yes"); p.press("deliver"); await settle();
  assert.equal(p.sent().length, 2);
  assert.ok(!p.sent()[1].requireIdle);
  p.press("leave"); p.press("layout","agents"); p.press("mapOpen",newest.id);
  assert.ok(p.act("cardAbsent"));
  assert.ok(!p.find(".agent-receipt"));
});

test("checking an unknown delegation only reads the original receipt, including after a child appears", async () => {
  const reply = {status:200}, w = await prepareTask(reply), {p} = w;
  p.submit(".reply"); await settle();
  const [first] = p.sent();
  assert.equal(first.requireIdle, true);
  w.rows.push({ ...child, parentId:newest.id }); await p.poll();
  reply.json = {result:"delivered"};
  p.submit(".reply"); await settle();
  assert.equal(p.sent().length, 1);
  assert.deepEqual(p.calls.filter(([url]) => url === "api/receipt"), [["api/receipt", {
    id:first.id, attempt:first.attempt, rev:first.rev, run:first.run,
  }]]);
  assert.ok(!p.find(".agent-receipt"));
  assert.match(p.find(".detail").textContent, /Resize photos/);
});

test("a closed worker with stale activity stays out of the team and its child cannot acknowledge a direct request", async () => {
  const stale = {...child, closed:true, parentId:newest.id};
  const w = await prepareTask(), {p} = w;
  p.submit(".reply"); await settle();
  w.rows = [{...newest, place:{ ...newest.place, activeHelpers:1 }}, stale];
  await p.poll();
  p.press("layout","agents");
  assert.ok(!p.find(".agent-worker"));
  assert.ok(p.find(".agent-unnamed"));
  assert.match(p.act("layout","agents").textContent, /1/);
  assert.ok(p.find(".agent-receipt"));
  w.rows[1] = { ...stale, state:"waiting_permission" };
  w.rows.push({...nested, state:"working"});
  await p.poll();
  assert.ok(p.find(".agent-receipt"), "a grandchild cannot become a direct child");
  assert.match(p.find(".agent-worker").textContent,/Check contrast/);
  assert.equal(p.sent().length, 1);
});

test("the threads view still has direct links to questions and subagents in the map's order", async () => {
  const {p} = await start();
  const order = selector => p.doc.body.querySelectorAll(selector).filter(el => el.dataset.act === "layout").map(el => el.dataset.v);
  const initial = order(".map-nav button");
  assert.deepEqual(initial,["map","questions","agents","list"]);
  p.press("layout","list");
  assert.deepEqual(order(".layouts button").slice(0,4),initial);
  assert.ok(p.press("layout","agents"));
  assert.ok(p.find(".agent-family"));
  p.press("layout","list");
  assert.ok(p.press("layout","questions"));
  assert.ok(p.find(".map-inbox"));
  assert.deepEqual(p.sent(),[]);
});

test("when a whole folder disappears the old selection does not silently become another recipient", async () => {
  const w = await start(), {p} = w;
  p.press("mapFolder", w.state().sessions.find(s => s.id === third.id).nav.folderKey);
  w.rows = common.filter(s => s.id !== third.id);
  await p.poll();
  assert.deepEqual(ids(p), []);
  assert.ok(!p.find(".map-latest"));
  assert.ok(p.press("clear"));
  assert.match(p.find(".map-latest").textContent, /Workshop/);
  assert.deepEqual(p.sent(), []);
});

test("active helpers without individual threads are shown separately from past events and never counted twice", async () => {
  const anonymous = {...root, place: {...root.place, activeHelpers: 2}, counts:{subagents:8}};
  const {p} = await start([anonymous, {...older, counts:{subagents: 4}}]);
  p.press("layout", "agents");
  assert.match(p.act("layout", "agents").textContent, /2/);
  assert.match(p.find(".agent-unnamed").textContent, /2 ayudantes/);
  assert.match(p.find(".agent-activity").textContent, /Book cover/);
  assert.doesNotMatch(p.find(".agent-activity").textContent, /Trabajando/);
  const both = await start([anonymous, child, nested]);
  both.p.press("layout", "agents");
  assert.ok(!both.p.find(".agent-unnamed"));
  assert.match(both.p.act("layout", "agents").textContent, /2/);
  assert.deepEqual(p.sent(), []);
});

test("a finished child cannot hide new activity from the same parent", async () => {
  const active = { ...root, place: { ...root.place, activeHelpers: 1 } };
  const past = { ...child, state: "done", lastText: "Ready." };
  const w = await start([active, past]), {p} = w;
  assert.equal(w.state().sessions[0].activeHelpers, 1);
  assert.match(p.act("mapHelpers", root.id).textContent, /2 ayudantes/);
  p.press("mapHelpers", root.id);
  assert.match(p.find(".agent-unnamed").textContent, /1 ayudante/);
  assert.match(p.find(".agent-worker").textContent, /Resize photos/);
  p.press("layout", "agents");
  assert.match(p.find(".agent-group h3").textContent, /Trabajando/i);
  assert.match(p.find(".agent-unnamed").textContent, /1 ayudante/);
  assert.ok(p.press("mapOpen", root.id));
  assert.match(p.find(".detail").textContent, /1 ayudante/);
  assert.match(p.find(".detail").textContent, /Resize photos/);
  w.rows = [active, child]; await p.poll();
  p.press("mapBack");
  assert.ok(!p.find(".agent-unnamed"));
  assert.match(p.act("layout", "agents").textContent, /1/);
  assert.deepEqual(p.sent(), []);
});

test("only the unaccounted portion of the runtime count is shown beside named helpers", async () => {
  const active = { ...root, place: { ...root.place, activeHelpers: 3 } };
  const w = await start([active, child, nested]), {p} = w;
  assert.equal(w.state().sessions[0].activeHelpers, 1);
  p.press("layout", "agents");
  assert.match(p.act("layout", "agents").textContent, /3/);
  assert.match(p.find(".agent-unnamed").textContent, /1 ayudante/);
  assert.match(p.find(".agent-family").textContent, /Check contrast/);
  assert.ok(!p.act("mapPrepare", root.id));
  assert.deepEqual(p.sent(), []);
});

test("read-only and demo visitors can practise briefs and copy only on request, never triggering a send", async () => {
  const copies = [], w = await start(common, {clipboard: async t => copies.push(t)}), {p} = w;
  w.write = false; await p.poll();
  p.press("layout", "agents"); p.press("mapBrief");
  assert.ok(!p.act("mapPrepare"));
  assert.match(p.find(".agent-sample textarea").value, /último resultado/);
  assert.ok(p.type(".agent-sample textarea", "Consulta ficticia"));
  p.key("Enter");
  assert.deepEqual(copies, []);
  p.press("mapRole", "compare");
  assert.match(p.find(".agent-sample textarea").value, /compare dos formas/);
  p.press("mapRole", "review");
  assert.equal(p.find(".agent-sample textarea").value, "Consulta ficticia");
  assert.ok(p.press("mapCopy"));
  await settle();
  assert.deepEqual(copies, ["Consulta ficticia"]);
  assert.deepEqual(p.sent(), []);
});

test("open one helper tree on the map without opening a chat or losing the selected folder", async () => {
  const {p} = await start();
  assert.ok(p.press("mapHelpers", root.id));
  assert.equal(p.act("mapHelpers", root.id).getAttribute("aria-expanded"), "true");
  assert.match(p.find(".map-leaves .agent-kids").textContent, /Resize photos.*Check contrast/);
  assert.ok(!p.find(".card"));
  p.key("Escape");
  assert.ok(!p.find(".map-leaves .agent-kids"));
  assert.equal(p.doc.activeElement.dataset.id, root.id);
  assert.ok(p.press("mapOpen", newest.id));
  assert.ok(p.press("hand", "done"));
  assert.ok(!p.find(".map-focus"));
  assert.ok(!p.find(".card"));
  assert.ok(p.find(".map-branches"));
  assert.doesNotMatch(p.find(".map-latest")?.textContent ?? "", /Workshop/);
  assert.deepEqual(p.sent(), []);
});

test("the helper remains a read-only reference, including when a branch changes under the pointer", async () => {
  const w = await start(), {p} = w;
  assert.ok(p.press("mapHelpers", root.id));
  const group = w.state().sessions.find(s => s.id === older.id).nav;
  assert.ok(p.press("mapProject", group.key));
  assert.ok(!p.find(".map-leaves .agent-kids"));
  assert.ok(!p.act("mapOpen", child.id));
  p.press("clear");
  assert.equal(p.act("mapHelpers", root.id).getAttribute("aria-expanded"), "false");
  assert.deepEqual(p.sent(), []);
});

test("a reply started inside one thread never opens the rest of the inbox behind the selected question", async () => {
  const w = await start(), {p} = w;
  w.write = false; await p.poll();
  p.press("mapOpen", newest.id);
  assert.ok(p.press("round", newest.id));
  assert.equal(p.doc.body.querySelectorAll(".track button").length, 1);
  assert.match(p.find(".track").textContent, /Workshop/);
  assert.doesNotMatch(p.find(".track").textContent, /Leaflet|Book cover/);
  p.press("leave");
  assert.equal(p.find(".card").dataset.id, newest.id);
  p.key("a");
  assert.equal(p.doc.body.querySelectorAll(".track button").length, 1);
  p.press("leave");
  p.press("layout", "questions");
  p.press("round");
  assert.equal(p.doc.body.querySelectorAll(".track button").length, 3);
  assert.deepEqual(p.sent(), []);
});

test("a local brief survives a change in available threads, and editing, Enter and cancelling never send it", async () => {
  const checks = [];
  const w = await start([root, child], { confirm: question => { checks.push(question); return false; } }), {p} = w;
  p.press("layout", "agents"); p.press("mapBrief");
  const msg = "Compara tres horarios de prueba. No reserves nada.";
  p.type(".agent-sample textarea", msg);
  p.key("Enter");
  w.rows = common; await p.poll();
  assert.equal(p.find(".agent-sample textarea")?.value, msg);
  assert.ok(p.press("mapPrepare", newest.id));
  assert.equal(p.find(".reply textarea").value, msg);
  p.key("Enter");
  await settle();
  assert.equal(checks.length, 1);
  assert.ok(checks[0].includes("Workshop") && checks[0].includes(msg));
  assert.equal(p.find(".reply textarea").value, msg);
  assert.deepEqual(p.sent(), []);
});

test("a folder limits cross-thread file notices even in a card and in the classic inbox", async () => {
  const edits = [{path:"/fixture/code/poster.js", at:ago(2), added:1, removed:1}];
  const w = await start([{...root, edits}, {...third, edits, state:"working", lastText:""}, newest]), {p} = w;
  const folder = w.state().sessions.find(s => s.id === root.id).nav.folderKey;
  assert.ok(p.press("mapFolder", folder));
  assert.ok(p.press("mapOpen", root.id));
  const check = () => {
    const notice = p.find(".advice li.collision");
    assert.match(notice.textContent, /poster\.js/);
    assert.doesNotMatch(notice.textContent, /Leaflet/);
    assert.ok(notice.querySelector(".ed-out"));
    assert.ok(!p.act("reveal", third.id));
  };
  check();
  p.press("mapBack");
  p.press("layout", "list");
  check();
  p.press("clear");
  assert.ok(p.act("reveal", third.id));
  assert.deepEqual(p.sent(), []);
});

test("narrow thread lists can show the actual question in place of a generic label, never over a deadline or permission", async () => {
  const {p} = await start([newest, {...third, lastText:"¿Confirmas la entrega para mañana?"}, root, child, nested]);
  p.press("layout","list");
  const cards = p.doc.body.querySelectorAll(".card");
  const summary = s => cards.find(el => el.dataset.id === s.id).querySelector(".summary");
  assert.match(summary(newest).textContent, /¿Añado la hora de cierre al cartel/);
  assert.ok(summary(newest).matches(".show-question"));
  assert.match(summary(third).querySelector(".why").textContent, /mañana/i);
  assert.ok(!summary(third).matches(".show-question"));
  assert.match(summary(root).querySelector(".why").textContent, /permiso/i);
  assert.ok(!summary(root).matches(".show-question"));
  assert.deepEqual(p.sent(), []);
});

test("missing drafts cannot be opened inside an unrelated project, but remain recoverable after clearing filters", async () => {
  const w = await start(), {p} = w;
  assert.ok(p.press("mapOpen", newest.id));
  p.type(".reply textarea", "Not for the Press project");
  p.press("mapBack");
  p.press("mapProject", w.state().sessions.find(s => s.id === older.id).nav.key);
  w.rows = common.filter(s => s.id !== newest.id);
  await p.poll();
  assert.ok(!p.act("recovery"));
  p.press("clear");
  assert.ok(p.press("recovery"));
  assert.equal(p.find(".recovery textarea").value, "Not for the Press project");
  assert.deepEqual(p.sent(), []);
});

const request = {...nested, parentId: newest.id};
test("Enter on a draft made read-only by a helper's new permission cannot submit it", async () => {
  const w = await start([newest]), {p} = w;
  assert.ok(p.press("mapOpen", newest.id));
  assert.ok(p.type(".reply textarea", "Keep this private"));
  w.rows.push(request);
  await p.poll();
  const note = p.find(".map-blocked textarea");
  assert.equal(note.value, "Keep this private");
  assert.ok(note.hasAttribute("readonly"));
  note.focus();
  p.key("Enter");
  await settle();
  assert.deepEqual(p.sent(), []);
  w.rows.pop();
  await p.poll();
  assert.equal(p.find(".reply textarea").value, "Keep this private");
  assert.deepEqual(p.sent(), []);
});

for (const during of ["poll", "final check"]) {
  test("a new subagent request closes a round for sending at " + during + " even without a new parent turn", async () => {
    const copies = [], w = await start([newest], {clipboard:async t=>copies.push(t)}), {p} = w;
    p.press("layout","questions");
    p.press("round");
    p.wait(600);
    assert.ok(p.press("pick", "yes"));
    w.rows.push({...request, state:"waiting_input"});
    if (during === "poll") await p.poll();
    else { assert.ok(p.press("deliver")); await settle(); }
    assert.deepEqual(p.sent(), []);
    assert.ok(!p.act("deliver"));
    assert.ok(!p.act("resync"));
    assert.deepEqual(copies, []);
    assert.ok(p.press("copy"));
    await settle();
    assert.deepEqual(copies, ["Sí"]);
    assert.deepEqual(p.sent(), []);
  });
}

test("after answering a focused thread the summary cannot restart it to answer other threads", async () => {
  const copies = [], w = await start(common, {clipboard:async t=>copies.push(t)}), {p} = w;
  w.write = false; await p.poll();
  p.press("mapOpen", newest.id);
  p.press("round", newest.id);
  p.wait(600);
  assert.ok(p.press("pick", "yes"));
  assert.ok(p.press("deliver"));
  await settle();
  assert.deepEqual(copies, ["Sí"]);
  assert.ok(p.find(".over"));
  assert.ok(!p.act("round"));
  assert.deepEqual(p.sent(), []);
});

test("the inbox uses the same exact, unambiguous directory rule as the standalone map", async () => {
  const place = {...newest, cwd:"D:\\Alpha\\Studio"};
  const cli = (name, cwd, project = "Studio") => ({
    ...third, harness:"codex", id:"codex:"+name, nativeId:name, title:name, place:undefined, project, cwd, reply:"none",
  });
  const same = cli("same","d:/alpha/studio/","studio-cli"), other = cli("other","D:/Beta/Studio"), another = cli("another","/site/Studio");
  const w = await start([place, same, other, another]), {p} = w;
  const nav = () => w.state().sessions.map(s => s.nav);
  const [a,b,c,d] = nav();
  assert.equal(b?.key, a.key);
  assert.equal(b.project, "Studio");
  assert.equal(new Set([a.key,c.key,d.key]).size, 3);
  assert.doesNotMatch(JSON.stringify(nav()), /alpha|beta|site/i);
  assert.equal(p.doc.body.querySelectorAll("button[data-act=mapProject]").length, 3);
  p.press("mapProject", a.key);
  p.press("layout","questions");
  assert.deepEqual(ids(p), [place.id,same.id]);
  w.rows.push({...older, cwd:place.cwd});
  await p.poll();
  assert.deepEqual(ids(p), [place.id]);
  const [aa,bb,,,ee] = nav();
  assert.notEqual(bb.key,aa.key);
  assert.notEqual(bb.key,ee.key);
  assert.deepEqual(p.sent(), []);
});

test("same title and question in two folders keep a visible and accessible destination after filtering", async () => {
  const other = { ...third, title: newest.title, lastText: newest.lastText, model: newest.model };
  const {p} = await start([newest, other, older]);
  p.press("layout", "list");
  const row = s => p.doc.body.querySelectorAll(".card").find(c => c.dataset.id === s.id);
  const check = (s, folder) => {
    const card = row(s), title = card.querySelector("h3").querySelector("button");
    assert.ok(card.querySelector(".meta").textContent.includes(folder));
    assert.equal(title.textContent, "Workshop");
    assert.equal(title.getAttribute("aria-label"), "Workshop · Studio / " + folder);
  };
  check(newest, "Shows");
  check(other, "Books");
  const queue = s => p.doc.body.querySelectorAll(".destination").find(x => x.dataset.id === s.id);
  assert.match(queue(newest).querySelector(".where").textContent, /^T3 Code, Studio \/ Shows/);
  assert.match(queue(other).querySelector(".where").textContent, /^T3 Code, Studio \/ Books/);
  assert.match(queue(other).getAttribute("title"), /Studio \/ Books \/ Workshop/);
  assert.doesNotMatch(row(older).querySelector(".meta").textContent, /Shows/);
  p.type("#q", "Studio Books");
  assert.ok(!row(newest));
  check(other, "Books");
  p.press("toggle", other.id);
  assert.ok(row(other).matches(".open"));
  check(other, "Books");
  assert.deepEqual(p.sent(), []);
});

test("the list distinguishes a missing folder from an unnamed one without revealing group identifiers", async () => {
  const grouped = { ...newest, place: { ...newest.place, groupName: null, groupId: "hidden-group-key" } };
  const loose = { ...third, title: newest.title, place: { ...third.place, groupName: null, groupId: null } };
  const {p} = await start([grouped, loose]);
  p.press("layout", "list");
  const label = s => p.doc.body.querySelectorAll(".head").find(c => c.dataset.id === s.id)
    .querySelector("h3").querySelector("button").getAttribute("aria-label");
  assert.equal(label(grouped), "Workshop · Studio / No se sabe");
  assert.equal(label(loose), "Workshop · Studio / Sin carpeta");
  assert.doesNotMatch(p.doc.body.textContent, /hidden-group-key/);
  assert.deepEqual(p.sent(), []);
});

test("sharing only a title across projects does not repeat the folder in every row", async () => {
  const {p} = await start([newest, { ...older, title: newest.title }, third]);
  p.press("layout", "list");
  for (const card of p.doc.body.querySelectorAll(".card")) {
    assert.doesNotMatch(card.querySelector(".meta").textContent, /Shows|Books/);
    const button = card.querySelector("h3").querySelector("button");
    assert.equal(button.getAttribute("aria-label"), null);
  }
  assert.deepEqual(p.sent(), []);
});

test("identically titled destinations show their folders in the round and guided confirmation", async () => {
  const approved = [], {p} = await start([newest, {...third,title:newest.title}], { confirm: question => { approved.push(question); return false; } });
  p.press("layout","questions"); p.press("round");
  assert.match(p.find(".who-sub").textContent, /Studio \/ Shows/);
  assert.match(p.find(".track").textContent, /Studio \/ Books/);
  p.press("leave"); p.press("layout", "agents"); p.press("mapBrief");
  p.press("mapPrepare", newest.id);
  p.key("Enter");
  await settle();
  assert.match(approved[0], /Studio \/ Shows \/ Workshop/);
  assert.deepEqual(p.sent(), []);
});

test("unnamed T3 groups keep distinct identities, separate from threads without a folder", async () => {
  const group = (s, id) => ({...s, place: {...s.place, groupName: null, groupId:id}});
  const w = await start([group(newest,"secret-a"), group(third,"secret-b"), group(root,null)]), {p} = w;
  const [a,b,c] = w.state().sessions.map(s => s.nav);
  assert.equal(new Set([a.folderKey,b.folderKey,c.folderKey]).size, 3);
  assert.doesNotMatch(JSON.stringify([a,b,c]), /secret-/);
  assert.equal(p.doc.body.querySelectorAll("button[data-act=mapFolder]").length, 3);
  p.press("mapFolder",b.folderKey);
  assert.deepEqual(ids(p), [third.id]);
  assert.deepEqual(p.sent(), []);
});

test("the preselected branch can filter on mobile, and a wider search keeps the query without changing the scope on its own", async () => {
  const {p} = await start();
  assert.ok(p.press("mapSlice"));
  p.press("layout","questions");
  assert.deepEqual(ids(p), [newest.id]);
  p.press("layout","map");
  p.type("#q","Press cover");
  assert.deepEqual(ids(p), []);
  assert.doesNotMatch(p.text(), /Book cover/);
  assert.ok(p.press("mapSearchAll"));
  assert.equal(p.find("#q").value,"Press cover");
  assert.deepEqual(ids(p), [older.id]);
  assert.deepEqual(p.sent(), []);
});

test("a helper search shows why its parent matched, and a task always names its actual recipient", async () => {
  const {p} = await start();
  p.type("#q","Studio contrast");
  assert.deepEqual(ids(p), [root.id]);
  assert.match(p.find(".map-thread").textContent, /Check contrast/);
  assert.doesNotMatch(p.find(".map-thread").textContent, /Resize photos/);
  p.press("clear");
  p.press("layout","agents"); p.press("mapBrief");
  const to = p.act("mapPrepare", newest.id);
  assert.match(to.querySelector("b").textContent, /Workshop/);
  assert.match(to.textContent, /Studio .*Shows/);
  assert.deepEqual(p.sent(), []);
});

test("large lists of projects and folders keep the selected branch visible without loading every row", async () => {
  const many = Array.from({length: 24}, (_,i) => [
    thread("p" + i, "A-" + i, "Shows", "West " + i, "Finished.", 200 + i),
    thread("f" + i, "Studio", "A-" + i, "East " + i, "Finished.", 200 + i),
  ]);
  const {p} = await start([newest,...many.flat()]);
  const count = key => p.doc.body.querySelectorAll("button[data-act="+ key +"]").length;
  assert.equal(count("mapProject"), 8);
  assert.equal(count("mapFolder"), 8);
  assert.match(p.find("button[data-act=mapProject][aria-pressed=true]").textContent,/Studio/);
  assert.match(p.find("button[data-act=mapFolder][aria-pressed=true]").textContent,/Shows/);
  assert.ok(p.press("mapExpand","mapProject"));
  assert.equal(count("mapProject"),25);
  assert.equal(count("mapFolder"),8);
  assert.ok(p.press("mapExpand","mapFolder"));
  assert.equal(count("mapFolder"),25);
  assert.deepEqual(ids(p), [newest.id]);
  assert.deepEqual(p.sent(), []);
});

test("in a crowded workspace, recent questions and running projects stay ahead of the finished archive", async () => {
  const past = Array.from({length: 12}, (_,i) => thread("p" + i, "Archive " + i, "Done", "Job " + i, "Ready.", 1200 + i));
  const {p} = await start([...past, newest, older, {...root, place: {...root.place, projectName:"Workshop", projectId:"work"}}]);
  const visible = p.doc.body.querySelectorAll("button[data-act=mapProject]").map(e => e.textContent);
  assert.equal(visible.length,8);
  assert.match(visible[0], /^Press/);
  assert.match(visible[1], /^Studio/);
  assert.match(visible[2], /^Workshop/);
  assert.match(visible[3], /^Archive/);
  assert.deepEqual(p.sent(), []);
});
