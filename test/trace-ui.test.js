// Real scripts and rendered controls. A POST or automatic clipboard write is a test failure.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, settle, storage } from "./helpers/page.js";
import { buildState } from "../src/state.js";
import { demoWorkspace } from "../src/demo.js";
import { change, report } from "../src/core/trace.js";

const now = Date.parse("2026-12-30T12:00:00Z");
function rows(id = "t3:checkout") {
  return demoWorkspace(now).filter(s=>s.id===id || s.parentId===id);
}
async function start(sessions = rows(), options = {}) {
  const local = storage(), session = storage(), copies = [];
  local.setItem("waitdeck.lang", JSON.stringify("es"));
  const w = {sessions, run:"private-run", copies, local, session};
  w.state = () => buildState({sessions:w.sessions, now, run:w.run, adapters:[], version:"fixture", repliesEnabled:true});
  w.page = openPage({local,session,clipboard:text=>copies.push(text),server:path=>{
    assert.equal(path,"api/state");
    return {json:w.state()};
  },...options});
  await settle();
  return w;
}
const open = p => { assert.ok(p.press("mapTrace")); return p.find(".trace-detail"); };
const buttons = p => p.doc.body.querySelectorAll(".trace-detail .guide-actions button");
const area = p => p.find(".trace-detail textarea");
const edit = (p,value) => { area(p).value = value; area(p).listeners.input(); };

test("the map connects the task, actual turns and superseded report with no send path", async () => {
  const w = await start(), p = w.page, t = w.state().sessions[0].trace;
  const toggle = p.act("mapTrace");
  assert.match(toggle.textContent,/Revisión anterior/);
  assert.equal(toggle.getAttribute("aria-expanded"),"false");
  assert.equal(area(p),null);
  const detail = open(p);
  assert.match(detail.textContent,/Add Apple Pay/);
  assert.match(detail.textContent,/Review of the Apple Pay change/);
  assert.match(detail.textContent,/Independencia no verificada/);
  assert.ok(detail.textContent.includes(t.version.slice(0,8)));
  assert.ok(detail.textContent.includes(t.reviews[0].version.slice(0,8)));
  assert.ok(p.press("traceBrief"));
  assert.equal(buttons(p).length,1);
  assert.match(area(p).value,/^Revisa en solo lectura/);
  assert.equal(area(p).value.split("\n").at(-1),"WD1-"+t.task+"."+t.version);
  assert.match(detail.textContent,/Turno 1/);
  assert.match(detail.textContent,/Turno 2/);
  assert.doesNotMatch(detail.textContent,/Turno [A-Za-z0-9_-]{6}/);
  assert.doesNotMatch(area(p).value,/Apple Pay|Orchard|merchant/);
  assert.deepEqual(w.copies,[]);
  edit(p,"Mi criterio.\n"+area(p).value);
  await p.poll();
  assert.ok(area(p).value.startsWith("Mi criterio."));
  buttons(p)[0].click();
  assert.deepEqual(w.copies,[area(p).value]);
  assert.deepEqual(p.sent(),[]);
  assert.equal(p.find(".trace-detail form"),null);
});

test("a copied brief produces a declared result only on the linked version and expires on a later edit", async () => {
  const [main, original] = rows();
  const w = await start([main]), p = w.page;
  open(p); p.press("traceBrief");
  const content = area(p).value, tag = content.split("\n").at(-1);
  edit(p, content.replace(tag, ""));
  assert.equal(buttons(p)[0].disabled, true);
  edit(p, content + "\n" + tag);
  assert.equal(buttons(p)[0].disabled, true);
  edit(p, content + "\nComprueba que se puede cancelar.");
  buttons(p)[0].click();
  assert.equal(w.copies.length, 1);
  const result = report("test-run", "gpt-6.2-sol", w.copies[0], tag + " OK\nSynthetic test passed.",
    new Date(now-30000).toISOString(), new Date(now-10000).toISOString(), 3);
  assert.ok(result);
  w.sessions.push({...original, reports:[result]});
  await p.poll();
  assert.match(p.act("mapTrace").textContent, /Sin objeciones declaradas/);
  assert.match(p.find(".trace-detail").textContent, /Turno 3/);
  assert.match(p.find(".trace-detail").textContent, /Independencia no verificada/);
  assert.ok(!area(p) || buttons(p).every(b => b.disabled));
  main.editLog.push(change("later", "gpt-6.2-sol", "file.ts", "+later", new Date(now).toISOString(), 4));
  await p.poll();
  assert.match(p.act("mapTrace").textContent, /Revisión anterior/);
  assert.match(p.find(".trace-detail").textContent, /Sin objeciones declaradas/);
  assert.equal(w.copies.length, 1);
  assert.deepEqual(p.sent(), []);
});

test("an unlinked implementation or overlapping writers only offer a read-only consultation", async () => {
  const [main] = rows();
  main.edits[0].at=new Date(now-30000).toISOString();
  for (const list of [[{...main, harness:"claude", id:"claude:other"}], [
    {...main, state:"working"}, {...main, state:"working", id:"t3:other", nativeId:"other"}]]) {
    const w=await start(list), p=w.page;
    if (!p.act("mapTrace")) p.press("layout","map");
    open(p);
    assert.match(p.act("traceBrief").textContent,/Consultar a un especialista/);
    p.press("traceBrief");
    assert.doesNotMatch(area(p).value,/WD1-/);
    assert.match(area(p).value,/una sola para escribir/);
    assert.deepEqual(p.sent(),[]);
  }
});

test("a helper-only change, lost permission, or restart invalidates an open draft and never auto-copies", async () => {
  for (const kind of ["edit","permission","restart","other"]) {
    const w=await start(), p=w.page, old=w.state().sessions[0].rev;
    open(p); p.press("traceBrief");
    edit(p,"private edit "+kind);
    const [,helper]=w.sessions;
    if (kind==="edit") helper.editLog=[change("new","gpt-6.2-sol","private","+c",helper.since)];
    if (kind==="permission") helper.state="waiting_permission";
    if (kind==="restart") w.run="another-run";
    if (kind==="other") w.sessions.push({...helper,id:"t3:other", reports:[],state:"waiting_input"});
    assert.equal(w.state().sessions[0].rev,old);
    await p.poll();
    assert.ok(!area(p) || buttons(p).every(b=>b.disabled));
    buttons(p)[0]?.click();
    assert.deepEqual(w.copies,[]);
    assert.deepEqual(p.sent(),[]);
  }
});

test("a single editor switching models stays one thread in the summary, with both models in the evidence", async () => {
  const [main] = rows();
  main.editLog.push(change("later", "gpt-6.2-sol", "file.ts", "+later", new Date(now).toISOString(), 3));
  const w = await start([main]), p = w.page;
  assert.match(p.act("mapTrace").textContent,/Hilo principal/);
  assert.doesNotMatch(p.act("mapTrace").textContent,/Implementación · 2/);
  open(p);
  const detail = p.find(".trace-edits").textContent;
  assert.match(detail,/Opus 5\.6/);
  assert.match(detail,/Sol 6\.2/);
  assert.deepEqual(p.sent(),[]);
});

test("lead choices are explicitly proposed per step, in memory only, without altering recorded authors", async () => {
  const w = await start(rows("t3:sessions")), p = w.page;
  open(p);
  assert.ok(p.press("tracePlan"));
  const selector="[data-act=traceLead]";
  assert.equal(p.find(selector).value,"");
  p.type(selector,"t3:load");
  await p.poll();
  assert.equal(p.find(selector).value,"t3:load");
  assert.equal(p.doc.body.querySelectorAll(selector)[1].value,"");
  p.press("tracePlan");
  assert.match(p.find(".trace-lead").textContent,/Responsable propuesto/);
  assert.match(p.find(".trace-lead").textContent,/Write to both stores/);
  assert.match(p.find(".trace-lead").textContent,/Load test/);
  assert.equal(p.doc.body.querySelectorAll(".trace-lead").length,1);
  p.press("tracePlan");
  assert.match(p.find(".trace-edits").textContent,/Backfill script/);
  assert.doesNotMatch(p.find(".trace-edits").textContent,/Load test/);
  const q=(await start(rows("t3:sessions"),{local:w.local,session:w.session})).page;
  open(q); q.press("tracePlan");
  assert.equal(q.find(selector).value,"");
  const removed=w.sessions.pop();
  await p.poll();
  assert.equal(p.find(selector).value,"");
  w.sessions.push(removed);
  await p.poll();
  assert.equal(p.find(selector).value,"");
  assert.deepEqual(p.sent(),[]);
});

test("a coordinator can keep a private acceptance criterion without exposing it in a review or a reply", async () => {
  const w=await start(), p=w.page, selector="[data-act=traceCriterion]";
  const note="Private criterion · reject a cancelled order";
  open(p); p.press("tracePlan");
  assert.ok(p.find(selector));
  p.type(selector,note);
  await p.poll();
  p.press("tracePlan");
  assert.match(p.find(".trace-detail").textContent, /Private criterion/);
  p.press("traceBrief");
  assert.doesNotMatch(area(p).value, /Private criterion/);
  buttons(p)[0].click();
  assert.equal(w.copies.length,1);
  assert.doesNotMatch(w.copies[0], /Private criterion/);
  p.press("mapTrace"); open(p); p.press("tracePlan");
  assert.equal(p.find(selector).value,note);
  const reopened=(await start(rows(),{local:w.local,session:w.session})).page;
  open(reopened); reopened.press("tracePlan");
  assert.equal(reopened.find(selector).value,"");
  w.run="another-run"; await p.poll();
  assert.equal(p.find(selector).value,"");
  assert.deepEqual(p.sent(),[]);
});

test("a held turn never offers a review and the controls keep the map keyboard path", async () => {
  const list=rows();
  list[0].queued=true;
  const w=await start(list),p=w.page;
  open(p);
  assert.ok(!p.act("traceBrief") || !p.press("traceBrief"));
  p.key("Escape");
  assert.equal(p.act("mapTrace").getAttribute("aria-expanded"),"false");
  assert.equal(p.doc.activeElement,p.act("mapTrace"));
  assert.deepEqual(p.sent(),[]);
});

test("two same-name projects cannot share review text or turn a review into a reply", async () => {
  const [a]=rows(), b={...a,id:"t3:second",nativeId:"second",place:{...a.place,projectId:"unrelated"}};
  const w=await start([a,b]),p=w.page;
  open(p); p.press("traceBrief");
  const marker=area(p).value.split("\n").at(-1);
  edit(p,"Do not copy across projects.");
  p.press("mapProject",w.state().sessions[1].nav.key);
  open(p); p.press("traceBrief");
  assert.notEqual(area(p).value.split("\n").at(-1),marker);
  assert.doesNotMatch(area(p).value,/Do not copy/);
  p.press("mapOpen",b.id);
  assert.ok(!p.find("[data-act=draft]")?.value);
  assert.deepEqual(p.sent(),[]);
});
