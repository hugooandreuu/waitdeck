// An invented local T3 projection. No client, account or real history.
import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, writeFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import t3 from "../src/adapters/t3.js";
import { createWaitdeck } from "../src/server.js";
import { demoWorkspace } from "../src/demo.js";
import { database, P } from "./helpers/t3-store.js";

const time = Date.parse("2026-12-01T10:00:00Z");
const at = n => new Date(time + n * 1000).toISOString();
const main = "11111111-2222-4333-8444-555555555555";
const other = "mcp:launch:" + "a".repeat(64), child = "thread:delegated-task:cartel";
const plain = (id, model = "gpt-6.3-astra") => JSON.stringify({userMessageId:id, modelSelection:{model}});

async function fixture(t, options = {}) {
  const box = {home:mkdtempSync(join(tmpdir(),"wd-chat-"))}, { db, insert, folder } = database(box);
  const env = { home:box.home, platform:process.platform, now:() => time + 300_000,
    run:() => assert.fail("reading a chat must never invoke a command") };
  if (options.allowReplies) {
    const bin=join(box.home,".t3","bin");
    mkdirSync(bin);
    writeFileSync(join(bin,env.platform==="win32"?"t3.cmd":"t3"),"");
  }
  db.exec("PRAGMA journal_mode = DELETE");
  insert("projection_projects", "p", "Estudio", "/home/studio");
  insert("projection_projects", "z", "Estudio", "/home/another");
  const thread = (id, data={}, project="p") => insert(P+"threads",id,project,"Cartel",at(0),at(99),null,null,JSON.stringify(data));
  thread(main); thread(other,{},"z");
  thread(child, {lineage:{relationshipToParent:"subagent",parentThreadId:main}});
  thread("private", {lineage:{relationshipToParent:"side_chat",parentThreadId:main}});
  const msg = (who,id,n,role,text,props={},run="r") =>
    insert(P+"messages",who,id,run,role,at(n),JSON.stringify({createdBy:role==="user"?"user":"agent",text,...props}));
  for (const id of [main,other,child,"private"])
    insert(P+"runs",id,"r",1,"completed",at(0),at(95),plain("first"));
  msg(other,"first",1,"user","Otra carpeta");
  msg(child,"first",1,"user","Comprueba el horario",{createdBy:"agent",senderThreadId:main});
  msg(child,"check",2,"assistant","El sábado cierran a las ocho.");
  msg("private","first",1,"user","Otra conversación");
  const app = createWaitdeck({adapters:[t3],env,...options});
  const url = await app.listen(0);
  t.after(async () => {
    await new Promise(resolve => {
      app.server.close(resolve);
      app.server.closeAllConnections();
    });
    db.close();
    await rm(box.home, { recursive:true, force:true, maxRetries:3 });
  });
  const auth = {Authorization:"Bearer "+app.token};
  const get = async () => (await fetch(url+"api/state",{headers:auth})).json();
  const chat = (key, before, extra={}) => fetch(url+"api/chat",{headers:{...auth,"X-Waitdeck-Chat":key,
    ...(before && {"X-Waitdeck-Before":before}),...extra}});
  const root = async () => (await get()).sessions.find(s=>s.id==="t3:"+main);
  return {get,chat,root,msg,thread,db,folder,insert,box,url,env,auth};
}

test("chat preserves short replies, multiple assistant messages, a model change and a pending message in order", async t => {
  const {msg,insert,root,chat,db,folder} = await fixture(t);
  msg(main,"first",1,"user","<environment_context>omit</environment_context>\n¿Incluimos el domingo?");
  msg(main,"msg-a",2,"assistant","Estoy mirando.");
  msg(main,"msg-b",2,"assistant","**Cerrado**. ¿Lo quito?");
  insert(P+"runs",main,"r2",2,"completed",at(4),at(9),plain("short","claude-sonnet-5-6"));
  msg(main,"short",4,"user","Sí",{},"r2");
  msg(main,"answer",6,"assistant","Hecho.",{},"r2");
  insert(P+"runs",main,"r3",3,"queued",at(10),null,plain("queued"));
  msg(main,"queued",10,"user","Sigue",{},"r3");
  const s = await root();
  assert.equal(s.turns.length,1,"existing summaries group short replies");
  assert.match(s.chatKey,/^[\w-]{24}$/);
  assert.equal(Object.hasOwn(s,"messages"),false);
  const files = readdirSync(folder);
  const r = await chat(s.chatKey), page = await r.json();
  assert.equal(r.status,200);
  assert.equal(page.key,s.chatKey);
  assert.equal(page.before,null);
  assert.deepEqual(page.messages.map(m=>[m.role,m.text]),[
    ["user","¿Incluimos el domingo?"],["assistant","Estoy mirando."],["assistant","**Cerrado**. ¿Lo quito?"],
    ["user","Sí"],["assistant","Hecho."],["user","Sigue"]]);
  assert.equal(page.messages[1].model,"Astra 6.3");
  assert.equal(page.messages[4].model,"Sonnet 5.6");
  assert.equal(page.messages[5].queued,true);
  assert.equal(page.messages[3].at,at(4));
  assert.equal(new Set(page.messages.map(m=>m.id)).size,6);
  assert.doesNotMatch(JSON.stringify(page),/otra carpeta|otra conversación|cierran|omit|msg-a/i);
  assert.deepEqual(readdirSync(folder),files);
  const etag=r.headers.get("etag");
  assert.ok(etag);
  assert.equal((await chat(s.chatKey,null,{"If-None-Match":etag})).status,304);
  db.prepare("UPDATE "+P+"messages SET payload_json=? WHERE message_id='answer'").run('{"text":"Listo."}');
  const fresh = await chat(s.chatKey,null,{"If-None-Match":etag});
  assert.equal(fresh.status,200,"a message can change without a new thread time");
  const changed=(await fresh.json()).messages[4];
  assert.equal(changed.text,"Listo.");
  assert.equal(changed.id,page.messages[4].id);
});

test("chat never renders internal, off-thread, rolled back or tool content", async t => {
  const {insert,msg,root,chat} = await fixture(t);
  msg(main,"first",0,"user","Hola");
  insert(P+"runs",main,"rolled",2,"rolled_back",at(3),at(4),plain("rollback"));
  msg(main,"rollback",3,"assistant","hidden",{ },"rolled");
  for (const [i,meta] of [{createdBy:"system"},{idleCompaction:{}},{scheduledTaskId:"daily"},{createdBy:"agent"},
    {senderThreadId:other},{sourceThreadId:other},{visibility:"inherited"},{visibility:"synthetic"}].entries())
    msg(main,"hidden"+i,4,"user","hidden",meta);
  for (const role of ["system","developer","tool","reasoning"])
    msg(main,role,5,role,"hidden");
  msg(main,"off",6,"assistant","hidden",{visibility:"inherited"});
  msg(main,"sys",6,"assistant","hidden",{createdBy:"system"});
  msg(main,"ctx",7,"user","Context handoff (full_thread_summary):\nhidden");
  msg(main,"wrapped",8,"user","Enséñame el cartel\n\n<t3_context version=\"1\">\nhidden\n</t3_context>");
  msg(main,"invalid",8,"user","<environment_context>hidden");
  msg(main,"auto",9,"user","/compact");
  msg(main,"scheduled",9,"user",'<scheduled-task name="hidden">ping</scheduled-task>');
  msg(main,"wrap-2",9,"user","<t3_context>hidden</t3_context>\n\n<environment_context>hidden</environment_context>");
  msg(main,"attach",9,"user",'[Attached image "hidden.png" is saved at: C:/hidden.png]');
  msg(main,"last",10,"assistant","Aquí tienes el texto.",{attachments:[{path:"hidden"}],reasoning:"hidden"});
  for(const type of ["reasoning","secret_request","file_change","command_execution","dynamic_tool"])
    insert(P+"turn_items",main,"r",type,at(9),JSON.stringify({status:"completed",text:"hidden",command:"hidden",diffStr:"hidden"}));
  const result = await chat((await root()).chatKey);
  assert.equal(result.status,200);
  const page=await result.json();
  assert.doesNotMatch(JSON.stringify(page),/hidden|otra|t3_context/i);
  assert.deepEqual(page.messages.map(m=>m.text),["Hola","Enséñame el cartel","Aquí tienes el texto."]);
});

test("only listed chats with the current server key and a still valid lineage are readable", async t => {
  const {root,chat,get,db,folder} = await fixture(t);
  const s = await root(), sub=s.children[0];
  assert.ok(sub.chatKey && s.chatKey && s.chatKey!==sub.chatKey);
  assert.ok(!(await get()).sessions.some(s=>s.id==="t3:private"));
  assert.equal((await chat(s.chatKey,null,{Authorization:"Bearer other"})).status,401);
  assert.equal((await chat(s.chatKey,null,{Origin:"https://other.invalid"})).status,403);
  for (const key of ["t3:private", "private",other,main,"X".repeat(24)]) assert.notEqual((await chat(key)).status,200);
  const r=await chat(sub.chatKey);
  assert.equal(r.headers.get("cache-control"),"no-store");
  assert.deepEqual((await r.json()).messages.map(m=>[m.role,m.text]),[
    ["task","Comprueba el horario"],["assistant","El sábado cierran a las ocho."]]);
  const change = db.prepare("UPDATE "+P+"threads SET project_id=? WHERE thread_id=?");
  change.run("z",main);
  assert.equal((await chat(s.chatKey)).status,409);
  assert.equal((await chat(sub.chatKey)).status,409,"a stale ancestor invalidates its child");
  change.run("p",main);
  db.prepare("UPDATE "+P+"threads SET payload_json=? WHERE thread_id=?").run(
    JSON.stringify({lineage:{relationshipToParent:"side",parentThreadId:main}}),child);
  assert.equal((await chat(sub.chatKey)).status,409);
  writeFileSync(join(folder,"environment-id"),"new");
  assert.equal((await chat(s.chatKey)).status,409);
});

test("history pages keep ties, cap the payload, and refuse foreign or stale boundaries", async t => {
  const {root,get,chat,msg,db}=await fixture(t);
  for(let i=1;i<=70;i++) msg(main,"i"+i,1,i%2?"user":"assistant","line "+i);
  const s=await root(), different=(await get()).sessions.find(x=>x.id==="t3:"+other);
  const a=await (await chat(s.chatKey)).json();
  assert.equal(a.messages.length,32);
  assert.equal(a.messages.at(-1).text,"line 70");
  msg(main,"i71",2,"assistant","another");
  const b=await (await chat(s.chatKey,a.before)).json(),c=await (await chat(s.chatKey,b.before)).json();
  assert.equal(c.before,null);
  assert.deepEqual([...c.messages,...b.messages,...a.messages].map(m=>m.text),Array.from({length:70},(_,i)=>"line "+(i+1)));
  assert.equal((await chat(different.chatKey,a.before)).status,409);
  assert.equal((await chat(s.chatKey,"not-a-cursor")).status,400);
  db.prepare("DELETE FROM "+P+"messages WHERE message_id = 'i39'").run();
  assert.equal((await chat(s.chatKey,a.before)).status,409);
  for(let i=0;i<8;i++) msg(main,"big"+i,50+i,"assistant","x".repeat(19998)+"🌳".repeat(5000));
  const long=await (await chat(s.chatKey)).json();
  assert.equal(long.messages.length,4);
  assert.ok(long.messages.every(m=>m.cut && m.text.length<=20000 && m.text.isWellFormed()));
  assert.ok(long.before);
});

test("no history endpoint in a demo, snapshot or a server without a chat adapter",async t=>{
  for(const opts of [{demo:{adapters:[], sessions:demoWorkspace}}, {snapshot:true},{adapters:[]}]){
    const {chat,get}=await fixture(t,opts);
    const s=await get();
    assert.ok(!s.sessions.some(x=>x.chatKey || x.children.some(c=>c.chatKey)));
    assert.equal((await chat("a".repeat(24))).status,404);
  }
});

test("a hidden assistant continuation never supplies the inbox with another question",async t=>{
  const {root,chat,msg}=await fixture(t,{allowReplies:true});
  msg(main,"first",0,"user","Prueba");
  msg(main,"shown",1,"assistant","Should I send the preview today?");
  msg(main,"foreign",2,"assistant","Should I delete all the photos?",{visibility:"inherited"});
  const s=await root(), page=await (await chat(s.chatKey)).json();
  assert.equal(page.messages.at(-1).text,"Should I send the preview today?");
  assert.doesNotMatch(JSON.stringify(s),/delete all/);
  assert.deepEqual(s.asks,[]);
  assert.equal(s.reply,"none");
});

test("attachment markers and context blocks do not contribute names or swallow human text",async t=>{
  const {root,chat,msg}=await fixture(t);
  msg(main,"first",1,"user","Hello\n# AGENTS.md instructions for the project\n<INSTRUCTIONS>internal</INSTRUCTIONS>");
  msg(main,"next",2,"user",'<environment_context>omit</environment_context>\n<scheduled-task name="internal">hidden</scheduled-task>');
  msg(main,"embedded",2,"user",'<environment_context>omit</environment_context><scheduled-task name="private">body</scheduled-task>');
  msg(main,"last",3,"user",'[Attached image "internal.png" is saved at: file]\nPlease review it.');
  const s=await root(), page=await (await chat(s.chatKey)).json();
  assert.deepEqual(page.messages.map(m=>m.text),["Hello","Please review it."]);
  assert.doesNotMatch(JSON.stringify(s),/internal/);
});

test("same turn under another project invalidates the reply revision even before polling",async t=>{
  let sends=0;
  const {root,get,db,msg,url,auth,env}=await fixture(t,{adapters:[{...t3,send:async()=>{sends++;return {result:"delivered"}}}],allowReplies:true});
  msg(main,"first",1,"user","Cartel");
  msg(main,"ask",2,"assistant","Should I send the preview today?");
  const s=await root(), run=(await get()).run;
  assert.equal(s.reply,"now");
  db.prepare("UPDATE "+P+"threads SET project_id='z' WHERE thread_id=?").run(main);
  const post=()=>fetch(url+"api/send",{method:"POST",headers:{...auth,Origin:new URL(url).origin,"Content-Type":"application/json"},
    body:JSON.stringify({id:s.id,rev:s.rev,text:"Yes",run,attempt:"fake-click-1234"})});
  const result=await post();
  assert.equal(result.status,409);
  assert.equal(sends,0);
  env.now=()=>time+400_000;
  const moved=await root();
  assert.notEqual(moved.rev,s.rev);
  assert.notEqual(moved.chatKey,s.chatKey);
  assert.equal((await post()).status,409);
  assert.equal(sends,0);
});

test("the history reader and the inbox agree on T3's payload-only project",async t=>{
  const {root,chat,db,msg}=await fixture(t);
  const move=db.prepare("UPDATE "+P+"threads SET project_id=NULL,payload_json=json_set(payload_json,'$.projectId',?) WHERE thread_id=?");
  move.run("p",main);
  move.run("z",child);
  msg(main,"first",1,"user","Prueba");
  const s=await root();
  assert.ok(s.chatKey);
  const page=await chat(s.chatKey);
  assert.equal(page.status,200);
  assert.deepEqual((await page.json()).messages.map(m=>m.text),["Prueba"]);
  assert.ok(!s.children[0]?.chatKey);
  db.prepare("UPDATE projection_projects SET workspace_root='/other' WHERE project_id='p'").run();
  assert.equal((await chat(s.chatKey)).status,409);
});

test("contradictory project identifiers never enable a new chat or quick reply",async t=>{
  const {root,get,db,msg}=await fixture(t,{allowReplies:true});
  db.prepare("UPDATE "+P+"threads SET payload_json=? WHERE thread_id=?").run('{"projectId":"z"}',main);
  msg(main,"first",1,"user","Prueba");
  msg(main,"ask",2,"assistant","Should I send the preview today?");
  const s=await root();
  assert.equal((await get()).sessions.find(x=>x.id==="t3:"+other).reply,"now");
  assert.ok(!s.chatKey);
  assert.equal(s.reply,"none");
});

// Read complete records even when one network chunk contains several frames.
const follow = {Accept:"application/x-ndjson"};
async function frames(t, response) {
  assert.equal(response.status,200);
  assert.match(response.headers.get("content-type"),/^application\/x-ndjson\b/);
  assert.equal(response.headers.get("cache-control"),"no-store");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => reader.cancel().catch(()=>{}));
  let buffered="";
  return async () => {
    while (!buffered.includes("\n")) {
      const part=await reader.read();
      if (part.done) return null;
      buffered+=part.value;
    }
    const at=buffered.indexOf("\n");
    const result=JSON.parse(buffered.slice(0,at));
    buffered=buffered.slice(at+1);
    return result;
  };
}

async function writing(t) {
  const x=await fixture(t);
  x.db.exec("PRAGMA journal_mode=WAL; UPDATE "+P+"runs SET status='running',completed_at=NULL");
  x.msg(main,"q",1,"user","¿Qué hora pone?");
  x.msg(main,"a",2,"assistant","El sábado",{streaming:true});
  const update=x.db.prepare("UPDATE "+P+"messages SET payload_json=? WHERE thread_id=? AND message_id=?");
  const change=(text,extra={})=>update.run(JSON.stringify({createdBy:"agent",text,streaming:true,...extra}),main,"a");
  const s=await x.root();
  return {...x,s,key:s.chatKey,change};
}

test("a foreground T3 reader follows commits, appends exact Unicode once and reconciles rewrites and the final text",async t=>{
  const {chat,key,db,msg,change}=await writing(t);
  const next=await frames(t,await chat(key,null,follow));
  const first=await next(), last=first.page.messages.at(-1);
  assert.equal(first.key,key);
  assert.equal(first.page.key,key);
  assert.equal(last.text,"El sábado");
  assert.equal(last.streaming,true);
  db.exec("BEGIN");
  change("El sábado aún no es público");
  msg(other,"unrelated",3,"assistant","Otro hilo");
  msg(main,"internal",4,"assistant","nota interna",{visibility:"hidden"});
  change("El sábado a las 🕘\n**nueve**");
  db.exec("COMMIT");
  const delta=await next();
  assert.deepEqual(delta,{key,etag:delta.etag,id:last.id,add:" a las 🕘\n**nueve**"});
  assert.notEqual(delta.etag,first.etag);
  const same=await chat(key,null,{"If-None-Match":delta.etag});
  assert.equal(same.status,304);
  change("El domingo a las 9");
  const fix=await next();
  assert.deepEqual(fix.page.messages.map(m=>m.text),["¿Qué hora pone?","El domingo a las 9"]);
  change("El domingo a las 9.",{streaming:false});
  const end=await next();
  assert.equal(end.page.messages.at(-1).streaming,undefined);
  assert.equal(end.page.messages.at(-1).text,"El domingo a las 9.");
  assert.deepEqual(end.page,await (await chat(key)).json());
  const checkpoint=db.prepare("PRAGMA wal_checkpoint(PASSIVE)").get();
  assert.equal(checkpoint.busy,0);
  assert.equal(checkpoint.checkpointed,checkpoint.log);
});

test("a follow has the same authorization as a page and cannot carry old or hidden text across a change of destination",async t=>{
  const {s,db,chat,key,change}=await writing(t);
  assert.equal((await chat(key,null,{...follow,Authorization:"Bearer wrong"})).status,401);
  assert.equal((await chat(key,null,{...follow,Origin:"https://other.invalid"})).status,403);
  assert.equal((await chat("X".repeat(24),null,follow)).status,409);
  const initial=await chat(key);
  await initial.json();
  const etag=initial.headers.get("ETag");
  const next=await frames(t,await chat(key,null,{...follow,"If-None-Match":etag}));
  assert.deepEqual(await next(),{key,etag});
  const kid=s.children[0].chatKey;
  const helper=await frames(t,await chat(kid,null,follow));
  assert.equal((await helper()).page.messages[0].role,"task");
  change("un borrador oculto",{visibility:"hidden"});
  assert.deepEqual((await next()).page.messages.map(m=>m.text),["¿Qué hora pone?"]);
  db.exec("BEGIN");
  db.prepare("UPDATE "+P+"threads SET project_id='z' WHERE thread_id=?").run(main);
  change("Nunca del proyecto nuevo");
  db.exec("COMMIT");
  assert.deepEqual(await next(),{key,error:"changed"});
  assert.deepEqual(await helper(),{key:kid,error:"changed"});
  assert.equal(await next(),null);
  assert.equal(await helper(),null);
});

test("new assistant messages, rollback and payload limits use the exact same visible page on the stream",async t=>{
  const {key,db,msg,chat,change}=await writing(t);
  const next=await frames(t,await chat(key,null,follow));
  await next();
  change("A".repeat(19999)+"🍒hidden");
  const {page}=await next();
  const long=page.messages.at(-1);
  assert.equal(long.cut,true);
  assert.ok(long.text.length<=20000);
  assert.doesNotMatch(long.text,/hidden|\ufffd/u);
  msg(main,"new",11,"assistant","Otro mensaje",{streaming:true});
  assert.equal((await next()).page.messages.at(-1).text,"Otro mensaje");
  db.exec("UPDATE "+P+"runs SET status='rolled_back'");
  assert.deepEqual((await next()).page.messages,[]);
});

test("only the latest page gets live updates, and normal JSON remains available with a full set of readers",async t=>{
  const {msg,chat,key}=await writing(t);
  for (let i=0;i<34;i++) msg(main,"old"+i,i+40,"assistant","nota "+i);
  const {before}=await (await chat(key)).json();
  assert.ok(before);
  const earlier=await chat(key,before,follow);
  assert.match(earlier.headers.get("content-type"),/^application\/json/);
  await earlier.json();
  for(let i=0;i<3;i++){
    const next=await frames(t,await chat(key,null,follow));
    assert.equal((await next()).page.messages.length,32);
  }
  const ordinary=await chat(key,null,follow);
  assert.match(ordinary.headers.get("content-type"),/^application\/json/);
  assert.equal((await ordinary.json()).messages.length,32);
});

test("a T3 file at rest stays immutable and uses the ordinary history response",async t=>{
  const {root,chat,folder}=await fixture(t);
  const {chatKey}=await root(), files=readdirSync(folder);
  const res=await chat(chatKey,null,follow);
  assert.match(res.headers.get("content-type"),/^application\/json/);
  await res.json();
  assert.deepEqual(readdirSync(folder),files);
});

test("an append that no longer fits the page retires the oldest row and hands it to the correct cursor",async t=>{
  const {key,msg,chat,change}=await writing(t);
  for (let i=0;i<4;i++) msg(main,"old"+i,i-4,"assistant","X".repeat(19_990)+i);
  const next=await frames(t,await chat(key,null,follow));
  const first=(await next()).page;
  assert.equal(first.before,null);
  assert.equal(first.messages.length,6);
  change("El sábado "+"abre ".repeat(10));
  const {page}=await next();
  assert.deepEqual(page,await (await chat(key)).json());
  assert.equal(page.messages.length,5);
  assert.ok(page.before);
  const prior=await (await chat(key,page.before)).json();
  assert.deepEqual(prior.messages,[first.messages[0]]);
  change("El sábado "+"abre ".repeat(10)+"a las 9");
  assert.equal((await next()).add,"a las 9");
});

test("a full window of 96 hidden rows can still page back without skipping the first visible message",async t=>{
  const {key,msg,chat}=await writing(t);
  for (let i=0;i<96;i++) msg(main,"secret"+i,10+i,"assistant","hidden",{visibility:"hidden"});
  const empty=await (await chat(key)).json();
  assert.deepEqual(empty.messages,[]);
  assert.ok(empty.before);
  const visible=await (await chat(key, empty.before)).json();
  assert.deepEqual(visible.messages.map(m=>m.text),["¿Qué hora pone?","El sábado"]);
  assert.equal(visible.before,null);
});

test("an older message becoming private in the same commit as an append never survives in the live page",async t=>{
  const {chat,key,db,change}=await writing(t);
  const next=await frames(t,await chat(key,null,follow));
  const first=(await next()).page;
  assert.equal(first.messages.length,2);
  db.exec("BEGIN");
  db.prepare("UPDATE "+P+"messages SET payload_json=json_set(payload_json,'$.visibility','hidden') WHERE thread_id=? AND message_id=?").run(main,"q");
  change("El sábado a las 9");
  db.exec("COMMIT");
  const frame=await next();
  assert.ok(frame.page,"a suffix would leave withdrawn content on screen");
  assert.deepEqual(frame.page,await (await chat(key)).json());
  assert.deepEqual(frame.page.messages.map(m=>m.text),["El sábado a las 9"]);
});

test("an unanswered turn and a queued prompt each bind the inbox to the visible tail, including an empty chat",async t=>{
  const {root,chat,msg,insert,db,env}=await fixture(t);
  db.exec("PRAGMA journal_mode=WAL");
  let now=env.now();
  env.now=()=>now;
  const empty=await root();
  assert.equal(empty.chatTail,null);
  msg(main,"visible",1,"user","Prueba");
  msg(main,"private",2,"assistant","Nota",{visibility:"hidden"});
  now+=3000;
  const s=await root();
  const a=await (await chat(s.chatKey)).json();
  assert.equal(a.messages.at(-1).role,"user");
  assert.equal(s.chatTail,a.messages.at(-1).id);
  insert(P+"runs",main,"r2",2,"queued",at(9),null,plain("later"));
  msg(main,"later",10,"user","Nueva petición",{},"r2");
  now+=3000;
  const q=await root(), b=await (await chat(q.chatKey)).json();
  assert.equal(q.chatTail,b.messages.at(-1).id);
  assert.notEqual(q.chatTail,s.chatTail);
});
