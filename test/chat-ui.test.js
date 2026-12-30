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
    const s = buildState({sessions:w.rows,adapters:[],now:time,repliesEnabled:w.write && !demo,demo,run:w.run});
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
    if (path === "api/state") return {json:w.state()};
    if (path === "api/chat") {
      const key = headers["X-Waitdeck-Chat"];
      w.reads.push({key,headers,signal});
      return w.feed(key,headers);
    }
    if (path === "api/send") return {json:{result:"delivered"}};
    throw Error("Unexpected request");
  };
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
