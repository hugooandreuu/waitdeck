// Real CLI + local HTTP + OS launcher, with just our recording shim on PATH.
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { isolated } from "./helpers/entry.js";
import { database, P } from "./helpers/t3-store.js";

const ROOT = "11111111-2222-4333-8444-555555555555";
const CHILD = "22222222-3333-4444-8555-666666666666";
const flags = ["--t3-only","--allow-replies","--allow-subagents"];
test("the launcher rejects implicit, demo, snapshot and mixed source worker permissions",async t=>{
  const box = isolated(t);
  for (const args of [["--allow-subagents"],flags.slice(1),["--t3-only","--allow-subagents"],[...flags,"--demo"],
    [...flags,"--snapshot"],[...flags,"--claude-live"],[...flags,"--resume-here"]]) {
    const proc = box.launch(["--no-open","--port","0",...args]);
    const closed = once(proc,"close");
    proc.stdout.on("data",() => proc.kill());
    const [exit] = await closed;
    assert.equal(exit,1);
  }
  assert.ok(!existsSync(join(box.home,".waitdeck")));
});

test("launch from the real waitdeck command runs only the local T3 fixture, preserving UTF-8 stdin and ids", async t => {
  const box = isolated(t), bin = box.mkdir(".t3","bin"), dir = box.mkdir("Sample project");
  const {db,insert,folder} = database(box);
  const at = new Date().toISOString();
  try {
    writeFileSync(join(folder,"environment-id"),"fixture-machine");
    insert("projection_projects","studio_2","Studio",dir);
    insert(P+"threads",ROOT,"studio_2","Time",at,at,null,null,
      JSON.stringify({providerInstanceId:"test_2",modelSelection:{model:"claude-sonnet-5-6",instanceId:"test_2"}}));
    insert(P+"runs",ROOT,"run",1,"completed",at,at,"{}");
  } finally { db.close(); }
  const win = process.platform==="win32";
  // A conflicting ambient profile must never choose the host for either command.
  box.env.T3CODE_HOME = box.mkdir("Other T3");
  const record = join(bin,"seen.json");
  writeFileSync(join(bin,"record.cjs"), [
    'const {writeFileSync,readFileSync}=require("node:fs");',
    'const args=process.argv.slice(2),request=args[1]==="send",path=require("node:path");',
    'if(path.resolve(args[3])!==path.dirname(__dirname))process.exit(2);',
    'writeFileSync(path.join(__dirname,request?"native.json":"seen.json"),JSON.stringify({input:readFileSync(0,"utf8"),args}),{flag:"wx"});',
    'console.log(request?"Sent.":"'+CHILD+'");',
  ].join("\n"));
  writeFileSync(join(bin,win?"t3.cmd":"t3"),win ?
    '@echo off\r\nnode "%~dp0record.cjs" %*\r\n' : '#!/bin/sh\nexec node "${0%/*}"/record.cjs "$@"\n', {mode:0o700});
  const direct = await box.open(flags), v = await direct.state(), s = v.sessions[0];
  const text = 'Revisión • Проба, café 🚲\n & exit /b 31 | %PATH% ^ ! $HOME ; "Abril"';
  const p = await (await direct.post("subagent/prepare",{run:v.run,key:s.launch.key,rev:s.rev,id:s.id,text})).json();
  assert.ok(!existsSync(record));
  assert.equal((await (await direct.post("subagent/start",{run:v.run,ticket:p.ticket})).json()).result,"created");
  const seen = JSON.parse(readFileSync(record,"utf8"));
  assert.deepEqual(seen,{input:text,args:["thread","start","--base-dir",win ? ".." : join(box.home,".t3"),
    "--title",p.tag,"--provider","test_2","--model","claude-sonnet-5-6","studio_2","-"]});
  await direct.stop();
  const next = await box.open(flags);
  assert.equal((await next.state()).sessions[0].launch.receipt.tag,p.tag);
  assert.equal((await next.post("subagent/start",{run:v.run,ticket:p.ticket})).status,409);
  const later=await next.state();
  // An ordinary reply is independent of the worker and uses the same profile.
  const answer=await next.post("send",{id:s.id,rev:s.rev,text,attempt:crypto.randomUUID(),run:later.run});
  assert.equal((await answer.json()).result,"delivered");
  assert.deepEqual(JSON.parse(readFileSync(join(bin,"native.json"),"utf8")),
    {input:text,args:["thread","send","--base-dir",seen.args[3],ROOT,"-"]});
});
