// Real page scripts with a fake loopback endpoint. No account or real messages.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, settle } from "./helpers/page.js";
import { buildState } from "../src/state.js";
import { demoWorkspace } from "../src/demo.js";

const time = Date.now(), at = new Date(time).toISOString();
const main = "t3:checkout", other = "t3:gallery-keys", kid = "t3:checkout-review";
const message = (id,text,role="assistant") => ({id,role,at,text});
const thread = (key, messages, before=null) => ({json:{key,messages,before},headers:{ETag:'"stamp"'}});
const id = value => value.padEnd(24,"_");
async function setup({demo=false, readOnly=false, source}={}) {
  const rows = demoWorkspace(time).filter(s=>[main,kid,"t3:sessions"].includes(s.id));
  rows.push({...rows[0],id:other,nativeId:"gallery-keys",title:"Gallery",lastText:"Can I use the gallery?",since:at});
  const w = { reads:[],run:"session",rows,write:!readOnly };
  w.state = () => {
    const s = buildState({sessions:w.rows,adapters:[{id:"t3",name:"T3 Code",found:true}],now:time,repliesEnabled:w.write && !demo,demo,run:w.run});
    if (!demo) for (const x of s.sessions.filter(x=>x.harness==="t3")) {
      x.chatKey=id(x.nativeId+(w.suffix ?? ""));
      for (const c of x.children) c.chatKey=id(c.id.slice(3));
    }
    return s;
  };
  w.feed = source ?? ((key,h) => thread(key,[
    message("m1","¿Abrimos los domingos?","user"),message("m2","Primero lo compruebo."),
    message("m3","Sí","user"),message("m4","**Cerrado**. ¿Lo quito?")]));
  const server = (path,body,{headers,signal}) => {
    if (path === "api/state") return w.readState?.() ?? {json:w.state()};
    if (path === "api/chat") {
      const key = headers["X-Waitdeck-Chat"];
      w.reads.push({key,headers,signal});
      return w.feed(key,headers,signal);
    }
    if (path === "api/send") return {json:{result:"delivered"}};
    throw Error("Unexpected request");
  };
  w.server=server;
  w.p=openPage(demo?{demo:w.state()}:{server});
  await settle();
  return w;
}

test("the selected thread reads all four messages on demand and a normal reply keeps its exact address",async ()=>{
  const w=await setup(), {p}=w;
  assert.equal(w.reads.length,0);
  assert.ok(p.press("mapOpen",main));
  await settle();
  assert.equal(w.reads.length,1);
  assert.equal(w.reads[0].headers.Authorization,"Bearer k");
  assert.equal(w.reads[0].key,id("checkout"));
  assert.deepEqual(p.doc.body.querySelectorAll(".chat-msg").map(el=>el.dataset.role),["user","assistant","user","assistant"]);
  assert.match(p.find(".chat-scroll").textContent,/domingos.*Primero.*Sí.*Cerrado/);
  assert.equal(p.find(".chat-msg strong").textContent,"Cerrado");
  assert.equal(p.doc.body.querySelectorAll(".reply textarea").length,1);
  assert.equal(p.sent().length,0);
  p.type(".reply textarea","Solo el domingo");
  p.key("Enter",{shiftKey:true});
  p.key("Enter",{isComposing:true});
  assert.equal(p.sent().length,0);
  await p.poll();
  assert.equal(p.doc.activeElement,p.find(".reply textarea"));
  assert.equal(p.find(".reply textarea").value,"Solo el domingo");
  p.key("Enter"); p.key("Enter",{repeat:true}); await settle();
  assert.equal(p.sent().length,1);
  const post=p.sent()[0];
  assert.deepEqual([post.id,post.rev,post.text],[main,w.state().sessions.find(s=>s.id===main).rev,"Solo el domingo"]);
  assert.ok(!JSON.stringify([...p.session.map]).includes("domingos"));
});

test("chat switching is scoped and late responses cannot leak into a duplicate name or replace its draft",async ()=>{
  let resolve;
  const w=await setup({source:key=>key===id("checkout")?new Promise(r=>resolve=r):thread(key,[message("other","Only the gallery")])}), {p}=w;
  w.rows=w.rows.map(s=>s.id===other?{...s,title:"Checkout: Apple Pay",queued:false,queueHeld:false,state:"done",reply:"now"}:s);
  await p.poll();
  assert.ok(p.press("mapOpen",main)); await settle();
  assert.ok(!p.act("chatSwitch","t3:sessions"),"a different project");
  assert.ok(p.press("chatSwitch",other)); await settle();
  assert.equal(w.reads[0].signal.aborted,true);
  assert.ok(p.type(".reply textarea","Only here"));
  resolve(thread(id("checkout"),[message("wrong","Wrong destination")])); await settle();
  assert.doesNotMatch(p.text(),/Wrong destination/);
  assert.match(p.find(".chat-scroll").textContent,/Only the gallery/);
  assert.equal(p.find(".reply textarea").value,"Only here");
  w.feed=key=>thread(key,[message("a","Other thread")]);
  p.press("chatSwitch",main);await settle();
  assert.equal(p.find(".reply textarea").value,"");
  p.press("chatSwitch",other);await settle();
  assert.equal(p.find(".reply textarea").value,"Only here");
  assert.equal(p.sent().length,0);
});

test("a native subagent opens for reading only and its removal never arms the parent's editor",async ()=>{
  const w=await setup({source:key=>thread(key,[message("a",key===id("checkout")?"Parent":"Review only")])}), {p}=w;
  p.press("layout","agents");
  assert.ok(p.press("chatChild",kid)); await settle();
  assert.match(p.find(".chat-scroll").textContent,/Review only/);
  assert.ok(!p.find(".reply") && !p.act("round") && !p.act("inboxAnswer") && !p.act("workerFor"));
  p.key("a"); p.key("r");
  assert.ok(!p.find(".q") && !p.find(".reply textarea"));
  w.rows=w.rows.filter(s=>s.id!==kid);
  await p.poll();
  assert.doesNotMatch(p.text(),/Review only/);
  assert.ok(!p.find(".reply textarea"));
  assert.ok(p.press("chatParent")); await settle();
  assert.match(p.find(".chat-scroll").textContent,/Parent/);
  assert.ok(p.find(".reply textarea"));
  assert.equal(p.sent().length,0);
});

test("an older page needs a click, keeps the reading position separate from replies and returns to a fresh tail",async ()=>{
  let title="Latest";
  const w=await setup({source:(key,h)=>h["X-Waitdeck-Before"]?
    thread(key,[message("old","First message")]):thread(key,[message("new",title)],"42.boundary")}),{p}=w;
  p.press("mapOpen",main);await settle();
  assert.ok(p.type(".reply textarea","A draft"));
  assert.ok(p.press("chatOlder"));await settle();
  assert.equal(w.reads.at(-1).headers["X-Waitdeck-Before"],"42.boundary");
  assert.match(p.find(".chat-scroll").textContent,/First message/);
  assert.ok(!p.find(".reply .send"));
  title="Latest revision";
  assert.ok(p.press("chatLatest")); await settle();
  assert.match(p.find(".chat-scroll").textContent,/Latest revision/);
  assert.equal(p.find(".reply textarea").value,"A draft");
  assert.equal(p.sent().length,0);
});

test("a failed read, a stale page and a wrong key never fall back to another transcript",async ()=>{
  const w=await setup(), {p}=w;
  p.press("mapOpen",main);await settle();
  w.feed=()=>({status:304});
  await p.poll();
  assert.equal(w.reads.at(-1).headers["If-None-Match"],'"stamp"');
  assert.match(p.find(".chat-scroll").textContent,/domingos/);
  w.feed=()=>thread("other",[message("a","Foreign")]);
  await p.poll();
  assert.doesNotMatch(p.text(),/Foreign|domingos/);
  assert.ok(!p.find(".reply textarea"));
  w.feed=()=>({status:409});
  p.press("chatRetry");await settle();
  assert.ok(p.act("chatRetry") && !p.find(".reply .send"));
  w.feed=key=>thread(key,[message("a","Restored")]);
  p.press("chatRetry");await settle();
  assert.match(p.find(".chat-scroll").textContent,/Restored/);
  p.press("mapBack");
  const reads=w.reads.length;
  await p.poll();
  assert.equal(w.reads.length,reads);
});

test("no markup injection, hidden navigation storage, reply controls or command in read-only",async ()=>{
  const markup='<script>bad()</script>\n\n![img](javascript:bad)\n\n[link](https://example.invalid)';
  const {p}=await setup({readOnly:true,source:key=>thread(key,[message("a",markup)])});
  p.press("mapOpen",main); await settle();
  assert.ok(!p.find(".chat-scroll img") && !p.find(".chat-scroll script"));
  assert.match(p.find(".chat-scroll").textContent,/bad\(\)/);
  assert.equal(p.find(".chat-scroll a").getAttribute("rel"),"noopener noreferrer");
  assert.ok(!p.find(".reply textarea")&&!p.act("inboxAnswer")&&!p.act("workerFor"));
  assert.doesNotMatch(JSON.stringify([...p.session.map]),/bad\(\)|https:\/\/example/);
  assert.equal(p.sent().length,0);
});

test("an offline demo displays a conversation and a subordinate without any fetch",async ()=>{
  const {p}=await setup({demo:true});
  assert.ok(p.press("mapOpen",main));
  assert.equal(p.doc.body.querySelectorAll(".chat-msg").length,4);
  assert.ok(p.press("chatChild",kid));
  assert.match(p.find(".chat-scroll").textContent,/cancelled sheet/);
  assert.ok(!p.find(".reply textarea"));
  p.key("Escape");
  assert.equal(p.find(".card")?.dataset.id,main);
  assert.ok(p.find(".reply textarea"));
  assert.deepEqual(p.calls,[]);
});

test("a recycled ID or a restarted server requires explicitly reopening the thread",async ()=>{
  for(const field of ["run","suffix"]) {
    const w=await setup(), {p}=w;
    p.press("mapOpen",main);await settle();
    w.feed=key=>thread(key,[message("a","Reassigned project")]);
    w[field]="changed";
    await p.poll();
    assert.doesNotMatch(p.text(),/Reassigned project|domingos/);
    assert.ok(!p.find(".reply")&&!p.act("chatRetry"));
    p.key("a");
    assert.ok(!p.find(".q"));
    p.press("mapBack");
    p.press("mapOpen",main);await settle();
    assert.match(p.text(),/Reassigned project/);
  }
});

test("a new turn cannot take focus or submit the previous draft while the chat catches up",async ()=>{
  const w=await setup(), {p}=w;
  p.press("mapOpen",main);await settle();
  p.type(".reply textarea","Do not drop");
  const box=p.find(".reply textarea");
  let give;
  w.rows=w.rows.map(s=>s.id===main?{...s,lastText:"Do we use the new logo?"}:s);
  w.feed=key=>new Promise(r=>give=()=>r(thread(key,[message("a","Do we use the new logo?")])));
  await p.poll();
  assert.equal(p.find(".reply textarea")===box,true);
  assert.ok(p.find(".reply .send").hasAttribute("disabled"));
  p.key("Enter");
  assert.equal(p.sent().length,0);
  give();await settle();
  assert.equal(p.find(".reply textarea")===box,true);
  assert.equal(p.doc.activeElement,box);
  assert.equal(box.value,"Do not drop");
  assert.match(p.find(".chat-scroll").textContent,/new logo/);
});

test("when a new message arrives away from the bottom the notice survives refresh and typing",async ()=>{
  const w=await setup(),{p}=w;
  p.press("mapOpen",main);await settle();
  const el=p.find(".chat-scroll");
  Object.assign(el,{scrollHeight:1400,clientHeight:250,scrollTop:137});
  el.listeners.scroll();
  w.feed=key=>thread(key,[message("new","Still here")]);
  await p.poll();
  assert.equal(el.scrollTop,137);
  assert.ok(!p.act("chatJump").hasAttribute("hidden"));
  w.feed=()=>({status:304});
  await p.poll();
  p.type(".reply textarea","Next draft");
  assert.ok(!p.act("chatJump").hasAttribute("hidden"));
  assert.ok(p.find(".reply .send").hasAttribute("disabled"));
  p.key("Enter");
  assert.equal(p.sent().length,0);
  p.press("chatJump");
  assert.equal(el.scrollTop,1400);
  assert.ok(p.act("chatJump").hasAttribute("hidden"));
  assert.equal(p.find(".reply textarea").value,"Next draft");
});

test("a previous project's draft is recovery-only on a reused ID, including reload",async ()=>{
  for(const reload of [false,true]) {
    const w=await setup();
    let p=w.p;
    p.press("mapOpen",main);await settle();
    p.type(".reply textarea","Private to the previous folder");
    w.suffix="moved";
    if(reload) p=openPage({session:p.session,server:w.server});
    else {await p.poll();p.press("mapBack")}
    await settle();
    assert.ok(p.press("mapOpen",main));await settle();
    assert.equal(p.find(".reply textarea").value,"");
    p.type(".reply textarea","");
    p.key("Enter");
    assert.equal(p.sent().length,0);
    assert.ok(p.press("recovery"));
    assert.equal(p.find(".recovery textarea").value,"Private to the previous folder");
    assert.ok(p.find(".recovery textarea").hasAttribute("readonly"));
  }
});

test("quick replies require an exact last question, including through the round shortcut",async ()=>{
  const question="Should I send the preview today?";
  const w=await setup(), {p}=w;
  w.rows=w.rows.map(s=>s.id===main?{...s,lastText:question,asks:[]}:s);
  await p.poll();
  for(const last of [message("x","Should I print?"),{...message("x",question),cut:true},message("u",question,"user"),message("x",question)]) {
    w.feed=key=>thread(key,[message("a",question),last]);
    p.press("mapOpen",main); await settle();
    if(last.role==="assistant" && !last.cut && last.text===question) assert.ok(p.act("inboxAnswer","yes"));
    else {
      assert.ok(!p.act("inboxAnswer")&&!p.act("round"));
      p.key("a");
      assert.ok(!p.find(".q"));
    }
    p.press("mapBack");
  }
  assert.equal(p.sent().length,0);
});

test("selecting the current thread twice leaves the scroll observer attached",async ()=>{
  const w=await setup(), {p}=w;
  p.press("mapOpen",main);await settle();
  p.press("chatSwitch",main);await settle();
  const el=p.find(".chat-scroll");
  Object.assign(el,{scrollHeight:1400,clientHeight:250,scrollTop:137});
  el.listeners.scroll();
  w.feed=key=>thread(key,[message("new","Still here")]);
  await p.poll();
  assert.equal(el.scrollTop,137);
  assert.ok(!p.act("chatJump").hasAttribute("hidden"));
});

test("a round note cannot follow an identical question into a different project",async()=>{
  for (const inRound of [false,true]) {
    const question="Should I send the preview today?";
    const w=await setup({source:key=>thread(key,[message("last",question)])}),{p}=w;
    w.rows=w.rows.map(s=>s.id===main?{...s,lastText:question}:s);
    await p.poll();
    p.press("mapOpen",main);await settle();
    p.key("a");
    assert.ok(p.find("#ra"));
    p.type("#ra","Note for my previous project");
    if (!inRound) p.press("leave");
    w.suffix="new";
    await p.poll(); await settle();
    if (p.find("#ra")) p.press("leave");
    p.press("mapBack");
    p.press("mapOpen",main);await settle();
    p.key("a");
    assert.equal(p.find("#ra").value,"");
    p.press("leave"); p.press("mapBack");
    assert.ok(p.press("recovery"));
    assert.equal(p.find(".recovery textarea").value,"Note for my previous project");
    assert.equal(p.sent().length,0);
  }
});

test("restarting the reader on the same thread keeps my draft but no transient reader key",async()=>{
  const w=await setup(), orig=w.state;
  w.state=()=>{
    const s=orig();
    s.sessions.find(t=>t.id===main).chatScope="stable-opaque-address";
    return s;
  };
  await w.p.poll();
  w.p.press("mapOpen",main);await settle();
  w.p.type(".reply textarea","Only this project");
  w.suffix="new";w.run="restart";
  const p=openPage({session:w.p.session,server:w.server});
  await settle();
  p.press("mapOpen",main);await settle();
  assert.equal(p.find(".reply textarea").value,"Only this project");
  assert.doesNotMatch(p.session.getItem("waitdeck.drafts"),/checkout____/);
  assert.equal(p.sent().length,0);
});

test("scrolling back disables the latest quick reply until I return to its question",async()=>{
  const question="Should I send the preview today?";
  const w=await setup({source:key=>thread(key,[message("old","Should I delete all the photos?"),message("x",question)])});
  const {p}=w;
  w.rows=w.rows.map(s=>s.id===main?{...s,lastText:question}:s);
  await p.poll();
  p.press("mapOpen",main);await settle();
  const el=p.find(".chat-scroll");
  Object.assign(el,{scrollHeight:1400,clientHeight:250,scrollTop:137});
  el.listeners.scroll();
  assert.ok(p.act("inboxAnswer","yes").hasAttribute("disabled"));
  assert.ok(!p.act("chatJump").hasAttribute("hidden"));
  p.key("a");
  assert.ok(!p.find("#ra"));
  p.wait(600);
  p.press("inboxAnswer","yes");await settle();
  assert.equal(p.sent().length,0);
  p.press("chatJump");
  assert.ok(!p.act("inboxAnswer","yes").hasAttribute("disabled"));
  assert.equal(el.scrollTop,1400);
});

test("a stale draft matching my latest message warns about a possible duplicate without dropping text",async()=>{
  const w=await setup(), {p}=w;
  p.press("mapOpen",main);await settle();
  const text="Please print A4.";
  p.type(".reply textarea",text);
  w.rows=w.rows.map(s=>s.id===main?{...s,lastText:"Printed."}:s);
  w.feed=key=>thread(key,[message("mine",text,"user"),message("done","Printed.")]);
  await p.poll();await settle();
  assert.match(p.find(".reply").textContent,/matches your last message/i);
  assert.equal(p.find(".reply textarea").value,text);
  p.key("Enter");
  await settle();
  assert.equal(p.sent().length,0);
  p.type(".reply textarea","A3 instead.");
  assert.doesNotMatch(p.find(".reply").textContent,/matches your last message/i);
});

// Deliberately split multi-byte text across reads and put multiple records in
// one chunk. Do not visit a real thread or assume a text chunk equals a token.
const media="application/x-ndjson";
const writing=(text,id="a")=>({...message(id,text),streaming:true});
function wire() {
  let feed;
  const body=new ReadableStream({start(c){feed=c;}});
  return {
    request(key,headers,signal){
      signal.addEventListener("abort",()=>feed.error(signal.reason),{once:true});
      return {headers:{"Content-Type":media+"; charset=utf-8"},body};
    },
    send(...records){
      const bytes=new TextEncoder().encode(records.map(r=>JSON.stringify(r)+"\n").join(""));
      const i=bytes.indexOf(240)+2;
      if (i>1) feed.enqueue(bytes.slice(0,i));
      feed.enqueue(bytes.slice(i>1?i:0));
    },
    cut(){feed.error(Error("disconnected"))},
  };
}
const pageOf=(key,text,etag="t1",before=null)=>({key,etag,page:{key,before,messages:[
  message("u","¿A qué hora?","user"),writing(text)]}});
const more=(key,add,etag="t2")=>({key,etag,id:"a",add});

test("the active message grows before another state poll, keeping the draft, its focus and the previous line",async()=>{
  const io=wire(),key=id("checkout"), w=await setup({source:io.request}), {p}=w;
  io.send(pageOf(key,"Son las"));
  p.press("mapOpen",main);await settle();
  assert.equal(w.reads[0].headers.Accept,media);
  const old=p.find(".chat-msg");
  assert.ok(p.find(".chat-scroll").textContent.includes("Son las"));
  assert.equal(p.doc.body.querySelectorAll(".chat-msg").length,2);
  assert.match(p.text(),/Writing its answer/);
  p.type(".reply textarea","Voy a revisarlo.");
  const textarea=p.doc.activeElement;
  io.send(more(key," 🕘 **nue"),more(key,"ve**","t3"));await settle();
  assert.equal(p.find(".chat-msg strong").textContent,"nueve");
  assert.match(p.find(".chat-scroll").textContent,/Son las 🕘 nueve/);
  assert.equal(p.find(".chat-msg"),old);
  assert.equal(p.find(".reply textarea"),textarea);
  assert.equal(p.doc.activeElement,textarea);
  assert.equal(textarea.value,"Voy a revisarlo.");
  assert.equal(w.reads.length,1);
  assert.equal(p.calls.filter(([path])=>path==="api/state").length,1);
  assert.ok(!JSON.stringify([...p.session.map]).includes("nueve"));
  const fix=pageOf(key,"Son las diez.","final");
  delete fix.page.messages[1].streaming;
  io.send(fix);await settle();
  assert.doesNotMatch(p.find(".chat-scroll").textContent,/nueve/);
  assert.match(p.find(".chat-scroll").textContent,/diez/);
  p.key("Enter");await settle();
  assert.equal(p.sent().length,0,"the text stream alone can't authorize a new turn");
  const fresh=wire(); w.feed=fresh.request;
  fresh.send({key,etag:"final"});
  await p.poll();
  assert.equal(w.reads[1].headers["If-None-Match"],"final");
  assert.ok(w.reads[0].signal.aborted);
  assert.equal(p.find(".reply textarea").value,"Voy a revisarlo.");
  assert.equal(p.sent().length,0);
  p.press("mapBack");
});

test("a live response respects scrollback and goes quiet in older pages or a hidden tab",async()=>{
  const io=wire(),key=id("checkout"), w=await setup({source:io.request}), {p}=w;
  io.send(pageOf(key,"Uno","v1","2.before"));
  p.press("mapOpen",main);await settle();
  const el=p.find(".chat-scroll");
  Object.assign(el,{scrollHeight:1400,clientHeight:250,scrollTop:137});
  el.listeners.scroll();
  io.send(more(key,", dos"));await settle();
  assert.match(el.textContent,/Uno, dos/);
  assert.equal(el.scrollTop,137);
  assert.ok(!p.act("chatJump").hasAttribute("hidden"));
  w.feed=k=>thread(k,[message("earlier","Solo el archivo")]);
  p.press("chatOlder");await settle();
  assert.ok(w.reads[0].signal.aborted);
  assert.equal(w.reads.at(-1).headers.Accept,undefined);
  assert.match(p.text(),/Solo el archivo/);
  const live=wire();
  w.feed=live.request;
  live.send(pageOf(key,"Otra página"));
  p.press("chatLatest");await settle();
  assert.match(p.text(),/Otra página/);
  await p.visible(false);
  assert.ok(w.reads.at(-1).signal.aborted);
  const n=w.reads.length;
  await p.poll();assert.equal(w.reads.length,n);
  w.feed=k=>thread(k,[message("after","Al volver")]);
  await p.visible(true);
  assert.match(p.text(),/Al volver/);
  assert.equal(w.reads.length,n+1);
});

test("a late fragment cannot follow another thread, a restart or an invalidated link",async()=>{
  const key=id("checkout");
  for (const action of ["switch","restart","changed","wrong-key","wrong-id"]) {
    const io=wire(), w=await setup({source:io.request}), {p}=w;
    io.send(pageOf(key,"Mensaje anterior"));
    p.press("mapOpen",main);await settle();
    assert.match(p.find(".chat-scroll").textContent,/Mensaje anterior/);
    w.feed=k=>thread(k,[message("other","Only the gallery")]);
    if (action==="switch") {
      io.send(more(key," en tránsito"));
      p.press("chatSwitch",other);await settle();
      assert.match(p.text(),/Only the gallery/);
    } else if (action==="restart") {
      w.run="other";await p.poll();
    } else {
      io.send(action==="changed" ? {key,error:"changed"} :
        {...more(action==="wrong-key"?id("another"):key," en tránsito"),id:action==="wrong-id"?"z":"a"});
      await settle();
    }
    assert.ok(w.reads[0].signal.aborted,action+" · reads "+w.reads.length+" · "+p.find(".chat-scroll")?.textContent);
    assert.doesNotMatch(p.text(),/en tránsito|Mensaje anterior/,action);
    if(action!=="switch")assert.ok(!p.find(".reply .send"));
    assert.deepEqual(p.sent(),[]);
  }
});

test("a broken connection falls back to a normal page without duplicating text or sending the draft",async()=>{
  const io=wire(),key=id("checkout"), w=await setup({source:io.request}), {p}=w;
  io.send(pageOf(key,"Texto"));
  p.press("mapOpen",main);await settle();
  assert.match(p.text(),/Texto/);
  p.type(".reply textarea","Pendiente");
  io.cut();await settle();
  assert.ok(p.find(".reply .send").hasAttribute("disabled"));
  w.feed=k=>thread(k,[message("a","Texto completado")]);
  await p.poll();
  assert.equal(w.reads.length,2);
  assert.equal(w.reads.at(-1).headers.Accept,undefined);
  assert.equal(p.find(".reply textarea").value,"Pendiente");
  assert.equal(p.doc.body.querySelectorAll(".chat-msg").length,1);
  assert.match(p.find(".chat-scroll").textContent,/Texto completado/);
  assert.deepEqual(p.sent(),[]);
});

test("a partial T3 question never becomes a one-click answer even with an exact title and text match",async()=>{
  const text="Should I send the preview today?";
  const w=await setup({source:key=>thread(key,[writing(text)])}),{p}=w;
  w.rows=w.rows.map(s=>s.id===main?{...s,lastText:text,asks:[]}:s);await p.poll();
  p.press("mapOpen",main);await settle();
  assert.ok(!p.act("inboxAnswer")&&!p.act("round"));
  p.key("a");
  assert.ok(!p.find(".q"));
  assert.deepEqual(p.sent(),[]);
});

test("partial text does not mask a stop, queued message or paused queue reported by T3",async()=>{
  for (const [field,expected] of [["stopped","Stopped. Check T3 Code."],["queued","Message queued. Check T3 Code before sending another."],["queueHeld","Queue paused. Check T3 Code."]]) {
    const w=await setup({source:key=>thread(key,[writing("Las tres etiquetas")])}),{p}=w;
    w.rows=w.rows.map(s=>s.id===main?{...s,state:"working",[field]:true}:s);
    await p.poll();
    p.press("mapOpen",main);await settle();
    assert.equal(p.find(".chat-state").textContent,expected);
    assert.notEqual(p.find(".chat-body").dataset.writing,"true");
    assert.deepEqual(p.sent(),[]);
  }
});

test("an idle inbox cannot authorize a message against a partial turn that just appeared",async()=>{
  const w=await setup({source:key=>thread(key,[writing("¿Lo envío?")])}),{p}=w;
  w.rows=w.rows.map(s=>s.id===main?{...s,state:"done",reply:"now",lastText:"¿Lo envío?"}:s);
  await p.poll();
  p.press("mapOpen",main);await settle();
  p.type(".reply textarea","Espera, faltan dos precios.");
  assert.ok(p.find(".reply .send").hasAttribute("disabled"));
  p.key("Enter");await settle();
  assert.equal(p.sent().length,0);
  assert.equal(p.find(".reply textarea").value,"Espera, faltan dos precios.");
});

test("a subagent streams into its own read-only chat and a manual return cannot receive its next fragment",async()=>{
  const io=wire(), w=await setup({source:io.request}), {p}=w, key=id(kid.slice(3));
  io.send(pageOf(key,"Son las"));
  p.press("layout","agents"); assert.ok(p.press("chatChild",kid));await settle();
  io.send(more(key," 7:30"));await settle();
  assert.match(p.find(".chat-scroll").textContent,/Son las 7:30/);
  assert.ok(!p.find(".reply textarea")&&!p.act("round")&&!p.act("workerFor"));
  w.feed=k=>thread(k,[message("main","Volvemos al cartel")]);
  io.send(more(key," de la mañana","t3"));
  assert.ok(p.press("chatParent"));await settle();
  assert.match(p.find(".chat-scroll").textContent,/Volvemos al cartel/);
  assert.doesNotMatch(p.text(),/7:30|de la mañana/);
  assert.ok(w.reads[0].signal.aborted);
  assert.deepEqual(p.sent(),[]);
});

test("the chat opens the responsible reviewer and comes back to the untouched parent draft",async()=>{
  const w=await setup({demo:true}), {p}=w;
  const t=w.state().sessions.find(s=>s.id===main).trace;
  p.press("mapOpen",main);
  p.type(".reply textarea","Only the parent should see this");
  assert.match(p.act("chatDetails").textContent,/Team/);
  assert.ok(p.press("chatDetails"));
  const body=p.find(".chat-details .trace-detail");
  assert.ok(body);
  assert.ok(body.textContent.includes(t.version.slice(0,8)));
  assert.ok(body.textContent.includes(t.reviews[0].version.slice(0,8)));
  assert.ok(p.press("traceMember"));
  assert.equal(p.find(".card").dataset.id,kid);
  assert.match(p.find(".chat-scroll").textContent,/cancelled sheet/);
  assert.ok(!p.find(".reply")&&!p.act("traceBrief")&&!p.act("chatDetails"));
  p.press("chatParent");
  assert.equal(p.find(".reply textarea").value,"Only the parent should see this");
  assert.deepEqual(p.calls,[]);
});

test("in-chat review has its own draft and the same version as the map, never the private plan or the reply",async()=>{
  const w=await setup({demo:true}), {p}=w;
  p.press("mapOpen",main);
  p.type(".reply textarea","My reply");
  p.press("chatDetails");
  assert.ok(p.press("tracePlan"));
  p.type("[data-act=traceCriterion]","Private acceptance criterion");
  p.press("tracePlan");
  assert.ok(p.press("traceBrief"));
  const text=p.find(".trace-action textarea").value;
  assert.match(text,/WD1-/);
  assert.doesNotMatch(text,/Private acceptance criterion|My reply/);
  assert.equal(p.find(".chat-compose .guide"),null);
  assert.equal(p.find(".reply textarea").value,"My reply");
  assert.ok(p.press("guide"));
  assert.ok(!p.find(".trace-action .guide"));
  assert.ok(p.find(".chat-compose .guide"));
  assert.equal(p.act("traceBrief").getAttribute("aria-expanded"),"false");
  assert.equal(p.find(".reply textarea").value,"My reply");
  p.press("mapBack");
  p.press("mapTrace",main);
  assert.match(p.find(".trace-detail").textContent,/Private acceptance criterion/);
  p.press("traceBrief");
  assert.equal(p.find(".trace-action textarea").value,text);
  assert.deepEqual(p.calls,[]);
});

test("read-only team links use the member ID, refuse a changed assignment and never enter an unrelated conversation",async()=>{
  const w=await setup({readOnly:true}),{p}=w;
  w.rows.push({...w.rows.find(s=>s.id===kid),id:"t3:twin",nativeId:"twin",reports:[]});
  await p.poll();
  p.press("mapOpen",main);await settle();
  p.press("chatDetails");
  const link=p.act("traceMember");
  assert.ok(link);
  assert.equal(link.dataset.step,kid);
  assert.equal(p.find(".reply textarea"),null);
  assert.equal(p.act("workerFor"),undefined);
  w.rows=w.rows.filter(s=>s.id!==kid);
  await p.poll();
  link.click();await settle();
  assert.equal(p.find(".card").dataset.id,main);
  assert.ok(!p.act("traceMember"));
  assert.ok(w.reads.every(r=>r.key===id("checkout")));
  w.run="other";await p.poll();
  assert.ok(!p.act("traceBrief")&&!p.find(".trace-detail"));
  assert.deepEqual(p.sent(),[]);
});

test("a partial turn and an older page cannot hand off a review from a newer team",async()=>{
  const {p}=await setup({source:(k,h)=>thread(k,h["X-Waitdeck-Before"]?[message("old","old text")]:[writing("Pending")],"before")});
  p.press("mapOpen",main);await settle();
  p.press("chatDetails");
  assert.ok(p.find(".trace-detail"));
  assert.ok(!p.press("traceBrief"));
  p.press("chatOlder");await settle();
  assert.ok(!p.find(".trace-detail")&&!p.act("traceMember")&&!p.act("traceBrief"));
  assert.deepEqual(p.sent(),[]);
});

test("a stale poll, a pending read and a 503 cannot rearm Enter or a review after a pause",async()=>{
  for (const failed of [false,true]) {
    const w=await setup(), {p}=w;
    p.press("mapOpen",main);await settle();
    p.type(".reply textarea","Keep this");
    p.press("chatDetails");
    assert.ok(p.act("traceBrief")&&!p.act("traceBrief").hasAttribute("disabled"));
    let old, fresh;
    w.readState=()=>new Promise(r=>old=r);
    await p.poll();
    await p.visible(false);
    w.readState=()=>new Promise(r=>fresh=r);
    await p.visible(true);
    old({json:w.state()});await settle();
    if (failed) { fresh({status:503});await settle(); }
    p.find(".reply textarea").focus();
    p.key("Enter");await settle();
    assert.equal(p.sent().length,0);
    assert.ok(p.find(".reply .send").hasAttribute("disabled"));
    assert.ok(!p.press("traceBrief"));
    if (!failed) { fresh({json:w.state()});await settle(); }
    else { w.readState=null;await p.poll(); }
    assert.equal(p.find(".reply textarea").value,"Keep this");
    assert.ok(!p.find(".reply .send").hasAttribute("disabled"));
    assert.deepEqual(p.sent(),[]);
  }
});

test("after hiding the tab a cached quick answer waits for the fresh inbox AND conversation",async()=>{
  const text="Should I send the preview today?";
  const w=await setup({source:key=>thread(key,[message("a1",text)])}),{p}=w;
  w.rows=w.rows.map(s=>s.id===main?{...s,lastText:text,asks:[]}:s);
  await p.poll();
  p.press("mapOpen",main);await settle();
  assert.ok(p.act("inboxAnswer","yes"));
  let state, chat;
  await p.visible(false);
  w.readState=()=>new Promise(r=>state=r);
  w.feed=key=>new Promise(r=>chat=()=>r(thread(key,[message("a1",text)])));
  await p.visible(true);
  p.wait(800);
  assert.ok(!p.press("inboxAnswer","yes"));
  state({json:w.state()});await settle();
  p.wait(800);
  assert.ok(!p.press("inboxAnswer","yes"));
  assert.deepEqual(p.sent(),[]);
  chat();await settle();
  assert.ok(p.act("inboxAnswer","yes"));
});

test("a complete first frame for a different answer cannot enable sending or delegation from an old summary",async()=>{
  for(const [newId,newText] of [["a2","Same question?"],["a1","Changed text?"],["a2","Changed text?"]]){
    const io=wire(), key=id("checkout"), w=await setup({source:io.request}), {p}=w;
    const state=w.state;
    let last="a1";
    w.state=()=>{
      const next=state(), s=next.sessions.find(s=>s.id===main);
      s.chatLast=last;
      s.lastText="Same question?";
      return next;
    };
    await p.poll();
    io.send({key,etag:"before",page:{key,messages:[message(newId,newText)]}});
    p.press("mapOpen",main);await settle();
    assert.match(p.find(".chat-scroll").textContent,/question|Changed/);
    p.type(".reply textarea","Draft for a fresh turn.");
    p.key("Enter");await settle();
    assert.equal(p.sent().length,0);
    assert.ok(p.find(".reply .send").hasAttribute("disabled"));
    p.press("chatDetails");
    assert.ok(!p.press("traceBrief"));
    w.feed=k=>thread(k,[message(newId,"Same question?")]);last=newId;
    await p.poll();
    assert.ok(!p.find(".reply .send").hasAttribute("disabled"));
    assert.deepEqual(p.sent(),[]);
  }
});

test("a first answer or another user's message cannot use an unanswered inbox turn",async()=>{
  for (const [tail,role] of [[null,"assistant"],["q1","assistant"],["q1","user"]]) {
    const w=await setup({source:key=>thread(key,[message("next","Otro mensaje",role)])}),{p}=w;
    const state=w.state;
    w.state=()=>{
      const next=state(), s=next.sessions.find(s=>s.id===main);
      s.lastText="";
      s.chatTail=tail;
      return next;
    };
    await p.poll();
    p.press("mapOpen",main);await settle();
    p.type(".reply textarea","My draft");
    p.key("Enter");await settle();
    assert.equal(p.sent().length,0);
    assert.ok(p.find(".reply .send").hasAttribute("disabled"));
  }
});
