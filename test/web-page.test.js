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
