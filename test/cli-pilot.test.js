// Independent adversarial cases. No PATH lookup or real agent process.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import claude from "../src/adapters/claude.js";
import { localTools } from "../src/adapters/resume.js";
import { createWaitdeck } from "../src/server.js";

function lab(t) {
  const home = mkdtempSync(join(tmpdir(), "wd-lab-")), tree = join(home, "work"), cwd = join(tree, "demo");
  const logs = join(home, ".claude", "projects", "lab"), id = randomUUID(), turn = "acde1234-1234-4343-a123-abcdee123fff";
  for (const dir of [cwd, logs]) mkdirSync(dir, { recursive: true });
  const children = [], calls = [], decks = [];
  t.after(async () => {
    children.forEach(child => child.emit("close", 0));
    for (const deck of decks) deck.server.close();
    await rm(home, { recursive: true, force: true });
  });
  const env = {
    home, now: Date.now, platform: process.platform, startOnYes: true,
    local: { ...localTools(null, "", home, [tree]), claude: "simulated" },
    run: async (cmd, args) => {
      calls.push([cmd, ...args]);
      return args[0] === "agents" ? { code: 0, stdout: "[]" } : { code: 1, stdout: "" };
    },
    terminal(cmd, args, options) {
      const child = new EventEmitter();
      children.push(Object.assign(child, { cmd, args, cwd: options.cwd }));
      queueMicrotask(() => child.emit("spawn"));
      return child;
    },
  };
  function log(uuid, sessionId = id) {
    const row = { entrypoint: "cli", sessionId, cwd, timestamp: new Date().toISOString() };
    writeFileSync(join(logs, sessionId + ".jsonl"), [
      { ...row, type: "user", message: { content: "Demo" } },
      { ...row, type: "assistant", uuid, message: { content: "¿Preparo el informe?", stop_reason: "end_turn" } },
    ].map(r => JSON.stringify(r)).join("\n") + "\n");
  }
  log(turn);
  async function tab() {
    const deck = createWaitdeck({ adapters: [claude], allowReplies: true, env });
    decks.push(deck);
    const { origin } = new URL(await deck.listen(0));
    const headers = { origin, Authorization: "Bearer " + deck.token, "content-type": "application/json" };
    const { run, sessions: [s] } = await (await fetch(origin + "/api/state", { headers })).json();
    const post = (route, fields, signal) => fetch(origin + "/api/" + route, {
      method: "POST", headers, body: JSON.stringify({ run, id: s.id, rev: s.rev, ...fields }), signal,
    });
    return { s, server: deck.server, yes: signal => post("terminal", { startYes: true }, signal),
      send: () => post("send", { text: "Demo", attempt: randomUUID() }) };
  }
  return { home, tree, cwd, id, turn, log, calls, children, env, tab };
}

test("a project executable excluded from replies must not be used by activity detection", async t => {
  const f = lab(t);
  const name = process.platform === "win32" ? "claude.exe" : "claude";
  writeFileSync(join(f.cwd, name), "fixture", { mode: 0o700 });
  f.env.local = localTools(null, f.cwd, f.home, [f.tree]);
  assert.equal(f.env.local.claude, undefined);
  const [s] = await claude.list(f.env);
  assert.equal(s.reply, "none");
  assert.deepEqual(f.calls, []);
  assert.equal(s.resumeBlock, "tool");
});

test("after a launch the same turn in another UUID case is still held on restart", async t => {
  const f = lab(t), a = await f.tab();
  assert.equal((await a.yes()).status, 200);
  assert.deepEqual(f.children[0].args, ["--resume", f.id, "Sí"]);
  f.children[0].emit("close", 1);
  a.server.close();
  f.log(f.turn.toUpperCase());
  const b = await f.tab();
  assert.equal((await b.yes()).status, 409);
  assert.equal(b.s.resumeBlock, "check");
  assert.equal((await (await b.send()).json()).detail, "check_thread_before_retry");
  assert.equal(f.children.length, 1);
  assert.equal(f.calls.some(([, arg]) => arg === "-p"), false);
});

test("a child process error after spawn is not an exit, even if the transcript has advanced", async t => {
  const f = lab(t), a = await f.tab();
  assert.equal((await a.yes()).status, 200);
  f.children[0].emit("error", Error("cannot signal a running process"));
  f.log(randomUUID());
  const b = await f.tab();
  assert.equal((await b.yes()).status, 409);
  assert.equal((await b.send()).status, 409);
  assert.equal(f.children.length, 1);
  f.children[0].emit("close", 0);
  assert.equal((await b.yes()).status, 200);
  assert.equal(f.children.length, 2);
});

test("a legacy uppercase UUID receipt also prevents a lowercase relaunch", async t => {
  const f = lab(t), dir = join(f.home, ".waitdeck", "map-sent");
  const legacy = JSON.stringify(["claude:" + f.id.toUpperCase(), f.turn.toUpperCase()]);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, createHash("sha256").update(legacy).digest("base64url")), "done 1000");
  const a = await f.tab();
  assert.equal((await a.yes()).status, 409);
  assert.equal(a.s.resumeBlock, "check");
  assert.equal(f.children.length, 0);
});

test("a completed CLI claim is visible after restart even without interactive mode", async t => {
  const f = lab(t), a = await f.tab();
  assert.equal((await a.yes()).status, 200);
  f.children[0].emit("close", 1);
  a.server.close();
  delete f.env.terminal;
  delete f.env.startOnYes;
  const b = await f.tab();
  assert.equal(b.s.resumeBlock, "check");
  assert.equal(b.s.reply, "none");
  assert.equal((await b.yes()).status, 403);
  assert.equal(f.children.length, 1);
});

test("replacing an authorized root with a junction cannot redirect a pending Yes", async t => {
  const f = lab(t), a = await f.tab(), elsewhere = join(f.home, "elsewhere");
  assert.equal(a.s.reply, "now");
  renameSync(f.tree, elsewhere);
  symlinkSync(elsewhere, f.tree, process.platform === "win32" ? "junction" : "dir");
  assert.equal((await a.yes()).status, 409);
  assert.equal((await f.tab()).s.resumeBlock, "folder");
  assert.equal(f.children.length, 0);
});

test("an abort before spawn cannot release a competing request's successful claim", { timeout: 10000 }, async t => {
  const f = lab(t), a = await f.tab(), b = await f.tab(), controller = new AbortController();
  const entered = Promise.withResolvers(), proceed = Promise.withResolvers(), closed = Promise.withResolvers(), finished = Promise.withResolvers();
  const run = f.env.run;
  f.env.run = async (...args) => {
    f.env.run = run;
    entered.resolve();
    await proceed.promise;
    return run(...args);
  };
  a.server.once("request", (_req, res) => {
    res.once("close", closed.resolve);
    const end = res.end;
    res.end = function (...args) { finished.resolve(); return end.apply(this, args); };
  });
  const pending = a.yes(controller.signal);
  await entered.promise;
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await closed.promise;
  assert.equal((await b.yes()).status, 200);
  f.children[0].emit("close", 1);
  proceed.resolve();
  await finished.promise;
  assert.equal((await (await f.tab()).yes()).status, 409);
  assert.equal(f.children.length, 1);
});
