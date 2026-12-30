// Reload the real page scripts against invented snapshots. No CLI, provider or real workspace.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, settle, storage } from "./helpers/page.js";
import { demoSessions, demoWorkspace } from "../src/demo.js";
import { buildState } from "../src/state.js";

const now = Date.now();
function item(id, projectId, groupId, projectName = "Café Polar", groupName = "Design") {
  return { ...demoSessions(now)[0], id: "t3:" + id, nativeId: id, title: "Same title",
    place: { environmentId: "test", projectName, projectId, groupName, groupId },
    lastText:"Should I print the poster?", tasks:[], edits:[], branch:null, turns:[] };
}
const a = item("one", "p1", "f1"), b = item("two", "p1", "f2"), c = item("three", "p2", "f1");
const state = (sessions = [a,b,c]) => buildState({ sessions, now, run:"example12345",
  version:"0", demo:false, repliesEnabled:false, adapters:[] });
const [A,B,C] = state().sessions.map(s => s.nav);
const ids = p => p.doc.body.querySelectorAll(".map-thread").map(e => e.dataset.id).sort();
const key = "waitdeck.navigation";
async function page(session, data, local = storage()) {
  const p = openPage({session, local, hash:session.getItem("waitdeck.token") ? "" : "#t=invented-token",
    server: () => ({ json:data })});
  await settle();
  assert.ok(p.calls.every(([path]) => path === "api/state"));
  return p;
}
function questions(p, project, folder) {
  assert.ok(p.press("mapProject",project.key));
  if (folder) assert.ok(p.press("mapFolder",folder.folderKey));
  assert.ok(p.press("layout","questions"));
}
function paused(p) {
  assert.ok(p.find(".navigation-reset"));
  assert.ok(!p.find(".board") && !p.find(".card") && !p.find(".map-latest") && !p.act("round"));
  p.key("a");
  assert.ok(!p.find(".round"));
  assert.deepEqual(p.sent(), []);
}

test("reload keeps only the chosen scope and view per tab, even for identical project, folder and thread names", async () => {
  const data = state(), one = storage(), two = storage(), local = storage();
  const p = await page(one,data,local), q = await page(two,data,local);
  questions(p,A,B);
  questions(q,C);
  assert.deepEqual(ids(p),[b.id]);
  assert.deepEqual(ids(q),[c.id]);
  p.press("mapOpen",b.id);
  const reopened = await page(one,state([c,b,a]),local), other = await page(two,data,local);
  assert.deepEqual(ids(reopened),[b.id]);
  assert.deepEqual(ids(other),[c.id]);
  assert.equal(reopened.act("layout","questions").getAttribute("aria-pressed"),"true");
  assert.ok(!reopened.find(".card") && !reopened.act("inboxAnswer"));
  assert.equal(local.getItem(key),null);
  const saved = one.getItem(key);
  assert.ok(saved.includes(B.folderKey) && !saved.includes(A.folderKey) && !saved.includes(C.key));
  assert.doesNotMatch(saved,/Café|Design|Same title|print|invented-token|p1|t3:|\.sqlite/);
  reopened.press("clear");
  assert.deepEqual(ids(await page(one,data,local)),[a.id,c.id,b.id].sort());
  assert.deepEqual(ids(await page(two,data,local)),[c.id]);
});

test("inactive demo starts with the lesson, but an explicit visit to the explorer survives reload", async () => {
  const demo = {...state(),demo:true,firstSteps:true}, session = storage();
  for (const staticPreview of [true,false]) {
    const open = async () => staticPreview ? openPage({demo:{...demo,run:null},session}) : page(session,demo);
    const p = await open();
    assert.ok(p.press("lesson","all"));
    questions(p,A);
    const q = await open();
    assert.deepEqual(ids(q),[a.id,b.id]);
    assert.ok(q.press("layout","agents"));
    assert.equal((await open()).act("layout","agents")?.getAttribute("aria-pressed"),"true");
    assert.ok(q.press("lesson","start"));
    assert.ok((await open()).find(".lesson"));
    assert.deepEqual(q.sent(),[]);
  }
});

test("missing and conflicting IDs, restarts and changed permissions need a fresh decision before widening", async () => {
  for (const data of [state([a,c]),state([c]), state([a,b,c,item("alias","p1","f2","Unrelated")]),
    state([a,b,c,item("alias","p1","f2","Café Polar","Other")]),
    {...state(),run:"changed12345"},{...state(),repliesEnabled:true},{...state(),demo:true,firstSteps:true}]) {
    const tab = storage();
    questions(await page(tab,state()),A,B);
    const p = await page(tab,data);
    paused(p);
    assert.ok(!p.text().includes("Same title"));
    assert.ok(!tab.getItem(key).includes(B.folderKey));
    await p.poll();
    paused(p);
    const q = await page(tab,state());
    paused(q);
    assert.ok(q.press("navReset"));
    assert.ok(q.find(".board"));
    assert.deepEqual(q.sent(),[]);
  }
});

test("search text never enters the navigation record, removing its restriction requires consent", async () => {
  const tab = storage(), data = state(), p = await page(tab,data);
  questions(p,A,B);
  p.type("#q","private notes");
  assert.ok(!tab.getItem(key).includes("private notes"));
  const q = await page(tab,data);
  paused(q);
  assert.ok(q.press("navReset"));
  assert.deepEqual(ids(q),[b.id]);
  assert.equal(q.find("#q").value,"");
  assert.deepEqual(ids(await page(tab,data)),[b.id]);
});

test("a draft stays with its thread and reload never opens a recipient, helper picker or round", async () => {
  const tab = storage(), data = {...state(),repliesEnabled:true};
  const p = await page(tab,data);
  questions(p,A,B);
  assert.ok(p.press("mapOpen",b.id));
  assert.ok(p.type(".reply textarea","Only this draft"));
  assert.ok(!tab.getItem(key).includes("Only this draft"));
  const q = await page(tab,data);
  assert.deepEqual(ids(q),[b.id]);
  assert.ok(!q.find(".card"));
  assert.ok(q.press("mapOpen",b.id));
  assert.equal(q.find(".reply textarea").value,"Only this draft");
  assert.ok(q.press("mapBack"));
  assert.ok(q.press("round"));
  const r = await page(tab,data);
  assert.ok(!r.find(".round"));
  assert.deepEqual(ids(r),[b.id]);
  r.press("layout","agents");
  r.press("mapBrief");
  const s = await page(tab,data);
  assert.equal(s.act("layout","agents").getAttribute("aria-pressed"),"true");
  assert.ok(!s.act("mapPrepare"));
  assert.deepEqual(s.sent(),[]);
});

test("malformed navigation cannot trigger actions or choose a destination", async () => {
  for (const input of ["not-json", "null", '{"layout":"questions","send":true}', '["a","map",null,""]']) {
    const tab = storage();
    tab.setItem(key,input);
    paused(await page(tab,state()));
  }
});

test("coming back from the practice map keeps the demo location without replaying a round", () => {
  const demo = {...state(),run:null, demo:true, firstSteps:true}, session = storage();
  const p = openPage({demo,session});
  p.press("lesson","all");
  questions(p,A,B);
  const back = openPage({demo, session, hash:"#inbox"});
  assert.deepEqual(ids(back),[b.id]);
  assert.deepEqual(back.calls,[]);
  const round = openPage({demo, session, hash:"#question=t3%3Athree"});
  assert.ok(round.find(".round"));
  const after = openPage({demo,session,hash:""});
  assert.deepEqual(ids(after),[b.id]);
  assert.ok(!after.find(".round"));
});

test("polling cannot silently rebind a saved location to a different server or access mode", async () => {
  const tab = storage(), data = state();
  const p = await page(tab,data);
  questions(p,A,B);
  data.repliesEnabled = true;
  await p.poll();
  paused(await page(tab,data));
});

test("a loose thread is a real folder selection and does not expand on reload", async () => {
  const loose = item("loose","p1",null,"Café Polar",""), data = state([a,b,loose]);
  const tab = storage(), p = await page(tab,data);
  questions(p,A,{folderKey:""});
  assert.deepEqual(ids(await page(tab,data)),[loose.id]);
  paused(await page(tab,state()));
});

test("changing a search scope during the notice cannot reveal a different folder", async () => {
  const tab = storage(), data = state();
  const p = await page(tab,data);
  questions(p,A,B);
  p.type("#q","Poster");
  const q = await page(tab,data);
  paused(q);
  data.sessions = state([a,c]).sessions;
  await q.poll();
  paused(q);
  assert.ok(!tab.getItem(key).includes(B.folderKey));
});

test("the classic inbox keeps the project ID and status filter when another project shares a title", async () => {
  const east = item("east","p3","f3","Elsewhere");
  const tab = storage(), data = state([a,b,east]);
  const p = await page(tab,data);
  p.press("layout","list");
  p.type("[data-act=project]",A.key);
  p.press("filter","waiting");
  const q = await page(tab,state([a,b,c,east]));
  assert.equal(q.act("layout","list").getAttribute("aria-pressed"),"true");
  assert.equal(q.act("filter","waiting").getAttribute("aria-pressed"),"true");
  assert.deepEqual(q.doc.body.querySelectorAll(".card").map(e=>e.dataset.id).sort(),[a.id,b.id]);
  q.press("clear");
  q.type("[data-act=project]","Café Polar");
  paused(await page(tab,data));
});

test("no record contains a local fallback label and a full quota cannot reopen a previous project", async () => {
  const tab = storage(), data = state();
  const p = await page(tab,data);
  questions(p,A);
  const set = tab.setItem;
  tab.setItem = (k,s) => { if (k === key && s.length > 1) throw Error("full"); set(k,s); };
  p.press("layout","map");
  questions(p,C);
  paused(await page(tab,data));
  const unknown = {...a,place:null,project:"Private local project"};
  const local = storage(), localData = state([unknown,c]);
  const q = await page(local,localData);
  assert.ok(q.press("mapProject","local:Private local project"));
  assert.ok(!local.getItem(key).includes("Private"));
  paused(await page(local,localData));
});

test("choosing a project shows all five threads including loose ones, then one folder and back", async () => {
  const demo = buildState({sessions:demoWorkspace(now), version:"0", demo:true, repliesEnabled:false, adapters:[], now});
  const project = demo.sessions.find(s => s.id === "t3:checkout").nav;
  const session = storage(), p = openPage({demo,session});
  const all = demo.sessions.filter(s => s.nav?.key === project.key).map(s => s.id).sort();
  assert.equal(all.length,5);
  assert.ok(p.press("mapProject",project.key));
  assert.deepEqual(ids(p),all);
  assert.match(p.find(".scope").textContent,/orchard-shop.*5 threads/);
  assert.match(p.find(".map-leaves").textContent,/Payments/);
  assert.match(p.find(".map-leaves").textContent,/No folder/);
  assert.equal(p.act("mapWhole").getAttribute("aria-pressed"),"true");
  assert.equal(p.find("select[data-act=mapFolder]").value,"*");
  assert.ok(p.press("mapFolder",project.folderKey));
  assert.deepEqual(ids(p),["t3:checkout"]);
  const q = openPage({demo,session});
  assert.deepEqual(ids(q),["t3:checkout"]);
  assert.match(q.find(".scope").textContent,/orchard-shop \/ Payments/);
  assert.ok(q.press("mapWhole"));
  assert.deepEqual(ids(q),all);
  assert.ok(q.press("mapFinished"));
  assert.ok(ids(q).length<5);
  assert.ok(q.press("mapFinished"));
  assert.deepEqual(ids(q),all);
  q.type("select[data-act=mapFolder]","");
  assert.equal(ids(q).length,4);
  q.type("select[data-act=mapFolder]","*");
  assert.deepEqual(ids(q),all);
  assert.deepEqual(ids(openPage({demo,session})),all);
  assert.deepEqual(q.calls,[]);
});

test("whole project never means all projects and each folder keeps its disambiguated label", async () => {
  const tab = storage(), data = state();
  const p = await page(tab,data);
  assert.ok(p.press("mapProject",A.key));
  assert.deepEqual(ids(p),[a.id,b.id]);
  assert.match(p.find(".map-leaves").textContent,/Design · 2/);
  assert.ok(p.press("mapFolder",A.folderKey));
  assert.ok(p.press("mapWhole"));
  assert.deepEqual(ids(p),[a.id,b.id]);
  const q = await page(tab,data);
  assert.deepEqual(ids(q),[a.id,b.id]);
  q.press("layout","questions");
  assert.deepEqual(ids(q),[a.id,b.id]);
  assert.deepEqual(q.sent(),[]);
});

test("the classic selector keeps the exact project, including after a same-name project arrives", async () => {
  const tab = storage(), data = state([a,b,item("east","p3","f3","Elsewhere")]);
  const p = await page(tab,data);
  questions(p,A,B);
  p.press("layout","list");
  assert.equal(p.find("select[data-act=project]").value,A.key);
  data.sessions = state().sessions;
  await p.poll();
  const select = p.find("select[data-act=project]");
  assert.equal(select.value,A.key);
  const values = select.querySelectorAll("option").map(o=>o.value);
  assert.deepEqual(new Set(values),new Set(["",A.key,C.key]));
  p.type("[data-act=project]",C.key);
  p.press("layout","questions");
  assert.deepEqual(ids(p),[c.id]);
  assert.deepEqual(ids(await page(tab,data)),[c.id]);
});

test("an ambiguous key arriving during refresh cannot add a thread to a restored scope", async () => {
  const data = state(), tab = storage();
  questions(await page(tab,data),A,B);
  const p = await page(tab,data);
  data.sessions = state([a,b,c,item("alias","p1","f2","Unrelated")]).sessions;
  await p.poll();
  paused(p);
  assert.equal(tab.getItem(key),"!");
  assert.ok(p.press("navReset"));
  assert.equal(p.find(".scope"),null);
});

test("a navigation record grants no access and never restores a token, terminal or reply permission", async () => {
  const tab = storage(), data = {...state([a,{...b,reply:"now"},c]),repliesEnabled:true,
    terminalEnabled:true,terminalKey:"secret-terminal",terminalId:"unrelated"};
  const p = await page(tab,data);
  questions(p,A,B);
  p.press("mapOpen",b.id);
  assert.ok(p.find("form.reply button.send"));
  const value = tab.getItem(key);
  assert.ok(value);
  assert.doesNotMatch(value,/secret|terminal|token|unrelated|t3:|attempt|permission|reply/i);
  const isolated = storage();
  isolated.setItem(key,value);
  const denied = openPage({session:isolated,hash:"",server:()=>assert.fail("no key")});
  await settle();
  assert.deepEqual(denied.calls,[]);
  assert.equal(isolated.getItem("waitdeck.token"),null);
  assert.ok(!denied.find(".board"));
  const readOnly = {...data,repliesEnabled:false,terminalEnabled:false};
  const q = await page(tab,readOnly);
  paused(q);
  assert.ok(q.press("navReset"));
  assert.ok(q.press("layout","questions"));
  assert.ok(q.press("mapOpen",b.id));
  assert.ok(!q.find("form.reply button.send"));
  assert.ok(!q.act("inboxAnswer") && !q.act("terminal"));
  assert.deepEqual(q.sent(),[]);
});
