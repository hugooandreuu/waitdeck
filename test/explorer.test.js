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

async function start(rows = common, options = {}) {
  const w = { rows, run: "one", write: true };
  w.state = () => buildState({ sessions: w.rows, adapters: [{ id: "t3", name: "T3 Code", found: true }],
    version: "0", run: w.run, demo: false, repliesEnabled: w.write, now: time });
  const local = storage();
  local.setItem("waitdeck.lang", JSON.stringify("es"));
  w.p = openPage({ local, server: (path) => path === "api/state" ? { json: w.state() } : { json: { result: "delivered" } }, ...options });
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
  assert.equal(p.find(".card"), null);
  assert.equal(p.act("inboxAnswer"), undefined);
  assert.ok(p.press("mapFinished"));
  assert.equal(ids(p).length, 37);
  assert.ok(p.press("mapOpen", newest.id));
  assert.deepEqual(ids(p, ".card"), [newest.id]);
  assert.ok(p.act("inboxAnswer", "yes"));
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
  assert.equal(p.act("inboxAnswer"), undefined);
  assert.equal(p.find(".card"), null);
  assert.ok(p.press("mapBack"));
  w.write = false; w.rows = [...common, { ...nested, id: "t3:other", parentId: third.id }];
  await p.poll();
  assert.deepEqual(ids(p), [newest.id, older.id]);
  assert.ok(p.press("mapOpen", newest.id));
  assert.equal(p.act("inboxAnswer"), undefined);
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
  assert.equal(p.act("mapOpen", nested.id), undefined);
  assert.ok(p.press("mapOpen", root.id));
  assert.equal(p.find(".card").dataset.id, root.id);
  assert.equal(p.act("inboxAnswer"), undefined);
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
  assert.equal(p.find(".map-notice"), null);
  assert.ok(p.press("layout", "agents"));
  assert.equal(p.find(".agent-family"), null);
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
  assert.equal(p.act("mapPrepare", root.id), undefined);
  assert.ok(p.press("mapRole", "compare"));
  assert.ok(p.press("mapPrepare", newest.id));
  assert.match(p.find(".reply textarea").value, /compare dos formas/);
  p.type(".reply textarea", "Solo comparar el titular");
  p.press("mapBack");
  p.press("mapBrief");
  assert.equal(p.act("mapPrepare", newest.id), undefined);
  p.press("layout", "map");
  p.press("mapOpen", newest.id);
  assert.equal(p.find(".reply textarea").value, "Solo comparar el titular");
  assert.deepEqual(p.sent(), []);
});

test("when a whole folder disappears the old selection does not silently become another recipient", async () => {
  const w = await start(), {p} = w;
  p.press("mapFolder", w.state().sessions.find(s => s.id === third.id).nav.folderKey);
  w.rows = common.filter(s => s.id !== third.id);
  await p.poll();
  assert.deepEqual(ids(p), []);
  assert.equal(p.find(".map-latest"), null);
  assert.ok(p.press("clear"));
  assert.match(p.find(".map-latest").textContent, /Workshop/);
  assert.deepEqual(p.sent(), []);
});
