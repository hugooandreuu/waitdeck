import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// Synthetic T3 v2 records. No profile, DNS, subprocess or live endpoint.
const root = new URL("../docs/connect/", import.meta.url);
const url = "https://studio.demo.ts.net";
const pair = url + "/#token=EXAMPLE23456";
const read = "orchestration:read", operate = "orchestration:operate";
const when = "2026-12-30T12:00:00.000Z";
const id = "11111111-2222-4333-8444-555555555555";
function mock() {
  const calls = [], writes = [], reserved = new Set();
  const project = {id:"p", title:"Café Norte", deletedAt:null, archivedAt:null};
  const item = {id:"item", messageId:"last", type:"assistant_message", threadId:id, runId:"run",
    status:"completed", text:"¿Publico el horario?", streaming:false};
  const row = {position:4, visibility:"local", sourceThreadId:id, sourceItemId:item.id, item};
  const thread = {id, title:"Cartel", projectId:"p", createdAt:when, updatedAt:when, branch:"main",
    providerInstanceId:"test", modelSelection:{model:"example"}, runtimeMode:"approval-required", interactionMode:"default",
    archivedAt:null, deletedAt:null, settledAt:null, pendingRuntimeRequest:null, latestRunId:"run", activeRunId:null,
    status:"completed", lineage:{rootThreadId:id, parentThreadId:null, relationshipToParent:null},
    latestVisibleMessage:{id:"last", text:item.text, role:"assistant", updatedAt:when}};
  const shell = {schemaVersion:2, snapshotSequence:42, eventLogId:"events", threads:[thread], projects:[project]};
  const projection = {thread:{...thread}, messages:[], runs:[{id:"run",status:"completed",threadId:id,ordinal:1}],
    runtimeRequests:[],visibleTurnItems:[row]};
  const world = {url, calls, writes, thread, item, row, shell, project, projection,
    detail:{projection, snapshotSequence:42, eventLogId:"events",hasMoreHistory:false}, live:true};
  const fetch = async (target, options) => {
    const {pathname, origin, search} = new URL(target);
    calls.push({pathname,origin,search,options});
    if (origin !== url || world.fail === pathname) throw new Error("offline");
    if (world.revoked && pathname.startsWith("/api/")) return Response.json({}, {status:401});
    let data;
    if (pathname === "/.well-known/t3/environment") data = {environmentId:"work", label:"Estudio", orchestrationProtocolVersion:world.protocol ?? 2};
    else if (pathname === "/oauth/token") {
      world.scopes = world.scope ?? options.body.get("scope");
      data = {access_token:"test-only",token_type:"Bearer",expires_in:1000,scope:world.scopes};
    } else if (pathname === "/api/auth/session") data = {authenticated:true, permissions:(world.permissions ?? world.scopes).split(" ")};
    else if (pathname === "/api/orchestration/shell") data = shell;
    else if (pathname === "/api/orchestration/threads/"+id+"/bounded") data = world.detail;
    else if (pathname === "/api/auth/websocket-ticket/rpc") data = {ticket:"short-ticket",expiresAt:new Date(Date.now()+30000).toISOString()};
    else throw new Error("unknown request");
    return Response.json(data);
  };
  class Socket {
    constructor(address) {world.socket=this;world.address = String(address);this.readyState=1;queueMicrotask(() => this.onopen?.());}
    send(data) {
      const rpc = JSON.parse(data);
      if(rpc._tag==="Ack") return world.acked=rpc.requestId;
      if(rpc.tag==="orchestration.subscribeThread")return world.subscribed(rpc);
      writes.push(rpc);
      if (world.lost) return queueMicrotask(() => this.onclose?.());
      if (world.echo !== false) {
        const {messageId,text} = rpc.payload;
        projection.visibleTurnItems.push({position:5,visibility:"local",sourceThreadId:id,
          item:{type:"user_message",threadId:id,messageId,createdBy:"user",text,runId:"next"}});
        world.detail.snapshotSequence++;
      }
      queueMicrotask(() => this.onmessage?.({data:JSON.stringify({_tag:"Exit",requestId:rpc.id,
        exit:{_tag:"Success",value:{sequence:43}}})}));
    }
    close(){this.readyState=3;}
  }
  const context = {URL, URLSearchParams, fetch, WebSocket:Socket, crypto, AbortController, AbortSignal,
    Date:class extends Date {static now(){return Date.now()+(world.offset||0);}},
    TextEncoder, TextDecoder, setTimeout, clearTimeout, DOMException};
  vm.runInNewContext(readFileSync(fileURLToPath(new URL("client.js",root)), "utf8"), context);
  world.client = context.WaitdeckT3;
  world.reserve = async key => { if(reserved.has(key)) return false; reserved.add(key); return () => reserved.delete(key); };
  world.open = async (write=true) => {
    const client = await world.client.connect(pair, {write, reserve:world.reserve});
    const {threads} = await client.list();
    const chat = await client.chat(threads[0]);
    return {client, chat};
  };
  return world;
}

test("a one-use direct, hosted or app link names one server and never puts the code in its address", () => {
  const {client} = mock();
  for (const link of [pair, "https://app.t3.codes/pair?host="+encodeURIComponent(url)+"#token=EXAMPLE23456",
    "t3code://pair?pairingUrl="+encodeURIComponent(pair)]) {
    assert.equal(client.destination(link),url);
  }
  assert.equal(client.destination("http://127.0.0.1:4141/#token=EXAMPLE23456"),"http://127.0.0.1:4141");
  for (const text of ["",url,"https://a.example/#token=no",url+"/#token=a&token=b",pair+"&host=bad",
    "https://person@studio.demo.ts.net/#token=a","http://192.168.1.1:8080/#token=a",url+"/redirect#token=a",
    "https://studio.demo.ts.net.phish.invalid/#token=test","https://app.t3.codes/?host=https://other.example#token=a"]) {
    assert.throws(() => client.destination(text),{code:"link"});
  }
});

test("read by default, verified minimal permissions, no ambient credentials or redirects", async () => {
  const w = mock(), {client,chat} = await w.open(false);
  assert.equal(chat.messages[0].text,w.item.text);
  assert.equal(client.write,false);
  assert.throws(() => client.prepare(chat,"OK"),{code:"read"});
  for(const entry of w.calls) {
    const {options,pathname,origin,search} = entry;
    assert.equal(origin,url); assert.doesNotMatch(search,/EXAMPLE|test-only/);
    assert.equal(options.credentials,"omit"); assert.equal(options.redirect,"error");
    assert.equal(options.referrerPolicy,"no-referrer"); assert.equal(options.cache,"no-store");
    if(pathname === "/oauth/token") {
      assert.equal(options.body.get("scope"),read); assert.equal(options.body.get("subject_token"),"EXAMPLE23456");
    } else if (pathname.startsWith("/api/")) assert.equal(options.headers.Authorization,"Bearer test-only");
    if(pathname.startsWith("/api/orchestration/")) assert.equal(options.headers["x-t3-orchestration-protocol"],"2");
  }
  assert.equal(w.writes.length,0);
  assert.doesNotMatch(JSON.stringify({client,chat}),/EXAMPLE|test-only/);
  client.close();
  await assert.rejects(client.list(),{code:"closed"});
});

test("v2 shell intentionally omits the latest message, detail still permits a reviewed reply", async () => {
  for (const compact of [false,true]) {
    const w=mock();
    w.thread.latestVisibleMessage=null;
    delete w.projection.thread.latestVisibleMessage;
    w.item.phase="final_answer";
    const text=w.item.text;
    if(compact) {
      w.projection.messages.push({id:w.item.messageId,threadId:id,runId:"run",role:"assistant",text,streaming:false});
      w.item.text=""; w.item.textOmitted=true;
    }
    const {client,chat}=await w.open();
    assert.equal(chat.ready,true); assert.equal(chat.messages[0].text,text);
    const draft=client.prepare(chat,"Comprobado");
    w.item.messageId="other";
    await assert.rejects(client.confirm(draft),{code:"changed"});
    w.item.messageId="last";
    const after=await client.chat((await client.list()).threads[0]);
    assert.equal(await client.confirm(client.prepare(after,"Conservo mi texto")),"confirmed");
    assert.equal(w.writes.length,1);
  }
});

test("an intermediate, missing or hidden newer answer is never passed over to enable a previous one", async () => {
  for (const change of [
    w=>w.item.phase="commentary", w=>w.item.phase="partial_answer",w=>w.item.delivery="async",
    w=>w.thread.latestRunPermissionDenied=true, w=>w.thread.latestRunBackgroundWake=true,
    w=>w.projection.visibleTurnItems.push({...w.row,position:5,item:{...w.item,messageId:"next",textOmitted:true}}),
    w=>w.projection.turnItems=[{type:"user_message",threadId:id,status:"pending",inputIntent:"steer"}],
    w=>w.projection.turnItems=[{type:"run_interrupt_request",runId:"run",threadId:id,status:"completed"}],
    w=>w.projection.turnItems=[{type:"user_message",threadId:id,status:"pending",inputIntent:"promoted_queued_to_steer"}],
    w=>w.projection.visibleTurnItems.push({...w.row,item:{...w.item,type:"user_message",status:"pending",notification:{}}}),
  ]) {
    const w=mock(); change(w);
    const {chat}=await w.open();
    assert.equal(chat.ready,false,change.toString());
  }
});

test("the position of local messages must corroborate their order at review and again before dispatch", async () => {
  for (const position of [5,4,undefined,-1,3.5,"3"]) {
    const w=mock();
    w.thread.latestVisibleMessage=null;
    const {client,chat}=await w.open();
    const draft=client.prepare(chat,"Comprobado");
    const user={...w.row,position,sourceItemId:"earlier",item:{...w.item,id:"earlier",messageId:"mine",
      type:"user_message",createdBy:"user",text:"Mi respuesta"}};
    w.projection.visibleTurnItems.unshift(user);
    w.detail.snapshotSequence++;
    await assert.rejects(client.confirm(draft),{code:"changed"},String(position));
    assert.equal(w.writes.length,0);
    const uncertain=await client.chat((await client.list()).threads[0]);
    assert.equal(uncertain.ready,false);
    assert.throws(()=>client.prepare(uncertain,"No se puede confirmar"),{code:"changed"});
  }
  const w=mock();
  w.thread.latestVisibleMessage=null;
  w.projection.visibleTurnItems.unshift({...w.row,position:0,sourceItemId:"first",item:{
    ...w.item,id:"first",messageId:"mine",type:"user_message",createdBy:"user",text:"Pregunta inicial"}});
  const {client,chat}=await w.open();
  assert.equal(await client.confirm(client.prepare(chat,"En el turno correcto")),"confirmed");
  assert.equal(w.writes.length,1);
});

test("new work and changed permissions while the browser is waiting for storage cancel the send", async () => {
  for (const change of [
    w=>w.projection.runs.push({id:"next",threadId:id,status:"queued"}),
    w=>w.thread.runtimeMode=w.projection.thread.runtimeMode="full-access",
    w=>w.permissions=read,
  ]) {
    const w=mock(), reserve=w.reserve;
    w.reserve=async key=>{change(w);return reserve(key);};
    const {client,chat}=await w.open();
    await assert.rejects(client.confirm(client.prepare(chat,"OK")),undefined,change.toString());
    assert.equal(w.writes.length,0);
  }
});

test("re-read the latest run, actual model, tools and account before sending", async () => {
  for (const change of [
    w=>w.thread.toolOverrides=w.projection.thread.toolOverrides={skills:["unreviewed"]},
    w=>w.thread.activeProviderThreadId=w.projection.thread.activeProviderThreadId="newsession",
    w=>w.thread.modelSelection.instanceId="other",
    w=>w.projection.thread.rollbackRequestId="rollback",
    w=>w.projection.runs[0].permissionDenied=true,
    w=>w.projection.runs.push({id:"next",threadId:id,ordinal:2,status:"completed"}),
    w=>w.projection.runs.push({id:"dup",threadId:id,ordinal:1,status:"completed"}),
    w=>w.projection.turnItems=[{threadId:id,type:"subagent",status:"running",runId:"run"}],
    w=>w.projection.providerThreads=[{id:"current",pendingBackgroundTasks:[{kind:"subagent",taskId:"a"}]}],
    w=>w.projection.turnItems=[{threadId:id,type:"notification",source:{kind:"system",launchedThreadId:"worker"},status:"pending"}],
  ]) {
    const w=mock(), {client,chat}=await w.open();
    const draft=client.prepare(chat,"OK");
    change(w);
    await assert.rejects(client.confirm(draft),undefined,change.toString());
    assert.equal(w.writes.length,0);
  }
});

test("a private network address never receives a token, local routing needs a separate opt-in",async () => {
  const {client}=mock();
  for(const ip of ["192.168.10.17","10.21.8.9","172.31.0.4"]){
    const lan="http://"+ip+":8234/pair#token=EXAMPLE";
    assert.throws(()=>client.destination(lan),{code:"link"});
    assert.equal(client.localOption(lan).from,"http://"+ip+":8234");
    assert.equal(client.destination(lan,true),"http://127.0.0.1:8234");
  }
  for(const ip of ["1.2.3.4","172.32.0.4","user@192.168.1.1","0.0.0.0","10.0.0.1.bad.invalid","[::1]"]) {
    assert.throws(()=>client.destination("http://"+ip+":8080/pair#token=key",true),{code:"link"});
  }
  assert.throws(()=>client.destination("https://foo.ts.net:9999/pair#token=k"),{code:"link"});
  assert.throws(()=>client.destination(pair,true),{code:"link"});
  assert.equal(client.localOption(pair),null);
});

test("the shell cursor is global while /bounded uses the selected thread's own cursor", async () => {
  const w=mock();
  w.shell.snapshotSequence=92073;
  w.thread.latestVisibleMessage=null;
  const {client,chat}=await w.open();
  assert.equal(chat.ready,true);
  w.shell.snapshotSequence++;
  assert.equal(await client.confirm(client.prepare(chat,"El hilo con menos actividad")),"confirmed");
  assert.equal(w.writes.length,1);
  const row=(await client.list()).threads[0];
  w.detail.snapshotSequence=41;
  await assert.rejects(client.chat(row),{code:"changed"});
});

test("follow only the selected streaming assistant message, never a tool, another chat or a second answer", async () => {
  const w=mock();
  w.thread.status=w.projection.runs[0].status=w.item.status="running";
  w.thread.activeRunId="run";
  w.thread.latestVisibleMessage=null;
  w.item.text="Hola"; w.item.streaming=true;
  const {client,chat}=await w.open(false);
  const updates=[],stop=new AbortController();
  const opened=new Promise(resolve=>w.subscribed=resolve);
  const running=client.follow(chat,stop.signal,t=>updates.push(t));
  const rpc=await opened;
  assert.equal(rpc.payload.threadId,id); assert.equal(rpc.payload.afterSequence,42);
  assert.equal(rpc.payload.eventLogId,"events"); assert.equal(rpc.payload.acceptTextDeltas,true);
  const send=(...values)=>w.socket.onmessage({data:JSON.stringify({_tag:"Chunk",requestId:rpc.id,values})});
  const delta={kind:"text-delta",sequence:43,target:"message",id:"last",offset:4,chunk:" 👋"};
  // When the log matches the request T3 omits its id and waits for an Ack.
  send({kind:"synchronized"});
  assert.equal(w.acked,rpc.id);
  send(delta,delta);
  const event={kind:"event",sequence:46,event:{type:"message.updated",threadId:id,payload:{
    id:"last",threadId:id,runId:"run",text:"Hola 👋 desde T3",streaming:true,role:"assistant"}}};
  send({...delta,sequence:44,target:"turn-item",id:"private-reasoning",chunk:"hidden"},
    {...delta,sequence:45,id:"other",chunk:"wrong"},event);
  assert.deepEqual(updates,["Hola 👋","Hola 👋 desde T3"]);
  assert.equal(w.acked,rpc.id);
  assert.throws(()=>client.prepare(chat,"OK"),{code:"read"});
  send({...event,sequence:47,event:{...event.event,threadId:"another"}});
  await running;
  assert.equal(w.socket.readyState,3);
  send({...delta,sequence:48,offset:16,chunk:"hidden"});
  assert.equal(updates.length,2);
  assert.equal(w.writes.length,0);
});

test("separating the selected thread closes live updates, and malformed offsets force an ordinary refresh",async()=>{
  for (const reason of ["cancel","missing","logout","wrong-log"]) {
    const w=mock();
    w.thread.status=w.projection.runs[0].status=w.item.status="running";
    w.thread.activeRunId="run";w.item.streaming=true;
    const {client,chat}=await w.open();
    const stop=new AbortController(), updates=[];
    const opened=new Promise(resolve=>w.subscribed=resolve);
    const running=client.follow(chat,stop.signal,text=>updates.push(text));
    const rpc=await opened;
    if(reason==="cancel") stop.abort();
    else if(reason==="logout") client.close();
    else if(reason==="wrong-log") w.socket.onmessage({data:JSON.stringify({_tag:"Chunk",requestId:rpc.id,
      values:[{kind:"synchronized",eventLogId:"replaced"}]})});
    else w.socket.onmessage({data:JSON.stringify({_tag:"Chunk",requestId:rpc.id,values:[
      {kind:"text-delta",sequence:45,id:"last",offset:100000,target:"message",chunk:"wrong"}]})});
    await running;
    assert.equal(w.socket.readyState,3); assert.equal(w.writes.length,0); assert.deepEqual(updates,[]);
  }
});

async function watching() {
  const w = mock();
  w.thread.status = w.projection.runs[0].status = w.item.status = "running";
  w.thread.activeRunId = "run";
  w.item.text = "Hi";
  w.item.streaming = true;
  const {client,chat} = await w.open(false);
  const updates = [], stop = new AbortController();
  const opened = new Promise(resolve => w.subscribed = resolve);
  const running = client.follow(chat,stop.signal,t => updates.push(t));
  const rpc = await opened;
  const send = (...values) => w.socket.onmessage({data:JSON.stringify({_tag:"Chunk",requestId:rpc.id,values})});
  const delta = {kind:"text-delta",sequence:43,target:"message",id:"last",mirrorItemId:"item",offset:2,chunk:"!"};
  return {w,client,chat,stop,running,send,updates,delta};
}

test("a delayed HTTP response cannot erase newer live text, and a delayed socket cannot overwrite a newer HTTP snapshot",async()=>{
  const {w,client,chat,stop,running,send,updates,delta}=await watching();
  send(delta);
  assert.deepEqual(updates,["Hi!"]);
  await assert.rejects(client.chat(chat.row),{code:"behind"});
  w.detail.snapshotSequence=50;
  w.item.text="Hi! 50";
  const latest=await client.chat(chat.row);
  assert.equal(latest.messages.at(-1).text,"Hi! 50");
  send({...delta,sequence:45,offset:3,chunk:" 45"},{...delta,sequence:51,offset:6,chunk:" ..."});
  assert.deepEqual(updates,["Hi!"]);
  stop.abort();
  await running;
});

test("a live chunk with conflicting identifiers never reaches the displayed conversation",async()=>{
  for(const field of ["threadId","runId","eventLogId"]){
    const {w,stop,running,send,updates,delta}=await watching();
    send({...delta,threadId:id,runId:"run",eventLogId:"events"});
    assert.deepEqual(updates,["Hi!"]);
    send({...delta,sequence:44,offset:3,chunk:" hidden",[field]:"different"});
    assert.deepEqual(updates,["Hi!"],field);
    assert.equal(w.socket.readyState,3);
    stop.abort();
    await running;
  }
});

test("a mismatched mirror and hidden workflow, compaction or notification bodies never reach live text",async()=>{
  for (const type of ["mirror","workflowScript","idleCompaction","notification"]) {
    const {w,stop,running,send,updates,delta}=await watching();
    send(type==="mirror" ? {...delta,mirrorItemId:"another"} :
      {kind:"event",sequence:43,event:{type:"message.updated",threadId:id,payload:{
        id:"last",threadId:id,runId:"run",text:"hidden",role:"assistant",streaming:true,[type]:true}}});
    assert.deepEqual(updates,[],type);
    assert.equal(w.socket.readyState,3);
    stop.abort();
    await running;
  }
});

test("one explicit confirmation of the reviewed text, one result verified against T3 history", async () => {
  const w = mock(), {client,chat} = await w.open();
  const draft = client.prepare(chat,"Sí, solo en español.");
  assert.equal(w.writes.length,0);
  const pending = client.confirm(draft);
  await assert.rejects(client.confirm(draft));
  assert.equal(await pending,"confirmed");
  assert.equal(w.writes.length,1);
  const rpc=w.writes[0], msg=rpc.payload, socket=new URL(w.address);
  assert.equal(socket.origin,"wss://studio.demo.ts.net"); assert.equal(socket.pathname,"/ws");
  assert.equal(socket.searchParams.get("wsTicket"),"short-ticket"); assert.equal(socket.searchParams.get("orchestrationProtocol"),"2");
  assert.equal(rpc.tag,"orchestration.dispatchCommand"); assert.equal(rpc._tag,"Request");
  assert.equal(msg.type,"message.dispatch"); assert.equal(msg.threadId,id);
  assert.equal(msg.text,"Sí, solo en español."); assert.equal(msg.dispatchMode.type,"start_immediately");
  assert.equal(msg.createdBy,"user"); assert.equal(msg.creationSource,"web");
  assert.equal(msg.attachments.length,0); assert.equal(msg.modelSelection,undefined);
  assert.doesNotMatch(w.address,/EXAMPLE|test-only/); client.close();
});

test("incompatible host, unexpected scopes, expired or downgraded access never get a write", async () => {
  const other = mock(); other.protocol=1;
  await assert.rejects(other.open(),{code:"format"});
  assert.equal(other.calls.length,1);
  for (const scope of [read+" terminal:read", operate,"filesystem:write",""]) {
    const w=mock(); w.scope=scope;
    await assert.rejects(w.open(false),{code:"access"});
    assert.equal(w.calls.length,2);
  }
  const viewer=mock(); viewer.scope=read;
  const {client,chat}=await viewer.open();
  assert.equal(client.write,false); assert.equal(chat.ready,false);
  for(const key of ["revoked","permissions"]) {
    const w=mock(), {client,chat}=await w.open();
    w[key]=key==="revoked" ? true : read;
    await assert.rejects(client.confirm(client.prepare(chat,"OK")),{code:"access"});
    assert.equal(w.writes.length,0);
    assert.ok(!w.address);
  }
});

test("only current, complete, explicitly local, ordinary conversation turns can accept replies", async () => {
  for (const change of [
    w => w.thread.activeRunId="next", w => w.thread.runningSubagentCount=1, w => w.thread.pendingRuntimeRequest={id:"permission"},
    w => w.thread.pendingBackgroundTasks=[{}],w => w.thread.status="running", w => w.thread.handoffBlocked=true,
    w => w.thread.lineage.relationshipToParent="subagent", w => w.thread.settledAt=when, w => w.thread.delegatedFrom={},
    w => w.projection.runs.push({id:"next",status:"queued"}),w => w.projection.runtimeRequests.push({status:"pending"}),
    w => w.item.streaming=true, w => w.item.status="running", w => w.item.runId="stale",
    w => w.thread.latestVisibleMessage.role="user", w => w.thread.latestVisibleMessage.text="different",
    w => w.row.visibility="inherited", w => w.row.sourceThreadId="elsewhere",w => w.item.threadId="elsewhere",
    w => w.thread.modelSelection.model=null,w => w.thread.runtimeMode="unknown",
  ]) {
    const w=mock(); change(w);
    w.projection.thread.runtimeMode = w.thread.runtimeMode;
    const {client,chat}=await w.open();
    assert.equal(chat.ready,false,change.toString());
    assert.throws(() => client.prepare(chat,"ok"),{code:"changed"});
    assert.equal(w.writes.length,0);
  }
});

test("stale confirmation and same title in another project never redirect a reply", async () => {
  for (const change of [
    w => w.thread.title="Otro", w => w.thread.projectId="p2", w => w.thread.updatedAt="later",
    w => w.thread.providerInstanceId="other", w => w.thread.modelSelection.model="other",
    w => w.thread.runtimeMode="full-access", w => w.thread.latestRunId="new",w => w.thread.latestVisibleMessage.id="new",
    w => w.thread.archivedAt=when, w => w.shell.threads=[],w => w.project.title="Café Centro", w => w.item.text="changed",
    w => w.detail.eventLogId="new", w => w.projection.thread.id="other", w => w.projection.thread.projectId="p2",
    w => w.thread.pendingRuntimeRequest={id:"pending"},w => w.projection.runs.push({id:"next",status:"starting"}),
    w => w.shell.threads.push({...w.thread}), w => w.shell.projects.push({...w.project}),
    w => w.shell.snapshotSequence=39, w => w.detail.snapshotSequence=39,
  ]) {
    const w=mock(), {client,chat}=await w.open();
    const draft=client.prepare(chat,"Vale");
    w.shell.projects.push({...w.project,id:"p2"});
    change(w);
    await assert.rejects(client.confirm(draft), undefined, change.toString());
    assert.equal(w.writes.length,0,change.toString());
  }
});

test("cancelling, a paused tab, cross-client confirmation, empty or overlong text cannot dispatch", async () => {
  const w=mock(), {client,chat}=await w.open();
  const second=await w.open();
  for(const t of [" ","\0","a".repeat(20001)]) assert.throws(()=>client.prepare(chat,t),{code:"text"});
  const draft=client.prepare(chat,"a".repeat(20000));
  await assert.rejects(second.client.confirm(draft),{code:"changed"});
  await assert.rejects(client.confirm({...draft,text:"different"}),{code:"changed"});
  client.cancel(draft);
  await assert.rejects(client.confirm(draft),{code:"changed"});
  const pause=new AbortController(); pause.abort();
  await assert.rejects(client.confirm(client.prepare(chat,"cancelada"),pause.signal));
  assert.equal(w.writes.length,0);
});

test("old reviews expire after a minute, even while the reservation is pending", async () => {
  const w=mock();
  w.reserve=async()=>{w.offset=60001;return true;};
  const {client,chat}=await w.open();
  await assert.rejects(client.confirm(client.prepare(chat,"OK")),{code:"changed"});
  assert.equal(w.writes.length,0);
});

test("if a reply or socket receipt goes missing, a new tab cannot resend", async () => {
  for(const state of ["lost","no-echo"]) {
    const w=mock();w.echo=false; w.lost=state==="lost";
    const {client,chat}=await w.open();
    await assert.rejects(client.confirm(client.prepare(chat,"A")),{code:"uncertain"});
    const other=await w.open();
    await assert.rejects(other.client.confirm(other.client.prepare(other.chat,"B")),{code:"duplicate"});
    assert.equal(w.writes.length,1);
  }
});

test("concurrent clients can authorize just one command per turn, with no draft or key in storage", async () => {
  const w=mock();w.echo=false;
  const keys=[];const reserve=w.reserve;w.reserve=key=>{keys.push(key);return reserve(key);};
  const pair=await Promise.all([w.open(),w.open()]);
  const results=await Promise.allSettled(pair.map(({client,chat},i)=>client.confirm(client.prepare(chat,"DRAFT "+i))));
  assert.deepEqual(results.map(r=>r.reason.code).sort(),["duplicate","uncertain"]);
  assert.equal(w.writes.length,1);
  assert.equal(keys[0],keys[1]);assert.match(keys[0],/^waitdeck-web-[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(keys),/EXAMPLE|test-only|Cartel|DRAFT|studio|Café/);
});

test("a transport outage is not an implicit authorization to retry or bypass review", async () => {
  const w=mock(), {client,chat}=await w.open();
  w.fail="/api/orchestration/shell";
  const draft=client.prepare(chat,"A");
  await assert.rejects(client.confirm(draft),{code:"offline"});
  w.fail=null;
  await assert.rejects(client.confirm(draft),{code:"changed"});
  assert.equal(w.writes.length,0);
});
