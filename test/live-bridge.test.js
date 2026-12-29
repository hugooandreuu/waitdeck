import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { connect } from "node:tls";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { isolated } from "./helpers/entry.js";
import { activate } from "../src/live/bridge.js";
import { endpoint, frame, host, receive, tls } from "../src/live/wire.js";
import { createWaitdeck } from "../src/server.js";

async function start(t) {
  const f = isolated(t), claudeHome = f.mkdir(".claude"), home = f.home;
  let time = Date.now();
  const env = { home, claudeHome, now: () => time };
  const live = await activate(env);
  const skill = join(claudeHome, "skills", live.command.slice(1), "SKILL.md");
  const file = JSON.parse([...readFileSync(skill, "utf8").matchAll(/^            - (.+)$/gm)][1][1]);
  const { port, key } = endpoint(file);
  const deck = createWaitdeck({ env, adapters: [{ detect() { assert.fail("ordinary reader ran"); } }], live, allowReplies: true });
  const url = await deck.listen(0);
  const headers = { origin: new URL(url).origin, authorization: "Bearer " + deck.token, "content-type": "application/json" };
  const state = async () => (await fetch(url + "api/state", { headers })).json();
  const post = (body, extra = {}, path = "send") => fetch(url + "api/" + path,
    { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body) });
  t.after(async () => { await live.close(); deck.server.close(); });
  async function connectHook(psk = key) {
    const socket = connect({ ...tls, host, port, rejectUnauthorized: false, pskCallback: () => ({ identity: "waitdeck", psk }) });
    socket.on("error", () => {});
    await once(socket, "secureConnect");
    return socket;
  }
  async function ask() {
    const peer = await connectHook();
    peer.write(frame({ id: randomUUID(), project: "studio", message: "Should I save the report?", active: false, cap: 8 }));
    for (let i = 0; i < 80; i++) {
      const page = await state();
      const session = page.sessions[0];
      if (session) return { peer, body: { id: session.id, rev: session.rev, attempt: randomUUID(), run: page.run, text: "Yes." } };
      await pause(10);
    }
    throw Error("No live question");
  }
  async function hook(fields) {
    const peer = await connectHook();
    peer.write(frame({ project: "studio", message: "Should I save the report?", cap: 8, ...fields }));
    return peer;
  }
  async function waiting() {
    for (let i = 0; i < 80; i++) {
      const page = await state();
      if (page.sessions[0]) return page;
      await pause(10);
    }
    throw Error("No live question");
  }
  return { hook, waiting, env, live, deck, file, skill, state, post, ask, connectHook, advance(ms) { time += ms; } };
}

test("opt-in is exclusive and reversible, uses neither normal readers nor Claude settings", async t => {
  const { env, file, skill, live, deck, connectHook, state } = await start(t);
  await assert.rejects(activate(env), /already open/);
  assert.throws(() => createWaitdeck({ live, env }));
  assert.throws(() => createWaitdeck({ live, env: { ...env, local: {} }, allowReplies: true }));
  await assert.rejects(connectHook(Buffer.alloc(32, 1)));
  assert.equal((await state()).sessions.length, 0);
  const html = await (await fetch("http://127.0.0.1:" + deck.server.address().port)).text();
  assert.match(html, /data-live translate="no" spellcheck="false"/);
  assert.ok(!html.includes(file));
  await live.close();
  assert.ok(!existsSync(file) && !existsSync(skill));
  assert.deepEqual(readdirSync(env.claudeHome), ["skills"]);
  const fresh = await activate(env);
  assert.ok(existsSync(join(env.claudeHome, "skills", fresh.command.slice(1), "SKILL.md")));
  await fresh.close();
});

test("a missing or incorrect hook acknowledgement never becomes a second attempt", async t => {
  const { ask, post, state } = await start(t);
  for (const mode of ["missing", "incorrect"]) {
    const { peer, body } = await ask();
    const response = post(body);
    const incoming = await receive(peer, 3000);
    assert.equal(incoming.text, "Yes.");
    if (mode === "missing") peer.destroy();
    else peer.end(frame({ written: "another question" }));
    const answer = await (await response).json();
    assert.deepEqual(answer, { result: "failed", detail: "check_thread_before_retry" });
    assert.equal((await state()).sessions.length, 0);
    for (const path of ["receipt", "send"]) {
      assert.deepEqual(await (await post(body, {}, path)).json(), answer);
    }
    assert.equal((await post({ ...body, attempt: randomUUID() })).status, 409);
    assert.equal((await post({ ...body, over: body.attempt, attempt: randomUUID() })).status, 409);
  }
});

test("expiry is checked at the point of sending, even before the wall timer and without refreshing the page", async t => {
  const { advance, ask, post, state } = await start(t);
  const { peer, body } = await ask();
  const result = receive(peer, 3000).catch(() => "closed");
  for (const path of ["send", "release"]) {
    assert.equal((await post(body, { origin: "https://example.org" }, path)).status, 403);
    assert.equal((await post(body, { authorization: "Bearer wrong" }, path)).status, 401);
  }
  assert.equal((await state()).sessions.length, 1);
  advance(300_001);
  assert.equal((await post(body)).status, 409);
  assert.equal(await result, "closed");
  assert.deepEqual((await state()).sessions, []);
});

test("a lost receipt still counts as a continuation", async t => {
  const { hook, waiting, post, state } = await start(t);
  const id = randomUUID();
  const take = async active => {
    const peer = await hook({ id, active, cap: 2 }), page = await waiting();
    const [s] = page.sessions;
    const response = post({ id: s.id, rev: s.rev, run: page.run, attempt: randomUUID(), text: "Yes." });
    await receive(peer, 3000);
    peer.destroy();
    assert.equal((await (await response).json()).result, "failed");
  };
  await take(false);
  await take(true);
  const peer = await hook({ id, active: true, cap: 2 });
  assert.equal(await receive(peer, 3000), null);
  assert.equal((await state()).live.lastSeen.reason, "limit");
});

test("the inbox itself refuses over 9900 without taking the turn", async t => {
  const { ask, live, state } = await start(t);
  const { peer } = await ask();
  const [s] = await live.adapter.list();
  assert.deepEqual(await live.adapter.send({}, s.nativeId, "a".repeat(9901)), { result: "unsupported", detail: "not_sent" });
  assert.equal((await state()).sessions.length, 1);
  peer.destroy();
});

test("without live mode a reply still goes up to 20000", async t => {
  const sent = [], at = new Date().toISOString();
  const found = { id: "t3:one", nativeId: "one", harness: "t3", title: "a", project: "studio", state: "done", lastText: "Should I?",
    lastActivityAt: at, createdAt: at, reply: "now", turns: [], tasks: [], edits: [], counts: {} };
  const adapter = { id: "t3", name: "T3", async detect() { return { found: true }; }, async list() { return [found]; },
    async send(_, __, text) { sent.push(text.length); return { result: "delivered" }; } };
  const f = isolated(t), deck = createWaitdeck({ env: { home: f.home, now: Date.now }, adapters: [adapter], allowReplies: true });
  const url = await deck.listen(0);
  t.after(() => deck.server.close());
  const post = text => fetch(url + "api/send", { method: "POST", body: JSON.stringify({ id: "t3:one", text }),
    headers: { origin: new URL(url).origin, authorization: "Bearer " + deck.token, "content-type": "application/json" } });
  assert.equal((await post("a".repeat(20_001))).status, 400);
  assert.equal((await post("a".repeat(20_000))).status, 200);
  assert.deepEqual(sent, [20_000]);
});

test("each Claude Code folder has its own inbox, the same folder only one however it is written", async t => {
  const { env, live } = await start(t);
  const other = join(env.home, "second-account");
  mkdirSync(other);
  const second = await activate({ ...env, claudeHome: other });
  t.after(() => second.close());
  assert.notEqual(second.command, live.command);
  const same = [env.claudeHome + "/", join(other, "..", ".claude")];
  if (process.platform === "win32") same.push(env.claudeHome.toUpperCase());
  for (const claudeHome of same) await assert.rejects(activate({ ...env, claudeHome }), /already open/);
});
