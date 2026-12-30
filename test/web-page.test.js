import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { buildWeb } from "../scripts/web.mjs";

const read = path => readFileSync(new URL("../docs/connect/"+path,import.meta.url),"utf8");
const index = read("index.html");
const app = read("app.js");

test("the web app has a real, localized, read-only first screen and never reads a code from its own URL", () => {
  const world = {};
  vm.runInNewContext(read("../preview/i18n.js"),world);
  const names = Object.keys(world.WAITDECK_LANGS.names);
  for (const locale of names) {
    if (!world.WAITDECK_I18N[locale]) vm.runInNewContext(read("../preview/lang/"+locale+".js"),world);
    for(const [,key] of index.matchAll(/data-t="([^"]+)"/g)) {
      const phrase=key.split(".").reduce((o,k)=>o?.[k],world.WAITDECK_I18N[locale]);
      assert.ok(typeof phrase === "string" && phrase.trim(),locale+" "+key);
    }
  }
  const ids = [...index.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
  for(const [,id] of app.matchAll(/\$\("([^"]+)"\)/g)) assert.ok(ids.includes(id),id);
  assert.match(index,/<input [^>]+id="read" checked>/);
  assert.doesNotMatch(index,/<input [^>]+id="(?:write|useHere)" [^>]*checked/);
  assert.match(index,/type="password" autocomplete="one-time-code"/);
  assert.match(index,/name="referrer" content="no-referrer"/);
  assert.match(index,/form-action 'none'/);
  assert.doesNotMatch(app+read("client.js"),/localStorage|sessionStorage|document\.cookie|\.innerHTML|location\.|clipboard|sendBeacon|new Function/);
  assert.doesNotMatch(index,/src="https?:|unsafe-inline|unsafe-eval/);
});

test("if the socket closes before a stale read returns, keep the last live words and poll normally", async () => {
  // Run the page's actual click handlers and rendering, with controlled reads and no network.
  function element(localName) {
    const node = {
      localName,children:[],value:"",textContent:"",
      get firstElementChild() {return this.children[0];},
      get lastElementChild() {return this.children.at(-1);},
      replaceChildren(...items) {this.children=[]; this.append(...items);},
      append(...items) {for(const item of items) this.children.push(...(item.localName==="fragment" ? item.children : [item]));},
      classList:{contains:name=>node.className?.split(" ").includes(name),add(){},toggle(){}},
      setAttribute(){},add(){},focus(){},dataset:{},
    };
    return node;
  }
  const els = Object.fromEntries([...index.matchAll(/\sid="([^"]+)"/g)].map(([,id])=>[id,element(id)]));
  els.enter.append(element("span"));
  const row = {project:"Shop",projectId:"p",id:"a",createdAt:"now",title:"Test",status:"busy"};
  const view = text => ({row,live:true,messages:[{id:"msg",item:"item",run:"run",role:"assistant",partial:true,text}]});
  const closed=Promise.withResolvers(), delayed=Promise.withResolvers(), reading=Promise.withResolvers();
  let update, timer;
  const client = {
    list:async()=>({threads:[row]}), chat:async()=>view("Hi"), sameActive:()=>true,
    follow(_view,_signal,onText) {update=onText;return closed.promise;},
  };
  const page = {
    self:null,top:null,addEventListener(){},Option:class{},navigator:{language:"en"},
    document:{getElementById:id=>els[id],createElement:element,createDocumentFragment:()=>element("fragment"),
      querySelectorAll:()=>[],body:element("body"),documentElement:{},addEventListener(){}},
    WaitdeckT3:{localOption:()=>null,destination:()=>"http://localhost:9000",connect:async()=>client},
    isSecureContext:true,crypto,AbortController,AbortSignal,clearTimeout(){},
    setTimeout(fn,delay) {timer={fn,delay};},
  };
  vm.runInNewContext(read("../preview/i18n.js"),page);
  vm.runInNewContext(app,page);
  els.link.value="test"; els.link.oninput();
  await els.pair.onsubmit({preventDefault(){}});
  els.threads.children.find(e=>e.className==="item").onclick();
  await new Promise(resolve=>setImmediate(resolve));
  const message=()=>els.messages.lastElementChild.lastElementChild.textContent;
  assert.equal(message(),"Hi");
  const normal=timer.delay;
  client.chat=()=>{reading.resolve();return delayed.promise;};
  const refresh=els.refresh.onclick();
  await reading.promise;
  update("Hi!");
  assert.equal(message(),"Hi!");
  closed.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  delayed.reject(Object.assign(new Error("behind"),{code:"behind"}));
  await refresh;
  assert.equal(message(),"Hi!");
  assert.equal(timer.delay,normal);
  client.chat=async()=>view("Hi! New snapshot");
  await timer.fn();
  assert.equal(message(),"Hi! New snapshot");
});

test("a standalone file embeds the same UI and pins the exact inline script and style", () => {
  const html=buildWeb();
  assert.equal(html,buildWeb());
  assert.doesNotMatch(html,/<script src=|<link rel="stylesheet"|unsafe-inline|unsafe-eval/);
  assert.match(html,/href="https:\/\/hugooandreuu.github.io\/waitdeck\/preview\/"/);
  for(const kind of ["script","style"]){
    const matches=[...html.matchAll(new RegExp("<"+kind+">([\\s\\S]*?)</"+kind+">","g"))];
    assert.equal(matches.length,1);
    const source=matches[0][1];
    const hash=createHash("sha256").update(source).digest("base64");
    assert.ok(html.includes(kind+"-src 'sha256-"+hash+"'"));
    if(kind==="script"){
      new vm.Script(source);
      assert.ok(source.includes(read("client.js").replace(/\r\n/g,"\n")));
      assert.ok(source.includes(app.replace(/\r\n/g,"\n")));
    }
  }
});
