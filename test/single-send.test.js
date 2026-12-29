// One message, never two: between two tries of the round, and between the round and the map, which are separate processes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { session } from "../src/adapters/util.js";
import { createMapService } from "../src/map/service.js";
import { signRequest } from "../src/map/sign.js";
import { createWaitdeck } from "../src/server.js";

const NOW = Date.parse("2026-03-10T12:00:00.000Z"), TOKEN = "k".repeat(43);
const DOUBT = "check_thread_before_retry", SENT_MARKS = pathToFileURL(fileURLToPath(new URL("../src/sent-marks.js", import.meta.url))).href;
const back = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const thread = (run = "run-1", fields = {}) => session("t3", "cut", {
  title: "cut", state: "error", reply: "now", since: back(10), createdAt: back(100), lastActivityAt: back(10), lastText: "It stopped.", turns: [{ asked: "do it" }], ...fields,
  place: { environmentId: "env", projectId: "p", projectName: "Shop", groupId: null, groupName: null, visitedAt: back(5), endedAt: back(10), accounts: {}, lastRun: run },
});

/** A home with a fake T3: what went out is in `sent`, and `outcome` says how the next sending ends. */
function world(t, prefix = "waitdeck-single-") {
  const w = { env: { home: mkdtempSync(join(tmpdir(), prefix)), now: () => NOW, platform: "linux", run: () => assert.fail("must not run anything") }, rows: [thread()], sent: [], outcome: async () => ({ result: "delivered", detail: null }) };
  w.folder = join(w.env.home, ".waitdeck", "map-sent");
  w.adapter = {
    id: "t3", name: "T3 Code", detect: async () => ({ found: true, detail: null }),
    list: async () => w.rows, listFresh: async () => w.rows,
    send: async (_, id, text) => { w.sent.push(text); return w.outcome(); },
  };
  t.after(() => rm(w.env.home, { recursive: true, force: true }));
  return w;
}

/** The round server, as its page talks to it. */
async function round(t, w, options = {}) {
  const deck = createWaitdeck({ adapters: [w.adapter], env: w.env, allowReplies: true, ...options });
  const port = await deck.listen(0);
  t.after(() => deck.server.close());
  const url = `http://127.0.0.1:${deck.server.address().port ?? port}`;
  const headers = { Authorization: `Bearer ${deck.token}`, Origin: url, "Content-Type": "application/json" };
  const state = async () => (await (await fetch(`${url}/api/state`, { headers })).json()).sessions[0];
  return {
    state,
    /** Settles once the server has the whole of the next reply, however slow this computer is. */
    arrives: () => new Promise((ok) => {
      const hear = (req) => { if (req.method !== "POST") return; deck.server.off("request", hear); req.on("end", () => setImmediate(ok)); };
      deck.server.on("request", hear);
    }),
    async send(attempt, more = {}) {
      const { id, rev } = await state();
      return (await fetch(`${url}/api/send`, { method: "POST", headers, body: JSON.stringify({ id, rev, text: "sigue", attempt, ...more }) })).json();
    },
  };
}

/** The map service and its button. */
async function map(t, w) {
  const service = createMapService({ env: w.env, key: () => TOKEN, resume: () => true, adapter: w.adapter });
  const port = await service.listen(0);
  t.after(() => service.server.close());
  const call = async (path, method, body = "") => (await fetch(`http://127.0.0.1:${port}/map/v1/${path}`, {
    method, body: body || undefined,
    headers: { Authorization: signRequest({ token: TOKEN, method, path: `/map/v1/${path}`, body, now: w.env.now() }), Origin: "null", "Content-Type": "application/json" },
  })).json();
  return {
    async resume(attempt = "map") {
      const { resume } = (await call("state", "GET")).projects[0].groups[0].threads[0];
      return call("resume", "POST", JSON.stringify({ id: "cut", rev: resume.rev, attempt, lang: "es" }));
    },
  };
}

function held(w) {
  let release, entered;
  const started = new Promise((ok) => { entered = ok; });
  const answer = new Promise((ok) => { release = ok; });
  w.outcome = () => { entered(); return answer; };
  return { started, release };
}

const until = async (check) => { while (!check()) await new Promise((ok) => setTimeout(ok, 5)); };

test("a look taken before the first try ended does not count: only one given after it sends again, once", async (t) => {
  for (const state of ["done", "error"]) {
    const w = world(t);
    w.rows = [thread("run-1", { state })];
    const deck = await round(t, w), lost = held(w);
    const one = deck.send("one");
    await lost.started;
    // The page was reloaded, its person saw nothing yet and said it had not arrived.
    const there = deck.arrives(), two = deck.send("two", { over: "one" });
    await there;
    lost.release({ result: "failed", detail: DOUBT });
    assert.equal((await one).detail, DOUBT, state);
    assert.deepEqual(await two, { result: "failed", detail: DOUBT, text: "sigue" }, state);
    assert.equal(w.sent.length, 1, state);
    w.outcome = async () => ({ result: "delivered", detail: null });
    assert.equal((await deck.send("three", { over: "two" })).result, "delivered", state);
    assert.equal(w.sent.length, 2, state);
  }
});

test("the map and the round at once, in either order, send one message to the interrupted thread", async (t) => {
  const w = world(t), deck = await round(t, w), page = await map(t, w);
  const turn = (i) => {
    w.rows = [thread(`run-${i}`, { moment: `turn ${i}` })];
    w.env.now = () => NOW + i * 10_000; // past what both keep of the last reading
  };
  for (let i = 1; i <= 30; i++) {
    turn(i);
    const mapFirst = () => [page.resume(`m${i}`), deck.send(`r${i}`)];
    const roundFirst = () => [deck.send(`r${i}`), page.resume(`m${i}`)];
    let answers;
    if (i % 3 === 0) answers = await Promise.all(mapFirst());
    else if (i % 3 === 1) answers = await Promise.all(roundFirst());
    else {
      // one after the other: the first is done when the second comes
      const [first, second] = i % 2 ? [page, deck] : [deck, page];
      const press = (who, n) => (who === page ? who.resume(n) : who.send(n));
      answers = [await press(first, `a${i}`), await press(second, `b${i}`)];
    }
    assert.equal(w.sent.length, i, `turn ${i}`);
    assert.deepEqual(answers.map((a) => a.result).sort(), ["delivered", "failed"], `turn ${i}`);
    assert.equal(answers.find((a) => a.result === "failed").detail, DOUBT);
  }
});

test("two round servers send one message between them", async (t) => {
  const w = world(t), a = await round(t, w), b = await round(t, w);
  const answers = await Promise.all([a.send("one"), b.send("two")]);
  assert.deepEqual(answers.map((x) => x.result).sort(), ["delivered", "failed"]);
  assert.equal(w.sent.length, 1);
});

test("two processes race for the same turns, and each turn has one winner", async (t) => {
  const w = world(t), go = join(w.env.home, "go");
  const code = `
    const { claimSending } = await import(${JSON.stringify(SENT_MARKS)});
    const { existsSync, writeFileSync } = await import("node:fs");
    const [home, who, looked] = process.argv.slice(1);
    const now = () => (looked ? Number(looked) : 2);
    const checks = new Map();
    if (looked) for (let i = 0; i < 200; i++) {
      const seen = { at: now() };
      if (claimSending({ home, now }, { nativeId: "cut", place: { lastRun: "run-" + i } }, undefined, seen)) throw Error("missing original");
      checks.set(i, seen);
    }
    writeFileSync(home + "/ready" + who, "");
    while (!existsSync(home + "/go")) await new Promise((ok) => setTimeout(ok, 1));
    const won = [];
    for (let i = 0; i < 200; i++) if (claimSending({ home, now }, { nativeId: "cut", place: { lastRun: "run-" + i } }, checks.get(i))) won.push(i);
    console.log(JSON.stringify(won));`;
  const race = async (looked) => {
    const runs = ["a", "b"].map((who) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", code, "--", w.env.home, who, looked], { stdio: ["ignore", "pipe", "inherit"] });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      return new Promise((ok, fail) => child.on("error", fail).on("close", (status) => (status ? fail(new Error(`status ${status}`)) : ok(JSON.parse(out)))));
    });
    await until(() => ["a", "b"].every((who) => readdirSync(w.env.home).includes(`ready${who}`)));
    writeFileSync(go, "");
    const [a, b] = await Promise.all(runs);
    for (const file of ["go", "readya", "readyb"]) rmSync(join(w.env.home, file));
    assert.deepEqual([...a, ...b].sort((x, y) => x - y), Array.from({ length: 200 }, (_, i) => i));
  };
  await race("");
  // and again over what both now see as left by a dead process, which a person has looked at
  await race(String(2 + 60 * 60_000));
  assert.equal(readdirSync(w.folder).length, 400);
});

test("a sure failure can be retried from either side; a doubt cannot without looking, also after a restart", async (t) => {
  const w = world(t);
  let deck = await round(t, w), page = await map(t, w);
  w.outcome = async () => ({ result: "failed", detail: "send_failed" });
  assert.equal((await page.resume()).detail, "send_failed");
  assert.equal((await deck.send("one")).detail, "send_failed");
  assert.deepEqual(readdirSync(w.folder), []);
  w.outcome = async () => { throw new Error("the reply was lost"); };
  assert.equal((await deck.send("two")).detail, DOUBT);
  assert.equal(w.sent.length, 3);
  w.outcome = async () => ({ result: "delivered", detail: null });
  deck = await round(t, w);
  page = await map(t, w);
  assert.equal((await page.resume()).detail, DOUBT);
  assert.equal((await deck.send("three")).detail, DOUBT);
  assert.equal((await deck.send("four", { over: "somebody else's" })).detail, DOUBT);
  assert.equal(w.sent.length, 3);
  // The server that was just started told of the doubt, and its person says they looked.
  assert.equal((await deck.send("five", { over: "three" })).result, "delivered");
  assert.equal(w.sent.length, 4);
  assert.equal((await page.resume("again")).detail, DOUBT);
});

test("having looked sends nothing while the map's sending is under way, and once after it ends", async (t) => {
  const w = world(t), deck = await round(t, w), page = await map(t, w), slow = held(w);
  let tick = 0;
  w.env.now = () => NOW + tick++; // what comes later has a later time
  const resumed = page.resume();
  await slow.started;
  assert.equal((await deck.send("one")).detail, DOUBT);
  assert.equal((await deck.send("two", { over: "one" })).detail, DOUBT);
  assert.equal(w.sent.length, 1);
  slow.release({ result: "failed", detail: DOUBT });
  assert.equal((await resumed).detail, DOUBT);
  w.outcome = async () => ({ result: "delivered", detail: null });
  // The look behind "two" was taken while it was going out. The next one is not.
  assert.equal((await deck.send("three", { over: "two" })).detail, DOUBT);
  assert.equal(w.sent.length, 1);
  assert.equal((await deck.send("four", { over: "three" })).result, "delivered");
  assert.equal(w.sent.length, 2);
});

test("two servers with the same clock cannot use the same check for two uncertain retries", async t => {
  for (const state of ["done", "error"]) {
    const w = world(t);
    w.rows = [thread("one", { state })];
    w.outcome = async () => ({ result: "failed", detail: DOUBT });
    const a = await round(t, w), b = await round(t, w);
    assert.equal((await a.send("first")).detail, DOUBT);
    assert.equal((await b.send("observed")).detail, DOUBT);
    assert.equal((await a.send("retry", { over: "first" })).detail, DOUBT);
    assert.equal(w.sent.length, 2);
    // Both files now say 'done' with the exact same timestamp. B checked only the first.
    assert.equal((await b.send("late", { over: "observed" })).detail, DOUBT);
    assert.equal(w.sent.length, 2, state);
    w.outcome = async () => ({ result: "delivered" });
    assert.equal((await b.send("checked-again", { over: "late" })).result, "delivered");
    assert.equal(w.sent.length, 3);
    assert.equal((await a.send("stale", { over: "retry" })).detail, DOUBT);
    assert.equal(w.sent.length, 3);
  }
});

test("a check made while another process was sending cannot cross its completion in the same millisecond", async t => {
  const w = world(t), a = await round(t, w), b = await round(t, w), slow = held(w);
  const pending = a.send("in-flight");
  await slow.started;
  assert.equal((await b.send("observed")).detail, DOUBT);
  slow.release({ result: "failed", detail: DOUBT });
  await pending;
  w.outcome = async () => ({ result: "delivered" });
  assert.equal((await b.send("old", { over: "observed" })).detail, DOUBT);
  assert.equal(w.sent.length, 1);
  assert.equal((await b.send("checked", { over: "old" })).result, "delivered");
  assert.equal(w.sent.length, 2);
});

test("after a definite failure elsewhere, only a new check of the empty slot can claim it, once", async t => {
  const w = world(t), a = await round(t, w), b = await round(t, w), c = await round(t, w), slow = held(w);
  const pending = a.send("in-flight");
  await slow.started;
  for (const other of [b, c]) assert.equal((await other.send("observed")).detail, DOUBT);
  slow.release({ result: "failed", detail: "send_failed" });
  assert.equal((await pending).detail, "send_failed");
  w.outcome = async () => ({ result: "delivered" });
  for (const other of [b, c]) assert.equal((await other.send("empty", { over: "observed" })).detail, DOUBT);
  w.env.now = () => NOW + 300_000;
  for (const other of [b, c]) assert.equal((await other.send("expired", { over: "empty" })).detail, DOUBT);
  assert.equal(w.sent.length, 1);
  const results = await Promise.all([b, c].map(other => other.send("retry", { over: "expired" })));
  assert.equal(results.filter(x => x.result === "delivered").length, 1);
  assert.equal(w.sent.length, 2);
  assert.equal((await (await round(t, w)).state()).turnReceipt, "delivered");
});

test("a server whose clock is behind the observed receipt cannot confirm its absence", async t => {
  const w = world(t), a = await round(t, w);
  w.outcome = async () => ({ result: "failed", detail: DOUBT });
  assert.equal((await a.send("first")).detail, DOUBT);
  w.env.now = () => NOW - 1;
  const b = await round(t, w);
  assert.equal((await b.send("behind")).detail, DOUBT);
  w.outcome = async () => ({ result: "delivered" });
  assert.equal((await b.send("still-behind", { over: "behind" })).detail, DOUBT);
  w.env.now = () => NOW;
  assert.equal((await b.send("fresh", { over: "still-behind" })).detail, DOUBT);
  assert.equal(w.sent.length, 1);
  assert.equal((await b.send("checked", { over: "fresh" })).result, "delivered");
  assert.equal(w.sent.length, 2);
});

test("a stale or clock-reversed absence check asks again, including when a fresh read stalled", async t => {
  for (const [age, lateRead] of [[300_000, false], [-1, false], [301_000, true]]) {
    const w = world(t), a = await round(t, w);
    w.outcome = async () => ({ result: "failed", detail: DOUBT });
    assert.equal((await a.send("first")).detail, DOUBT);
    if (lateRead) w.adapter.read = async () => { w.env.now = () => NOW + age; return w.rows[0]; };
    else w.env.now = () => NOW + age;
    w.outcome = async () => ({ result: "delivered" });
    assert.equal((await a.send("old", { over: "first" })).detail, DOUBT, String(age));
    assert.equal(w.sent.length, 1);
    w.env.now = () => NOW + Math.max(0, age);
    if (age < 0) assert.equal((await a.send("corrected", { over: "old" })).detail, DOUBT);
    assert.equal((await a.send("new", { over: age < 0 ? "corrected" : "old" })).result, "delivered");
    assert.equal(w.sent.length, 2);
  }
});

test("a note left under way by a process that died gives way to a look, and only after a long time", async (t) => {
  for (const [age, goes] of [[60_000, false], [60 * 60_000, true]]) {
    const w = world(t), deck = await round(t, w), slow = held(w);
    void (await map(t, w)).resume().catch(() => {});
    await slow.started;
    w.env.now = () => NOW + age;
    assert.equal((await deck.send("one")).detail, DOUBT);
    w.outcome = async () => ({ result: "delivered", detail: null });
    assert.equal((await deck.send("two", { over: "one" })).result, goes ? "delivered" : "failed", `${age} ms`);
    assert.equal(w.sent.length, goes ? 2 : 1);
    slow.release({ result: "delivered", detail: null });
  }
});

test("the file the map kept before still stops a second message, from the round too", async (t) => {
  const w = world(t), deck = await round(t, w), page = await map(t, w);
  const file = join(w.env.home, ".waitdeck", "map-sent.json");
  await page.resume();
  const [mark] = readdirSync(w.folder);
  rmSync(w.folder, { recursive: true });
  writeFileSync(file, JSON.stringify({ app: "waitdeck-map", sent: [mark] }));
  assert.equal((await deck.send("one")).detail, DOUBT);
  assert.equal((await deck.send("two", { over: "one" })).detail, DOUBT);
  writeFileSync(file, "{damaged");
  assert.equal((await (await round(t, w)).send("three")).detail, "send_failed"); // one that remembers nothing
  assert.equal(w.sent.length, 1);
});

test("what cannot be noted is not sent, and an empty note lets nothing out", async (t) => {
  const w = world(t), deck = await round(t, w);
  mkdirSync(join(w.env.home, ".waitdeck"));
  writeFileSync(w.folder, "a file where the folder goes");
  assert.equal((await deck.send("one")).detail, "send_failed");
  assert.equal((await (await map(t, w)).resume()).detail, "send_failed");
  assert.equal(w.sent.length, 0);
  rmSync(w.folder);
  await deck.send("two");
  const [mark] = readdirSync(w.folder);
  writeFileSync(join(w.folder, mark), "");
  const restarted = await round(t, w);
  assert.equal((await restarted.send("three")).detail, DOUBT);
  assert.equal((await restarted.send("four", { over: "three" })).detail, DOUBT);
  assert.equal(w.sent.length, 1);
  assert.equal(readFileSync(join(w.folder, mark), "utf8"), "");
});

test("a round without permission writes nothing, even for an ordinary T3 thread", async (t) => {
  const w = world(t);
  w.rows = [thread("run-1", { state: "done" })];
  const readOnly = await round(t, w, { allowReplies: false });
  assert.deepEqual(await readOnly.send("one"), { error: "replies_off" });
  w.rows = [thread("run-2")];
  assert.deepEqual(await readOnly.send("two"), { error: "replies_off" });
  assert.throws(() => readdirSync(join(w.env.home, ".waitdeck")), { code: "ENOENT" });
  assert.equal(w.sent.length, 0);
});

for (const state of ["done", "working"]) test("two servers and a restart cannot repeat a T3 " + state + " reply", async t => {
  const w = world(t);
  w.rows = [thread("run-1", { state, reply: state === "working" ? "queued" : "now" })];
  const a = await round(t, w), b = await round(t, w);
  const answer = { result: state === "working" ? "queued" : "delivered", detail: null };
  w.outcome = async () => answer;
  const results = await Promise.all([a.send("one"), b.send("two")]);
  assert.equal(w.sent.length, 1);
  assert.equal(results.filter(r => r.result === answer.result).length, 1);
  assert.equal(results.filter(r => r.detail === DOUBT).length, 1);
  const restart = await round(t, w);
  assert.equal((await restart.send("after-restart")).detail, DOUBT);
  assert.equal((await restart.send("early-over", { over: "after-restart" })).detail, DOUBT);
  assert.equal(w.sent.length, 1);
  assert.equal((await restart.state()).turnReceipt, answer.result);
  const files = readdirSync(w.folder);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[\w-]{43}$/);
  assert.equal(readFileSync(join(w.folder, files[0]), "utf8"), answer.result + " " + NOW);
  w.rows[0].moment = ["new-message", "run-1", ["queued-question"]];
  const moved = await round(t, w);
  assert.equal((await moved.state()).turnReceipt, undefined);
  assert.deepEqual(await moved.send("new-turn"), answer);
  assert.equal(w.sent.length, 2);
});

test("cosmetic T3 changes keep the same confirmed turn locked, with or without a message id", async t => {
  for (const moment of [undefined, ["message-1", "run-1", [], null, null, "message-1", null]]) {
    const w = world(t);
    w.rows = [thread("run-1", { state: "done", moment })];
    assert.equal((await (await round(t, w)).send("a")).result, "delivered");
    w.rows = [thread("run-1", { state: "done", moment, lastText: " It stopped. " })];
    assert.equal((await (await round(t, w)).send("b")).detail, DOUBT);
    assert.equal(w.sent.length, 1);
    w.rows = [thread("run-2", { state: "done", moment })];
    assert.equal((await (await round(t, w)).send("c")).result, "delivered");
  }
});

test("a known failure allows a retry even with an accented home path", async (t) => {
  const w = world(t, "waitdeck-Año-");
  const deck = await round(t, w);
  w.outcome = async () => ({ result: "failed", detail: "send_failed" });
  assert.equal((await deck.send("one")).detail, "send_failed");
  assert.deepEqual(readdirSync(w.folder), []);
  w.outcome = async () => ({ result: "delivered", detail: null });
  assert.equal((await deck.send("two")).result, "delivered");
  assert.equal(w.sent.length, 2);
});

test("all tabs see only a confirmed receipt for the exact revision until the agent moves", async (t) => {
  for (const result of ["queued", "delivered", "failed"]) {
    const w = world(t);
    w.rows = [thread("one", { state: "done", lastText: "Should I publish this?" })];
    const deck = await round(t, w);
    const first = await deck.state();
    const g = held(w), post = deck.send("test-attempt", { text: "private synthetic draft" });
    await g.started;
    assert.equal((await deck.state()).turnReceipt, undefined);
    g.release({ result, detail: result === "failed" ? "check_thread_before_retry" : null });
    await post;
    const after = await deck.state();
    assert.equal(after.rev, first.rev);
    assert.equal(after.turnReceipt, result === "failed" ? undefined : result);
    assert.doesNotMatch(JSON.stringify(after), /private synthetic draft|test-attempt/);
    w.rows = [thread("two", { state: "done", lastText: "Should I archive this?" })];
    w.env.now = () => NOW + 10000;
    const next = await deck.state();
    assert.notEqual(next.rev, first.rev);
    assert.equal(next.turnReceipt, undefined);
    assert.equal(w.sent.length, 1);
  }
});
