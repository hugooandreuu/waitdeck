// Real page scripts and the same projection as the server. No clipboard or real host.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, settle, storage } from "./helpers/page.js";
import { buildState } from "../src/state.js";
import { demoWorkspace } from "../src/demo.js";

const now = Date.parse("2026-12-30T12:00:00Z"), parent="t3:checkout", other="t3:talk";
const task = "Inspect the shipping note and list discrepancies.";
const tag = "Waitdeck-09af09af09af09af";
const editor = "[data-act=workerText]";
async function open({enabled=true,demo=false,answer,options={},chat}={}) {
  const view = buildState({now,sessions:demoWorkspace(now).filter(s=>[parent,other].includes(s.id)||s.parentId===parent),
    adapters:[],run:"sessionABCDE",demo,repliesEnabled:!demo});
  view.subagentsEnabled=enabled&&!demo;
  if(chat) view.sessions.find(s=>s.id===parent).chatKey="example-chat";
  if (view.subagentsEnabled) for (const s of view.sessions) s.launch = {key:"fingerprint"+s.id,root:s.cwd,model:s.model};
  const calls = [], copies=[], local=storage(), session=storage();
  local.setItem("waitdeck.lang",JSON.stringify("es"));
  const page = openPage({local,session,confirm:()=>true,clipboard:text=>copies.push(text),server:async (path,body)=>{
    if (path==="api/state") return {json:view};
    if (path==="api/chat" && chat) return chat();
    calls.push({path,body});
    if (path==="api/subagent/prepare") {
      const s = view.sessions.find(s=>s.id===body.id);
      return { json:{ticket:"private-ticket",run:view.run,tag,model:s.launch.model,root:s.launch.root} };
    }
    if (answer) return answer(path,body);
    return {json:path==="api/subagent/start" ? {result:"created",tag} : {result:"delivered"}};
  },...options});
  await settle();
  return {p:page,calls,copies,local,session,view,s:view.sessions.find(s=>s.id===parent)};
}

function choose(p) {
  assert.ok(p.press("layout","agents"));
  assert.ok(p.press("workerNew"));
  assert.ok(p.press("workerPick",parent));
}
async function preview(p) {
  p.type(editor,task);
  assert.ok(p.press("workerPrepare"));
  await settle();
  assert.ok(p.text().includes(task));
  assert.ok(p.act("workerStart"));
}

test("from Subagents: explicit origin, editable preview, two distinct clicks, no implicit copy, no chat reply", async ()=>{
  const {p,calls,copies,local,session,s,view} = await open();
  choose(p);
  assert.ok(p.text().includes(s.title));
  assert.equal(p.find(editor).value,"");
  assert.ok(!p.press("workerPrepare"));
  assert.ok(p.press("workerInclude"));
  assert.ok(p.find(editor).value.includes(s.turns.at(-1).asked));
  p.type(editor,task);
  p.key("Enter");
  assert.deepEqual(calls,[]);
  await preview(p);
  assert.ok(p.text().includes(s.cwd));
  assert.ok(p.text().includes(s.model));
  assert.ok(p.text().includes(tag));
  assert.deepEqual(calls.map(c=>c.path),["api/subagent/prepare"]);
  assert.deepEqual({...calls[0].body},{id:s.id,run:view.run,rev:s.rev,text:task,key:s.launch.key});
  p.press("workerStart",undefined,2);
  assert.equal(calls.length,1);
  p.press("workerStart");
  assert.equal(calls.length,1);
  p.wait(600);
  assert.ok(p.press("workerStart"));
  p.press("workerStart");
  await settle();
  assert.deepEqual(calls.map(c=>c.path),["api/subagent/prepare","api/subagent/start"]);
  assert.deepEqual({...calls[1].body},{run:view.run,ticket:"private-ticket"});
  assert.deepEqual(p.sent(),[]);
  assert.deepEqual(copies,[]);
  for (const store of [local,session]) for (const v of store.map.values()) assert.doesNotMatch(v,/private-ticket|shipping note/);
});

test("cancel, expiry, server, scope, revision or fingerprint change cannot start or move an open draft",async()=>{
  for (const which of ["cancel","expiry","session","project","revision","destination","permission","edit"]) {
    const {p,calls,s,view}=await open();
    choose(p);
    await preview(p);
    if (which==="cancel") p.press("workerClose");
    if (which==="expiry") p.wait(100000);
    if (which==="session") view.run="newSession01";
    if (which==="project") s.nav.key="another-project";
    if (which==="revision") s.rev="different";
    if (which==="destination") s.launch.key="different";
    if (which==="permission") view.subagentsEnabled=false;
    if (which==="edit") p.press("workerEdit");
    await p.poll();
    p.wait(600);
    p.press("workerStart");
    await settle();
    assert.equal(calls.length,1,which);
    if (which==="edit") assert.equal(p.find(editor).value,task);
  }
});

test("map respects the selected folder; the original thread is the only possible origin from its card",async()=>{
  const {p,s}=await open();
  assert.ok(p.press("mapProject",s.nav.key));
  assert.ok(p.press("workerNew"));
  assert.ok(p.act("workerPick",parent));
  assert.ok(!p.act("workerPick",other));
  p.press("workerClose");
  assert.ok(p.press("mapOpen",parent));
  assert.ok(p.press("workerFor",parent));
  assert.ok(p.find(editor));
  assert.ok(!p.act("workerPick"));
  assert.ok(p.text().includes(s.title));
});

test("a trace review transfers to a worker without copying, losing the reference or blindly delegating",async()=>{
  const {p,calls,copies,s}=await open();
  p.press("mapProject",s.nav.key);
  assert.ok(p.press("mapTrace",parent));
  assert.ok(p.press("traceBrief",parent));
  const area=p.find(".trace-detail textarea");
  const marker="WD1-"+s.trace.task+"."+s.trace.version;
  const draft="Check change 123 in payment.js.\n"+area.value;
  area.value=draft;
  area.listeners.input();
  p.doc.body.querySelectorAll(".trace-detail .guide-actions button").find(b=>/Nuevo subagente/.test(b.textContent)).click();
  assert.equal(p.find(editor).value,draft);
  assert.ok(draft.includes(marker));
  p.type(editor,"marker lost");
  assert.ok(!p.press("workerPrepare"));
  p.type(editor,draft);
  assert.ok(p.press("workerPrepare"));
  await settle();
  assert.equal(calls[0].body.text,draft);
  assert.deepEqual(copies,[]);
  assert.deepEqual(p.sent(),[]);
});

test("native delegation is an explicit editable parent request and is never a fallback for an uncertain launch",async()=>{
  const {p,calls}=await open();
  choose(p);
  p.type(editor,task);
  assert.ok(p.press("workerNative"));
  assert.deepEqual(calls,[]);
  const value = p.find("[data-act=draft]").value;
  assert.equal(value.match(/delegate_task/g).length,1);
  assert.ok(value.endsWith(task));
  assert.ok(p.text().includes("Pedir subagente"));
  const lost=await open({answer(){throw Error("cut")}});
  choose(lost.p); await preview(lost.p); lost.p.wait(600);
  lost.p.press("workerStart"); await settle();
  assert.match(lost.p.text(),/Inicio sin confirmar/);
  assert.ok(lost.p.text().includes(tag));
  assert.ok(!lost.p.act("workerStart"));
  assert.ok(!lost.p.act("workerNative"));
  assert.deepEqual(lost.p.sent(),[]);
  assert.equal(lost.calls.length,2);
});

test("reply-only mode has no direct launch, and demo mode simulates locally with zero POSTs", async()=>{
  const reading=await open({enabled:false});
  reading.p.press("layout","agents");
  assert.ok(!reading.p.act("workerNew"));
  assert.match(reading.p.text(),/Start-Waitdeck\.cmd/);
  const {p,calls}=await open({demo:true});
  choose(p);
  assert.ok(!p.act("workerNative"));
  await preview(p);
  assert.match(p.act("workerStart").textContent,/Simular/);
  p.wait(600); p.press("workerStart"); await settle();
  assert.match(p.text(),/Simulación terminada/);
  assert.deepEqual(calls,[]);
});

test("two same-name choices with matching suffixes stay distinct; a visible launch receipt retires the native request too",async()=>{
  const {p,view,s}=await open();
  const clone=structuredClone(s);
  clone.id="t3:copy-"+parent.slice(3);
  view.sessions.push(clone);
  await p.poll();
  p.press("layout","agents");p.press("workerNew");
  assert.notEqual(p.act("workerPick",s.id).textContent,p.act("workerPick",clone.id).textContent);
  p.press("workerClose");
  s.launch={receipt:{status:"check",tag}};
  await p.poll();
  assert.ok(p.text().includes(tag));
  p.press("mapOpen",parent);
  assert.ok(!p.act("workerFor",parent));
  assert.ok(!p.act("reviewDraft",parent));
  assert.ok(p.find("[data-act=draft]"),"ordinary replies remain separate");
});

test("context stays private by default and the user can add the visible result without copying",async()=>{
  const {p,s,copies,calls}=await open();
  choose(p);
  assert.equal(p.find(editor).value,"");
  p.type(editor,task);
  assert.ok(p.press("workerResult"));
  assert.equal(p.find(editor).value,task+"\n\n"+s.lastText);
  assert.ok(!p.press("workerResult"));
  assert.deepEqual(copies,[]);
  assert.deepEqual(calls,[]);
});

test("a server refusal shows a stale destination, not a reference for a nonexistent task",async()=>{
  const {p,calls}=await open({answer(){return {status:409,json:{error:"changed"}}}});
  choose(p);await preview(p);
  p.wait(600);p.press("workerStart");await settle();
  assert.match(p.text(),/confirmación ha caducado/);
  assert.ok(!p.text().includes(tag));
  assert.equal(calls.length,2);
  assert.ok(!p.act("workerStart"));
});

test("more than six candidates can be filtered inside the picker without saving the search",async()=>{
  const {p,view,s,local,session}=await open();
  for(let i=0;i<8;i++)view.sessions.push({...s,id:"t3:test-"+i,title:"Diseño Álamo "+i});
  await p.poll();
  p.press("layout","agents");p.press("workerNew");
  p.type("[data-act=workerFilter]","alamo 3");
  assert.equal(p.doc.body.querySelectorAll("[data-act=workerPick]").length,1);
  assert.ok(p.press("workerPick","t3:test-3"));
  assert.match(p.text(),/Álamo 3/);
  p.key("Escape");
  for(const store of [local,session]) for(const value of store.map.values()) assert.ok(!value.includes("alamo 3"));
});

test("the native alternative sends only the edited request to the original parent after explicit submission",async()=>{
  const {p,calls,view}=await open();
  choose(p);
  p.type(editor,task);p.press("workerNative");
  const field="[data-act=draft]";
  const edited=p.find(field).value+"\nOnly read the file.";
  p.type(field,edited);
  assert.deepEqual(calls,[]);
  p.submit("form.reply");await settle();
  assert.deepEqual(calls.map(c=>c.path),["api/send"]);
  assert.equal(calls[0].body.id,parent);
  assert.equal(calls[0].body.run,view.run);
  assert.equal(calls[0].body.text,edited);
  assert.equal(calls[0].body.requireIdle,true);
});

test("old review markers and delegation instructions can be fixed in place before preparing",async()=>{
  const {p,calls}=await open();
  choose(p);
  p.type(editor,"Use delegate_task to launch this.");
  assert.ok(!p.press("workerPrepare"));
  assert.match(p.text(),/Quita .*delegate_task/);
  const old="Review.\nWD1-"+"x".repeat(20)+"."+"y".repeat(20);
  p.type(editor,old);
  assert.ok(!p.press("workerPrepare"));
  assert.deepEqual(calls,[]);
  assert.equal(p.find(editor).value,old);
  await preview(p);
  assert.equal(calls.length,1);
});

test("a trace review needs context before launching and can get it from the visible answer",async()=>{
  const {p,s,calls}=await open();
  p.press("mapProject",s.nav.key); p.press("mapTrace",parent);p.press("traceBrief",parent);
  p.doc.body.querySelectorAll(".trace-detail .guide-actions button").find(b=>/Nuevo subagente/.test(b.textContent)).click();
  assert.ok(!p.press("workerPrepare"));
  assert.deepEqual(calls,[]);
  assert.ok(p.press("workerResult"));
  assert.ok(p.press("workerPrepare")); await settle();
  assert.equal(calls[0].body.text,p.find(".worker-preview").textContent);
});

test("a linked thread with outstanding work stays visible as pending and cannot start another delegation",async()=>{
  const {p,view,s,calls}=await open();
  s.children=[{id:"t3:worker",title:"Audit poster",linked:true,linkedPending:true,state:"done",since:s.since}];
  s.workerBusy=true;
  view.sessions=[s];
  await p.poll();
  p.press("layout","agents");
  assert.match(p.text(),/Necesitan atención/);
  assert.match(p.text(),/Pendiente en T3 Code/);
  assert.doesNotMatch(p.text(),/Terminadas/);
  assert.match(p.find(".map-guide").textContent,/hilo aparte/);
  assert.match(p.find(".map-guide").textContent,/principal/);
  p.press("workerNew");
  assert.ok(!p.act("workerPick",parent));
  assert.deepEqual(calls,[]);
});

test("reload can show a native request receipt but never a launch or a resend",async()=>{
  for (const [nativeRequested,turnReceipt,visible] of [[true,"delivered",true],[false,"delivered",false],[true,"queued",false],[true,undefined,false]]) {
    const {view,s,calls}=await open();
    s.nativeRequested=nativeRequested;
    s.turnReceipt=turnReceipt;
    const local=storage();
    local.setItem("waitdeck.lang",JSON.stringify("es"));
    const reloaded=openPage({local,server:(path,body)=>{
      if(path==="api/state")return {json:view};
      calls.push({path,body});
      return {status:500};
    }});
    await settle();
    reloaded.press("layout","agents");
    assert.equal(reloaded.text().includes("Inicio del subagente sin confirmar."),visible);
    assert.ok(!reloaded.act("workerOpen"));
    if(visible) {
      reloaded.press("hideRequest",s.id);
      await reloaded.poll();
      assert.ok(!reloaded.find(".agent-receipt"));
    }
    assert.deepEqual(calls,[]);
  }
});

test("native delegation retains the editable brief through a slow or failed first chat read",async()=>{
  for (const fail of [false,true]) {
    let count=0, finish;
    const valid={json:{key:"example-chat",messages:[{role:"assistant",id:"m",text:"Hola"}]}};
    const {p,calls}=await open({chat:()=>count++ ? valid : new Promise(r=>finish=r)});
    choose(p);
    p.type(editor,task);p.press("workerNative");
    assert.ok(!p.find(".reply .send"));
    finish(fail?{status:503}:valid);await settle();
    if(fail){assert.ok(p.press("chatRetry"));await settle()}
    assert.ok(p.find("[data-act=draft]").value.endsWith(task));
    assert.deepEqual(calls,[]);
    assert.deepEqual(p.sent(),[]);
  }
});
