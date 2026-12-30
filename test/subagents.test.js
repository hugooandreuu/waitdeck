// Real HTTP, T3 projection and command builder. The CLI is always a fixture.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import t3 from "../src/adapters/t3.js";
import { createWaitdeck } from "../src/server.js";
import { P, database } from "./helpers/t3-store.js";

const ROOT = "mcp:launch:" + "a".repeat(64), ID = "t3:" + ROOT;
const WORK = "22222222-3333-4444-8555-666666666666";
const START = "2026-03-10T12:00:00.000Z", END = "2026-03-10T12:05:00.000Z";
const profile = { providerInstanceId:"fixture-2", modelSelection:{model:"gpt-6.3-astra", instanceId:"fixture-2"} };
const TEXT = "Inspecciona el cartel & revisa %path% | sin cambios.\n¿Fecha? \"Abril\" 🚲";

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(),"wd-helper-")), calls = [];
  let tick = Date.parse(END);
  const env = { home, t3Only:true, platform:"win32", now:() => tick,
    run:async (...args) => { calls.push(args); return {code:0, stdout:WORK + "\n"}; } };
  const { db, insert, folder } = database(env);
  const decks = [];
  t.after(async () => {
    for (const deck of decks) deck.server.close();
    db.close();
    env.home = join(home,"missing");
    await t3.list(env);
    await rm(home,{recursive:true,force:true,maxRetries:3});
  });
  const dir = join(home,".t3","bin");
  mkdirSync(dir);
  writeFileSync(join(dir,"t3.cmd"),"@exit /b 127");
  writeFileSync(join(folder,"environment-id"), "fake-host");
  const thread = (id, payload = profile, project = "p", title = "Poster") =>
    insert(P+"threads",id,project,title,START,END,null,null,JSON.stringify(payload));
  const run = (id, name, status = "completed", payload = {}) =>
    insert(P+"runs",id,name,1,status,START,status === "completed" ? END : null,JSON.stringify(payload));
  insert("projection_projects","p","Studio","C:\\Demo");
  thread(ROOT);
  run(ROOT,"main");
  insert(P+"messages",ROOT,"answer","main","assistant",END,JSON.stringify({text:"Last answer. Do not copy."}));
  const store = join(home, ".waitdeck", "subagents");
  async function open(opts = {}) {
    const deck = createWaitdeck({adapters:[t3],env,allowReplies:true,allowSubagents:true,...opts});
    decks.push(deck);
    const {origin} = new URL(await deck.listen(0));
    const headers = {origin, Authorization:"Bearer " + deck.token, "content-type":"application/json"};
    const state = async () => (await fetch(origin + "/api/state", {headers})).json();
    const post = async (path, data, change = {}) => {
      const r = await fetch(origin+"/api/"+path, {headers:{...headers,...change}, method:"POST",body:JSON.stringify(data)});
      return {code:r.status, ...await r.json()};
    };
    const prepare = async (text = TEXT, delta = {}) => {
      const v = await state(), s = v.sessions.find(x => x.id === ID);
      return post("subagent/prepare",{run:v.run,id:ID,rev:s.rev,key:s.launch?.key,text,...delta});
    };
    const launch = async (p, delta = {}) => post("subagent/start",{run:p.run,ticket:p.ticket,...delta});
    return {state,post,prepare,launch,close:()=>deck.server.close()};
  }
  return {calls,env,db,dir,store,insert,thread,run,open,home,later:(n=1200)=>{tick+=n;}};
}

test("launch is a separate permission, even on an already-authorized reply page", async t => {
  const f = fixture(t);
  for (const opts of [{allowSubagents:false},{allowReplies:false,allowSubagents:false},
    {allowSubagents:false,demo:{sessions:()=>[],adapters:[]}}]) {
    const d = await f.open(opts);
    assert.ok(!(await d.state()).subagentsEnabled);
    for (const p of ["prepare","start"]) assert.equal((await d.post("subagent/"+p,{})).code,403);
  }
  assert.equal(f.calls.length,0);
  assert.ok(!existsSync(f.store));
});

test("prepare is inert, bounded, authenticated and tied to the exact text, target and page", async t => {
  const f = fixture(t), d = await f.open(), v = await d.state(), s = v.sessions[0];
  assert.equal(v.subagentsEnabled,true);
  assert.ok(s.launch.key);
  assert.doesNotMatch(JSON.stringify(v),/fixture-2/);
  const b = {id:s.id,run:v.run,key:s.launch.key,rev:s.rev,text:TEXT};
  for (const h of [{origin:"https://example.org"},{Authorization:"Bearer bad"},{"content-type":"text/plain"}])
    assert.ok([401,403].includes((await d.post("subagent/prepare",b,h)).code));
  for (const delta of [{projectId:"p"},{provider:"other"},{args:["--wait"]},{text:" "},{text:"\0"},
    {text:"\uD800"},{text:"a".repeat(20001)},{key:"stale"},{run:"stale"},{id:"t3:"+WORK}])
    assert.ok([400,409].includes((await d.post("subagent/prepare",{...b,...delta})).code));
  const p = await d.prepare();
  assert.equal(p.code,200);
  assert.equal(p.run,v.run);
  assert.equal(p.model,profile.modelSelection.model);
  assert.equal(p.root,"C:\\Demo");
  assert.match(p.tag,/^Waitdeck-[a-f0-9]{16}$/);
  assert.ok(!existsSync(f.store));
  assert.equal((await d.launch(p,{text:"replace"})).code,400);
  const other = await f.open();
  assert.equal((await other.launch(p)).code,409);
  f.later(121000);
  assert.equal((await d.launch(p)).code,409);
  assert.equal(f.calls.length,0);
  assert.ok(!existsSync(f.store));
});

test("two tabs and two servers launch once, through stdin, with no history, no shell text and no automatic retry", async t => {
  const f = fixture(t), d = await f.open(), other = await f.open();
  const a = await d.prepare(), b = await other.prepare();
  assert.equal(a.code,200);
  assert.equal(b.code,200);
  const replies = await Promise.all([d.launch(a), d.launch(a), other.launch(b)]);
  assert.equal(replies.filter(x => x.result === "created").length,1);
  assert.equal(f.calls.length,1);
  const [cmd,args,opt] = f.calls[0];
  assert.match(cmd,/cmd\.exe$/i);
  assert.equal(opt.input,TEXT);
  assert.equal(opt.cwd,f.dir);
  assert.ok(opt.windowsVerbatimArguments);
  assert.match(args.at(-1),/^""\.\\t3\.cmd" thread start --base-dir \.\. --title Waitdeck-[a-f0-9]{16} --provider fixture-2 --model gpt-6\.3-astra p -"$/);
  for (const n of readdirSync(f.store))
    assert.doesNotMatch(readFileSync(join(f.store,n),"utf8"), /Inspecciona|Poster|Last answer|fake-host|fixture-2|22222222|mcp:launch/);
  d.close();
  const restarted = await f.open();
  const s = (await restarted.state()).sessions[0];
  assert.equal(s.launch.receipt.status,"check");
  assert.ok(!s.launch.key);
  assert.equal((await restarted.launch(a)).code,409);
  assert.equal(f.calls.length,1);
});

test("an unrecognized or lost CLI answer never authorizes a second launch or a link by thread title", async t => {
  const f = fixture(t), d = await f.open();
  f.env.run = async () => { f.calls.push("start"); return {code:0,stdout:WORK+"\n"+ROOT}; };
  const p = await d.prepare();
  assert.equal((await d.launch(p)).result,"check");
  f.thread(WORK,profile,"p",p.tag);
  f.run(WORK,"other");
  f.later();
  const v = await (await f.open()).state();
  const root = v.sessions.find(s=>s.id===ID);
  assert.equal(root.launch.receipt.status,"check");
  assert.ok(!root.launch.key);
  assert.equal(root.children.length,0);
  assert.notEqual((await d.launch(p)).code,200);
  assert.equal(f.calls.length,1);
});

test("a confirmed worker needs the CLI id, project and original instruction and keeps its own inbox entry", async t => {
  const f = fixture(t), d = await f.open(), p = await d.prepare();
  assert.equal((await d.launch(p)).result,"created");
  f.thread(WORK,profile,"elsewhere",p.tag);
  f.run(WORK,"task","running",{...profile,userMessageId:"request"});
  f.insert(P+"messages",WORK,"request","task","user",START,JSON.stringify({text:"other"}));
  const read = async () => { f.later(); return (await d.state()).sessions; };
  const leader = async () => (await read()).find(s=>s.id===ID);
  assert.equal((await leader()).children.length,0);
  f.db.exec("UPDATE "+P+"threads SET project_id='p' WHERE thread_id='"+WORK+"'");
  assert.equal((await leader()).children.length,0);
  f.db.prepare("UPDATE "+P+"messages SET payload_json=? WHERE message_id='request'").run(JSON.stringify({text:TEXT}));
  const all = await read(), s = all.find(x=>x.id===ID);
  assert.equal(all.length,2);
  assert.equal(s.children[0].id,"t3:"+WORK);
  assert.equal(s.children[0].linked,true);
  assert.equal(s.launch.receipt.status,"linked");
  assert.ok(!s.launch.key);
  assert.equal(all.find(x=>x.id==="t3:"+WORK).workerOf,ID);
  assert.ok(!all.find(x=>x.id==="t3:"+WORK).launch?.key);
  assert.equal(f.calls.length,1);
});

test("a changed project, account, model, approval, active descendant, editor or conversation cancels confirmation", async t => {
  for (const modify of [
    f=>f.db.exec("UPDATE projection_projects SET workspace_root='C:\\other'"),
    f=>f.db.exec("UPDATE "+P+"threads SET project_id='different'"),
    f=>f.db.exec("UPDATE "+P+"threads SET payload_json=json_set(payload_json,'$.providerInstanceId','other','$.modelSelection.instanceId','other')"),
    f=>f.db.exec("UPDATE "+P+"threads SET payload_json=json_set(payload_json,'$.modelSelection.model','other')"),
    f=>f.insert(P+"runtime_requests",ROOT,"permission","pending",END),
    f=>{f.thread(WORK,{lineage:{relationshipToParent:"subagent",parentThreadId:ROOT}});f.run(WORK,"kid","running");},
    f=>f.insert(P+"turn_items",ROOT,"main","file_change",END,JSON.stringify({path:"x.js",diff:"new",status:"completed"})),
    f=>f.db.exec("UPDATE "+P+"messages SET payload_json='{}'"),
  ]) {
    const f = fixture(t), d = await f.open(), p = await d.prepare();
    assert.equal(p.code,200);
    modify(f);
    assert.equal((await d.launch(p)).code,409);
    assert.equal(f.calls.length,0);
    assert.ok(!existsSync(f.store));
  }
});

test("a model, profile or project is never interpolated from unrestricted strings", async t => {
  for (const key of ["provider","model","project","conflict"]) {
    const f = fixture(t), d = await f.open();
    const update = data=> f.db.prepare("UPDATE "+P+"threads SET payload_json=?").run(JSON.stringify(data));
    if (key==="provider") update({...profile,providerInstanceId:"x&echo",modelSelection:{model:"gpt",instanceId:"x&echo"}});
    if (key==="conflict") update({...profile,providerInstanceId:"other"});
    if (key==="model") update({...profile,modelSelection:{model:"a%PATH%"}});
    if (key==="project") f.db.exec("UPDATE "+P+"threads SET project_id='--wait'; UPDATE projection_projects SET project_id='--wait'");
    assert.ok(!(await d.state()).sessions[0].launch?.key);
    assert.notEqual((await d.prepare()).code,200);
    assert.equal(f.calls.length,0);
  }
});

test("a real WD1 review is attributed to the linked worker only while the requested change matches",async t=>{
  const f = fixture(t), d = await f.open();
  const diff = line => JSON.stringify({fileName:"poster.js",diffStr:"@@ -1 +1 @@\n-old\n+"+line});
  f.insert(P+"turn_items",ROOT,"main","file_change",START,diff("opening"));
  const root = async () => { f.later(); return (await d.state()).sessions.find(s=>s.id===ID); };
  const {task,version} = (await root()).trace;
  assert.ok(task && version);
  const marker = "WD1-"+task+"."+version, text = "Check poster.js\n\n"+marker;
  assert.equal((await d.prepare(text.replace(version,"a".repeat(20)))).code,409);
  assert.equal((await d.prepare(text+"\n"+marker)).code,409);
  assert.equal((await d.prepare("Use delegate_task")).code,400);
  const p = await d.prepare(text);
  assert.equal((await d.launch(p)).result,"created");
  f.thread(WORK,profile,"p",p.tag);
  f.run(WORK,"task","completed",{...profile,userMessageId:"request"});
  f.insert(P+"messages",WORK,"request","task","user",START,JSON.stringify({text,createdBy:"user"}));
  f.insert(P+"messages",WORK,"report","task","assistant",END,JSON.stringify({text:marker+" OK\nChecked the poster."}));
  const checked = await root();
  assert.equal(checked.trace.status,"ok");
  assert.equal(checked.trace.reviews[0].id,"t3:"+WORK);
  assert.doesNotMatch(JSON.stringify(checked),/Checked the poster|poster\.js/);
  f.db.prepare("UPDATE "+P+"turn_items SET payload_json=?").run(diff("new content"));
  assert.equal((await root()).trace.status,"previous");
  f.insert(P+"turn_items",WORK,"task","file_change",END,diff("own work"));
  assert.equal((await root()).trace.reviews.length,0);
});

test("neither path can start a second delegation on the same turn; a normal answer is still independent",async t=>{
  for (const nativeFirst of [true,false]) {
    const f = fixture(t), d = await f.open(), p = await d.prepare(), state = await d.state();
    const cmd = f.env.run;
    f.env.run = async (...args) => {
      if (!args[1].at(-1).includes("thread send")) return cmd(...args);
      f.calls.push(args);
      return {code:0,stdout:"Sent"};
    };
    const send = (requireIdle=true) => d.post("send",{id:ID,rev:state.sessions[0].rev,
      run:state.run,attempt:crypto.randomUUID(),requireIdle,text:requireIdle?"Use delegate_task":"OK"});
    if (nativeFirst) {
      assert.equal((await send()).result,"delivered");
      assert.equal((await d.launch(p)).code,409);
    } else {
      assert.equal((await d.launch(p)).result,"created");
      assert.equal((await send()).code,409);
      assert.equal(f.calls.length,1);
      assert.equal((await send(false)).result,"delivered");
    }
    assert.equal(f.calls.length,nativeFirst ? 1 : 2);
  }
});

test("a local command cannot bind a pre-existing worker, even with an identical original request",async t=>{
  const f = fixture(t), d = await f.open();
  f.thread(WORK); f.run(WORK,"prior");
  f.insert(P+"messages",WORK,"q","prior","user",START,JSON.stringify({text:TEXT}));
  const p = await d.prepare();
  assert.equal((await d.launch(p)).result,"check");
  f.later();
  assert.equal((await d.state()).sessions.find(s=>s.id===ID).children.length,0);
});

test("storage damage and process errors fail closed, never retrying even after a restart",async t=>{
  for (const broken of ["directory","timeout","spawn","empty"]) {
    const f = fixture(t), d = await f.open(), p = await d.prepare();
    if (broken==="directory") writeFileSync(join(f.home,".waitdeck"),"not a directory");
    if (broken==="timeout" || broken==="spawn") f.env.run = async () => {
      f.calls.push("call");
      if (broken==="timeout") return {code:0,stdout:WORK,timedOut:true};
      throw Error("fake");
    };
    const response = await d.launch(p);
    if (broken==="directory") assert.equal(response.code,409);
    else if (broken==="empty") {
      const file = readdirSync(f.store).find(x=>!x.endsWith(".id"));
      writeFileSync(join(f.store,file),"");
    } else assert.equal(response.result,"check");
    const other = await f.open();
    assert.ok(!(await other.state()).sessions[0].launch?.key);
    assert.equal(f.calls.length,broken==="directory" ? 0 : 1);
  }
});

test("a renamed worker still needs its original first message when the thread timestamp does not move",async t=>{
  const f=fixture(t), d=await f.open(), ticket=await d.prepare();
  await d.launch(ticket);
  f.thread(WORK,profile,"p","Renamed worker"); f.run(WORK,"task");
  f.insert(P+"messages",WORK,"question","task","user",START,JSON.stringify({text:TEXT}));
  const read=async()=>{f.later();return (await d.state()).sessions.find(s=>s.id===ID).launch.receipt;};
  assert.equal((await read()).status,"linked");
  f.db.prepare("UPDATE "+P+"messages SET payload_json=? WHERE message_id='question'").run(JSON.stringify({text:"Changed"}));
  assert.equal((await read()).status,"check");
  f.db.prepare("UPDATE "+P+"messages SET payload_json=? WHERE message_id='question'").run(JSON.stringify({text:TEXT}));
  assert.equal((await read()).status,"linked");
});

test("a linked worker cannot verify a different working tree or changes made by its own team",async t=>{
  for (const elsewhere of [false,true]) {
    const f=fixture(t), d=await f.open();
    const patch=JSON.stringify({fileName:"card.js",diffStr:"@@ -1 +1 @@\n-a\n+b"});
    f.insert(P+"turn_items",ROOT,"main","file_change",START,patch);
    const leader=async()=>{f.later();return (await d.state()).sessions.find(s=>s.id===ID);};
    const {task,version}=(await leader()).trace;
    const marker="WD1-"+task+"."+version, text="Review card.js\n\n"+marker;
    const p=await d.prepare(text);
    assert.equal((await d.launch(p)).result,"created");
    f.thread(WORK,elsewhere ? {...profile,worktreePath:"C:\\Other"} : profile,"p",p.tag);
    f.run(WORK,"check","completed",{...profile,userMessageId:"request"});
    f.insert(P+"messages",WORK,"request","check","user",START,JSON.stringify({text,createdBy:"user"}));
    f.insert(P+"messages",WORK,"report","check","assistant",END,JSON.stringify({text:marker+" OK\nChecked the code."}));
    if (!elsewhere) {
      assert.equal((await leader()).trace.status,"ok");
      const editor="nested-editor";
      f.thread(editor,{...profile,lineage:{relationshipToParent:"subagent",parentThreadId:WORK}});
      f.run(editor,"patch");
      f.insert(P+"turn_items",editor,"patch","file_change",END,patch);
    }
    const s=await leader();
    assert.equal(s.launch.receipt.status,"linked");
    assert.equal(s.children.length,1,"do not double count the linked thread's native helpers");
    assert.equal(s.trace.reviews.length,0);
    if (!elsewhere) assert.notEqual(s.trace.version,version);
  }
});

test("replacing the initial user request in place invalidates a ticket even if the answer and message ID are unchanged",async t=>{
  const f=fixture(t),d=await f.open();
  f.db.exec("UPDATE "+P+"runs SET payload_json='{\"userMessageId\":\"initial\"}'");
  f.insert(P+"messages",ROOT,"initial","main","user",START,JSON.stringify({text:"Review only labels for March",createdBy:"user"}));
  const p=await d.prepare();
  assert.equal(p.code,200);
  f.db.prepare("UPDATE "+P+"messages SET payload_json=? WHERE message_id='initial'").run(JSON.stringify({text:"Review only labels for May",createdBy:"user"}));
  assert.equal((await d.launch(p)).code,409);
  assert.deepEqual(f.calls,[]);
});

test("a native descendant of a linked reviewer cannot report for the source checkout", async t => {
  const f=fixture(t), d=await f.open();
  f.insert(P+"turn_items",ROOT,"main","file_change",START,JSON.stringify({fileName:"card.js",diffStr:"@@ -1 +1 @@\n-a\n+b"}));
  const root=async()=>{f.later();return (await d.state()).sessions.find(s=>s.id===ID);};
  const {task,version}=(await root()).trace;
  const marker="WD1-"+task+"."+version, text="Review card.js\n\n"+marker;
  const p=await d.prepare(text);
  assert.equal((await d.launch(p)).result,"created");
  f.thread(WORK,{...profile,worktreePath:"C:\\Other"},"p",p.tag);
  f.run(WORK,"task","completed",{...profile,userMessageId:"request"});
  f.insert(P+"messages",WORK,"request","task","user",START,JSON.stringify({text,createdBy:"user"}));
  f.thread("nested",{...profile,worktreePath:"C:\\Other",lineage:{relationshipToParent:"subagent",parentThreadId:WORK}});
  f.run("nested","verify","completed",{...profile,userMessageId:"question"});
  f.insert(P+"messages","nested","question","verify","user",START,JSON.stringify({text,createdBy:"user"}));
  f.insert(P+"messages","nested","answer","verify","assistant",END,JSON.stringify({text:marker+" OK\nVerified all files."}));
  const s=await root();
  assert.equal(s.launch.receipt.status,"linked");
  assert.equal(s.children.length,1);
  assert.notEqual(s.trace.status,"ok");
  assert.equal(s.trace.reviews.length,0);
});

test("a new turn on the source cannot launch again while a linked team has queued or active work",async t=>{
  for (const kind of ["queue","child","counter","nested queue"]) {
    const f=fixture(t), d=await f.open();
    const p=await d.prepare();
    assert.equal((await d.launch(p)).result,"created");
    f.thread(WORK,profile,"p",p.tag);
    f.run(WORK,"task","completed",{...profile,userMessageId:"request"});
    f.insert(P+"messages",WORK,"request","task","user",START,JSON.stringify({text:TEXT,createdBy:"user"}));
    f.insert(P+"runs",ROOT,"main2",2,"completed",START,END,JSON.stringify(profile));
    const root=async()=>{f.later();return (await d.state()).sessions.find(s=>s.id===ID);};
    const available=await root();
    assert.ok(available.launch?.key,kind);
    const prepared=await d.prepare("Second assignment.");
    assert.equal(prepared.code,200);
    if (kind==="queue") f.insert(P+"runs",WORK,"next",2,"queued",END,null,"{}");
    else if(kind==="counter") f.insert(P+"subagents",WORK,"running",END);
    else {
      f.thread("nested",{...profile,lineage:{relationshipToParent:"subagent",parentThreadId:WORK}});
      f.run("nested","work",kind==="child" ? "running" : "completed");
      if(kind==="nested queue") f.insert(P+"runs","nested","next",2,"queued",END,null,"{}");
    }
    const request = () => d.post("send",{id:ID,rev:available.rev,run:p.run,attempt:crypto.randomUUID(),
      requireIdle:true,text:"Use delegate_task to compare the drafts."});
    assert.equal((await request()).code,409,"the native request also checks before a poll: "+kind);
    const blocked=await root();
    assert.equal(blocked.workerBusy,true,kind);
    const child=blocked.children.find(x=>x.id==="t3:"+WORK);
    if (kind==="counter") assert.equal(child.state,"working");
    else assert.equal(child.linkedPending,true,kind);
    assert.ok(!blocked.launch?.key,kind);
    assert.equal((await d.launch(prepared)).code,409,kind);
    assert.equal(f.calls.length,1);
  }
});

test("the last SQLite check catches a linked team waking up after eligibility on both paths",async t=>{
  for (const native of [true,false]) {
    const f=fixture(t);
    let atDispatch;
    const d=await f.open({adapters:[{...t3, read(...args) {
      atDispatch?.();
      return t3.read(...args);
    }}]});
    const p=await d.prepare();
    assert.equal((await d.launch(p)).result,"created");
    f.thread(WORK,profile,"p",p.tag);
    f.run(WORK,"task","completed",{...profile,userMessageId:"request"});
    f.insert(P+"messages",WORK,"request","task","user",START,JSON.stringify({text:TEXT,createdBy:"user"}));
    f.insert(P+"runs",ROOT,"main2",2,"completed",START,END,JSON.stringify(profile));
    f.later();
    const available=(await d.state()).sessions.find(s=>s.id===ID);
    assert.ok(available.launch?.key);
    const prepared=await d.prepare("Second assignment.");
    assert.equal(prepared.code,200);
    atDispatch=()=>{
      if (native) f.insert(P+"runtime_requests",WORK,"permission","pending",END);
      else {
        f.thread("nested",{...profile,lineage:{relationshipToParent:"subagent",parentThreadId:WORK}});
        f.run("nested","last","running");
      }
      atDispatch=null;
    };
    const res=native ? await d.post("send",{id:ID,rev:available.rev,run:p.run,attempt:crypto.randomUUID(),
      requireIdle:true,text:"Use delegate_task to compare the drafts."}) : await d.launch(prepared);
    assert.equal(atDispatch,null);
    assert.equal(res.code,409);
    assert.equal(f.calls.length,1);
  }
});

test("a confirmed native request keeps a reload notice until a new direct child, never claims a launch",async t=>{
  for (const kind of ["sent","queued","lost","reply"]) {
    const f=fixture(t), d=await f.open();
    f.thread("earlier",{...profile,lineage:{relationshipToParent:"subagent",parentThreadId:ROOT}});
    f.run("earlier","past");
    const state=await d.state(), s=state.sessions.find(s=>s.id===ID);
    const root=async()=>{f.later();return (await d.state()).sessions.find(s=>s.id===ID);};
    f.env.run=async(...args)=>{
      f.calls.push(args);
      return kind==="lost" ? {code:1,stdout:""} : {code:0,stdout:kind==="queued"?"Queued.":"Sent."};
    };
    const text="Compare our two versions. Private test string.";
    const r=await d.post("send",{id:ID,rev:s.rev,run:state.run,attempt:crypto.randomUUID(),requireIdle:kind!=="reply",text});
    assert.equal(r.result,kind==="queued"?"queued":kind==="lost"?"failed":"delivered");
    const fresh=await root();
    assert.equal(fresh.nativeRequested,kind==="sent"?true:undefined);
    assert.ok(!JSON.stringify(fresh).includes(text));
    assert.equal((await (await f.open()).state()).sessions.find(s=>s.id===ID).nativeRequested,undefined);
    if (kind==="sent") {
      f.thread("indirect",{...profile,lineage:{relationshipToParent:"subagent",parentThreadId:"earlier"}});
      f.run("indirect","another");
      assert.equal((await root()).nativeRequested,true);
      f.thread("new",{...profile,lineage:{relationshipToParent:"subagent",parentThreadId:ROOT}});
      f.run("new","fresh");
      assert.equal((await root()).nativeRequested,undefined);
      f.db.exec("UPDATE "+P+"threads SET archived_at='"+END+"' WHERE thread_id='new'");
      assert.equal((await root()).nativeRequested,undefined);
    }
    assert.equal(f.calls.length,1);
  }
});
