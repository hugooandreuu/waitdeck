import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import claude from "../src/adapters/claude.js";
import { localTools, openTerminal } from "../src/adapters/resume.js";
import { isolated } from "./helpers/entry.js";
import "../ui/reply.js";

function fixture(t, entry = "cli.js") {
  const f = isolated(t), { home, mkdir } = f, cwd = mkdir("Mi año & 1"), dir = mkdir("npm & tools");
  const pkg = mkdir("npm & tools", "node_modules", "@anthropic-ai", "claude-code");
  mkdir("npm & tools", "node_modules", "@anthropic-ai", "claude-code", "bin");
  const id = randomUUID(), file = join(mkdir(".claude", "projects", "demo"), id + ".jsonl");
  const row = { entrypoint: "cli", sessionId: id, cwd, timestamp: new Date().toISOString() };
  writeFileSync(file, [
    { ...row, type: "user", message: { content: "Demo" } },
    { ...row, type: "assistant", uuid: randomUUID(), message: { content: "¿Lo reviso?", stop_reason: "end_turn" } },
  ].map(r => JSON.stringify(r)).join("\n") + "\n");
  const script = join(pkg, entry), manifest = join(pkg, "package.json"), trace = join(home, "actions");
  writeFileSync(join(dir, "claude.cmd"), '@echo off\r\necho SHOULD-NOT-RUN > "%USERPROFILE%\\shim"\r\n');
  writeFileSync(manifest, JSON.stringify({ name: "@anthropic-ai/claude-code", type: "module", bin: { claude: entry } }));
  writeFileSync(script, [
    'import { readFileSync, appendFileSync } from "node:fs";',
    'const args = process.argv.slice(2), stdin = args[0] === "-p" ? readFileSync(0, "utf8") : null;',
    'appendFileSync(' + JSON.stringify(trace) + ', JSON.stringify({ args, stdin, cwd: process.cwd() }) + "\\n");',
    'console.log(JSON.stringify(args[0] === "agents" ? [] : { type: "result", session_id: args[2], subtype: "success", is_error: false }));',
  ].join("\n"));
  const tools = () => localTools(null, dir, home, [cwd]);
  return { ...f, cwd, id, dir, pkg, script, manifest, trace, tools };
}

if (process.platform === "win32") {
  test("stopping an actual npm fixture after stdin leaves one uncertain receipt even after restart", { timeout: 20000 }, async t => {
    const f = fixture(t), start = () => f.open(["--allow-replies", "--resume-tree", f.cwd], f);
    const mock = readFileSync(f.script, "utf8").replace("console.log(JSON.stringify(",
      'if (args[0] === "-p") await new Promise(resolve => setTimeout(resolve, 7500));\nconsole.log(JSON.stringify(');
    writeFileSync(f.script, mock);
    const a = await start(), state = await a.state(), [s] = state.sessions;
    const key = { id: s.id, rev: s.rev, run: state.run, attempt: randomUUID() }, body = { ...key, text: "Sample only" };
    const response = a.post("send", body);
    const outputs = () => readFileSync(f.trace, "utf8").trim().split("\n").filter(l => l.includes('"stdin":"Sample only"'));
    for (let i = 0; i < 250 && !outputs().length; i++) await wait(20);
    assert.equal(outputs().length, 1);
    assert.equal((await a.post("cancel", key)).status, 202);
    const result = await (await response).json();
    assert.equal(result.detail, "check_thread_before_retry");
    assert.deepEqual(await (await a.post("receipt", key)).json(), result);
    assert.deepEqual(await (await a.post("send", body)).json(), result);
    await a.stop();
    const b = await start(), again = await b.state();
    assert.equal(again.sessions[0].resumeBlock, "check");
    assert.equal((await b.post("cancel", key)).status, 404);
    assert.equal(outputs().length, 1);
    assert.ok(!existsSync(join(f.home, "shim")));
  });

  test("Windows npm-only Claude via the real CLI: no shell, restricted stdin, replay held after restart", async t => {
    const f = fixture(t), start = () => f.open(["--allow-replies", "--resume-tree", f.cwd], f);
    const a = await start(), state = await a.state(), [s] = state.sessions;
    assert.equal(s.reply, "now");
    const text = '--model x\n"No" & %PATH% | más < !', body = { id: s.id, rev: s.rev, run: state.run, text, attempt: randomUUID() };
    assert.deepEqual(await (await a.post("send", body)).json(), { result: "delivered", detail: null });
    await a.stop();
    const b = await start(), again = await b.state();
    assert.equal(again.sessions[0].resumeBlock, "check");
    assert.equal(again.sessions[0].reply, "none");
    const reply = await b.post("send", { ...body, run: again.run, attempt: randomUUID() });
    assert.equal((await reply.json()).detail, "check_thread_before_retry");
    const trace = readFileSync(f.trace, "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(trace.filter(r => r.stdin !== null), [{ args: ["-p", "--resume", f.id, "--safe-mode", "--permission-mode",
      "dontAsk", "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--output-format", "json"], stdin: text, cwd: f.cwd }]);
    assert.deepEqual(trace[0], { args: ["agents", "--json"], stdin: null, cwd: f.home });
    assert.equal(existsSync(join(f.home, "shim")), false);
  });

  test("browsing without CLI permission never launches Claude or a shim to check activity", async t => {
    const f = fixture(t);
    const trap = join(f.home, "trap.mjs");
    writeFileSync(trap, [
      'import child from "node:child_process"; import { syncBuiltinESMExports } from "node:module";',
      'import { writeFileSync } from "node:fs";',
      'child.spawn = () => { writeFileSync(' + JSON.stringify(f.trace) + ', "spawn"); throw Error(); };',
      'syncBuiltinESMExports();',
    ].join("\n"));
    f.env.NODE_OPTIONS = "--import=" + pathToFileURL(trap).href;
    for (const flags of [[], ["--allow-replies"]]) {
      const tab = await f.open(flags, f);
      const { sessions: [s] } = await tab.state();
      assert.equal(s.reply, "none");
      assert.equal(existsSync(f.trace), false);
      assert.equal(existsSync(join(f.home, "shim")), false);
      await tab.stop();
    }
  });

  for (const entry of ["./cli.js", "bin/claude.exe"]) {
    test("Windows npm " + entry + " pins activity and Yes to the very same program", async t => {
      const f = fixture(t, entry), calls = [];
      const env = { home: f.home, now: Date.now, platform: "win32", local: f.tools(),
        run: async (cmd, args) => { calls.push([cmd, ...args]); return { code: 0, stdout: "[]" }; },
        terminal: (cmd, args, opts) => { assert.equal(opts.shell, false); calls.push([cmd, ...args]); } };
      // TEMP can use an 8.3 alias like RUNNER~1. Both calls must use the exact resolved file.
      const script = realpathSync.native(f.script);
      assert.equal(env.local.claude, script);
      const [s] = await claude.list(env);
      assert.equal(s.reply, "now");
      openTerminal(env, s, true);
      assert.equal(calls.length, 1);
      openTerminal({ ...env, startOnYes: true }, s, true);
      const program = entry.endsWith(".js") ? [process.execPath, script] : [script];
      assert.deepEqual(calls, [[...program, "agents", "--json"], [...program, "--resume", f.id, "Sí"]]);
      renameSync(f.script, f.script + ".old");
      writeFileSync(f.script, "a different binary");
      openTerminal({ ...env, startOnYes: true }, s, true);
      const again = await claude.read(env, f.id);
      assert.equal(again.reply, "none");
      assert.equal(calls.length, 2);
    });
  }

  test("Windows npm refuses project launchers, bare shims, unrelated manifests and redirected packages", t => {
    const f = fixture(t);
    assert.equal(localTools(null, f.dir, f.home, [f.dir]).claude, undefined);
    for (const data of [{ name: "@other/claude-code", bin: { claude: "cli.js" } },
      { name: "@anthropic-ai/claude-code", bin: { claude: "../cli.js" } }]) {
      writeFileSync(f.manifest, JSON.stringify(data));
      assert.equal(f.tools().claude, undefined);
    }
    writeFileSync(f.manifest, JSON.stringify({ name: "@anthropic-ai/claude-code", bin: { claude: "cli.js" } }));
    renameSync(f.pkg, join(f.cwd, "moved"));
    assert.equal(f.tools().claude, undefined);
    symlinkSync(join(f.cwd, "moved"), f.pkg, "junction");
    assert.equal(f.tools().claude, undefined);
  });
}
