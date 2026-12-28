import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { session } from "../src/adapters/util.js";
import { buildMap, lineOf } from "../src/map/data.js";
import { createMcp, mapPage } from "../src/map/mcp.js";
import { createMapService, isRunning, readConfig } from "../src/map/service.js";
import { ask, LATE_MS, PROOF, signAnswer, signRequest } from "../src/map/sign.js";

const NOW = Date.parse("2026-03-10T12:00:00.000Z");
const back = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const thread = (id, fields = {}, place = {}) => session("t3", id, {
  title: id, state: "done", since: back(10), createdAt: back(100), lastActivityAt: back(10), lastText: "It is done and the tests pass.", turns: [{ asked: `do ${id}` }], ...fields,
  place: { environmentId: "env", projectId: "p", projectName: "Shop", groupId: null, groupName: null, visitedAt: back(5), endedAt: back(10), accounts: {}, ...place },
});
/** What the page sends: a request signed at the time these tests live in. */
const signed = (token, path, method = "GET", body = "") => signRequest({ token, method, path: `/map/v1/${path}`, body, now: NOW });
const all = (map) => map.projects.flatMap((p) => p.groups.flatMap((g) => g.threads));
const only = (...sessions) => all(buildMap({ sessions, now: NOW }))[0];
const interrupted = (fields = {}, place = {}) => thread("cut", { state: "error", reply: "now", ...fields }, place);

async function resumeService(t, send = async () => ({ result: "delivered" })) {
  const token = "k".repeat(43), env = { home: mkdtempSync(join(tmpdir(), "waitdeck-resume-")), now: () => NOW };
  t.after(() => rmSync(env.home, { recursive: true, force: true }));
  const fixture = { home: env.home, enabled: false, sessions: [interrupted()], sent: [], stale: null, onList() {} };
  const adapter = {
    detect: async () => ({ found: true }),
    list: async () => fixture.stale ?? fixture.sessions,
    listFresh: async () => { fixture.onList(); return fixture.sessions; },
    send: async (_, id, message) => { fixture.sent.push([id, message]); return send(); },
  };
  let url;
  fixture.start = async () => {
    const service = createMapService({ env, key: () => token, resume: () => fixture.enabled, adapter });
    fixture.port = await service.listen(0);
    t.after(() => service.server.close());
    url = `http://127.0.0.1:${fixture.port}/map/v1/`;
  };
  await fixture.start();
  fixture.state = () => fetch(url + "state", { headers: { Authorization: signed(token, "state"), Origin: "null" } }).then((res) => res.json());
  fixture.call = (body, headers = {}, method = "POST") => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return fetch(url + "resume", { method, headers: { Authorization: signed(token, "resume", method, text), Origin: "null", "Content-Type": "application/json", ...headers }, body: text });
  };
  fixture.body = async () => ({ id: "cut", rev: all(await fixture.state())[0].resume.rev, attempt: "one", lang: "es" });
  return fixture;
}

test("resuming is opt-in and accepts only a small authenticated JSON request", async (t) => {
  const f = await resumeService(t);
  assert.equal((await f.state()).canResume, false);
  assert.equal(all(await f.state())[0].resume, undefined);
  assert.equal((await f.call({})).status, 403);
  f.enabled = "true";
  assert.equal((await f.state()).canResume, false);
  f.enabled = true;
  assert.equal((await f.state()).canResume, true);
  const body = await f.body();
  for (const [headers, status] of [
    [{ Origin: "https://elsewhere.test" }, 403],
    [{ Authorization: "" }, 401], [{ "Content-Type": "text/plain" }, 415],
  ]) assert.equal((await f.call(body, headers)).status, status);
  const raw = (headers, chunks) => new Promise((ok, fail) => {
    const req = request({ host: "127.0.0.1", port: f.port, method: "POST", path: "/map/v1/resume", headers }, (res) => {
      res.resume();
      res.on("end", () => ok(res.statusCode));
    }).on("error", fail);
    for (const chunk of chunks) req.write(chunk);
    req.end();
  });
  assert.equal(await raw({ Host: "elsewhere.test", Authorization: signed("k".repeat(43), "resume", "POST", JSON.stringify(body)), "Content-Type": "application/json" }, [JSON.stringify(body)]), 403);
  assert.equal(await raw({ Authorization: signed("k".repeat(43), "resume", "POST", JSON.stringify(body)), "Content-Type": "application/json" }, [JSON.stringify(body)]), 403); // no page sends without an origin
  assert.equal(await raw({ Origin: "null", Authorization: signed("k".repeat(43), "resume", "POST", " ".repeat(600)), "Content-Type": "application/json" }, [" ".repeat(300), " ".repeat(300)]), 413);
  const pre = await f.call(undefined, { "Access-Control-Request-Method": "POST" }, "OPTIONS");
  assert.deepEqual([pre.status, pre.headers.get("access-control-allow-origin"), pre.headers.get("access-control-allow-methods"),
    pre.headers.get("access-control-allow-headers")], [204, "null", "POST", "Authorization, Content-Type"]);
  for (const malformed of ["{", { ...body, lang: "fr" }, { ...body, text: "Other message" }, { ...body, attempt: "" }, { ...body, rev: null }])
    assert.equal((await f.call(malformed)).status, 400);
  assert.equal((await f.call(" ".repeat(600))).status, 413);
  assert.equal(f.sent.length, 0);
  assert.deepEqual(await (await f.call(body)).json(), { result: "delivered", detail: null });
  assert.deepEqual(f.sent, [["cut", "sigue"]]);
});

test("resuming rechecks the visible thread, its queue, account and revision against a fresh snapshot", async (t) => {
  const f = await resumeService(t);
  f.enabled = true;
  const body = await f.body();
  for (const rows of [[], [interrupted({ closed: true })], [interrupted({ queued: true })],
    [interrupted({ stopped: true })], [interrupted({ pendingSteer: true })],
    [interrupted({ state: "working" })], [interrupted({ moment: "new" })],
    [interrupted({ title: "Mapa" }, { pinned: true })], [interrupted({}, { nextAccount: "other" })],
    [interrupted(), thread("helper", { state: "waiting_input", parentId: "t3:cut" })],
    [interrupted({ stateReason: "quota" }, { autoResume: true })]]) {
    f.sessions = rows;
    assert.equal((await f.call(body)).status, 409);
  }
  assert.equal(f.sent.length, 0);
  f.sessions = [interrupted()];
  assert.equal((await f.call({ ...body, lang: "en" })).status, 200);
  assert.deepEqual(f.sent, [["cut", "continue"]]);
});

test("the quota of the selected account blocks both the button and a stale request", async (t) => {
  const f = await resumeService(t);
  f.enabled = true;
  const account = "selected";
  const cut = interrupted({ stateReason: "quota" }, { nextAccount: account, accounts: { previous: { cutAt: back(5) } } });
  const limit = (resetAt) => thread("other", { closed: true }, { accounts: { [account]: { cutAt: back(4), resetAt } } });
  f.sessions = [cut];
  const body = await f.body();
  assert.equal(all(await f.state())[0].resume.quota, null);
  for (const until of [null, back(-30)]) {
    f.sessions = [cut, limit(until)];
    const refused = await f.call(body);
    assert.deepEqual([refused.status, await refused.json()], [409, { error: "quota" }]);
    assert.deepEqual(all(await f.state())[0].resume.quota, { account: "Selected", until });
  }
  f.sessions = [cut, limit(back(1))];
  assert.equal((await f.call(body)).status, 200);
  assert.equal(f.sent.length, 1);
});

test("a delivered or uncertain resume survives parallel clicks and new attempts, and a sure failure can be retried", async (t) => {
  let outcome = { result: "failed", detail: "send_failed" }, release, entered;
  const f = await resumeService(t, async () => { entered?.(); return outcome; });
  f.enabled = true;
  const body = await f.body();
  assert.deepEqual(await (await f.call(body)).json(), outcome);
  outcome = new Promise((ok) => { release = ok; });
  const started = new Promise((ok) => { entered = ok; });
  const calls = [f.call(body), f.call({ ...body, attempt: "another-map", lang: "en" })];
  await started;
  const uncertain = { result: "failed", detail: "check_thread_before_retry" };
  release(uncertain);
  for (const response of await Promise.all(calls)) assert.deepEqual(await response.json(), uncertain);
  assert.deepEqual(await (await f.call({ ...await f.body(), attempt: "reloaded" })).json(), uncertain);
  assert.equal(f.sent.length, 2);
  f.sessions = [interrupted({ moment: "new revision" })];
  outcome = { result: "delivered" };
  // The current view can be cached. A stale revision can only replay its prior answer.
  const rev = all(buildMap({ sessions: f.sessions, now: NOW, canResume: true }))[0].resume.rev;
  for (const attempt of ["one", "two"]) assert.equal((await (await f.call({ ...body, rev, attempt })).json()).result, "delivered");
  assert.equal(f.sent.length, 3);
});

test("a cut turn whose message is in doubt gets no second one after a restart, another account or a new revision", async (t) => {
  let send = async () => { throw new Error("the reply was lost"); };
  const f = await resumeService(t, () => send());
  const uncertain = { result: "failed", detail: "check_thread_before_retry" };
  const press = async () => (await f.call(await f.body())).json();
  f.enabled = true;
  f.sessions = [interrupted({}, { lastRun: "run-1" })];
  assert.deepEqual(await press(), uncertain);
  send = async () => ({ result: "delivered" });
  for (const row of [interrupted({}, { lastRun: "run-1" }), interrupted({}, { lastRun: "run-1", nextAccount: "other" }),
    interrupted({ moment: "a message without a turn" }, { lastRun: "run-1" })]) {
    f.sessions = [row];
    await f.start();
    assert.deepEqual(await press(), uncertain);
  }
  assert.equal(f.sent.length, 1);
  f.sessions = [interrupted({ moment: "next" }, { lastRun: "run-2" })];
  await f.start();
  assert.equal((await press()).result, "delivered");
  assert.equal(f.sent.length, 2);
  const folder = join(f.home, ".waitdeck", "map-sent");
  for (const name of readdirSync(folder)) assert.doesNotMatch(name + readFileSync(join(folder, name), "utf8"), /cut|run-/);
});

test("nothing is sent when it cannot be noted, and a sure failure leaves no note", async (t) => {
  let outcome = { result: "failed", detail: "invalid_reply" };
  const f = await resumeService(t, async () => outcome);
  const file = join(f.home, ".waitdeck", "map-sent.json");
  f.enabled = true;
  mkdirSync(join(f.home, ".waitdeck"));
  writeFileSync(file, "{damaged");
  assert.equal((await (await f.call(await f.body())).json()).detail, "send_failed");
  assert.equal(f.sent.length, 0);
  rmSync(file);
  assert.deepEqual(await (await f.call(await f.body())).json(), outcome);
  assert.deepEqual(readdirSync(join(f.home, ".waitdeck", "map-sent")), []);
  await f.start();
  outcome = { result: "queued" };
  assert.equal((await (await f.call(await f.body())).json()).result, "queued");
});

test("sending looks at the threads as they are now, and the permission still counts after looking", async (t) => {
  const f = await resumeService(t);
  f.enabled = true;
  const body = await f.body();
  f.stale = f.sessions;
  f.sessions = [interrupted({ state: "working" })];
  assert.equal((await f.call(body)).status, 409);
  f.sessions = f.stale;
  f.onList = () => { f.enabled = false; };
  assert.equal((await f.call(body)).status, 403);
  f.enabled = true;
  f.onList = () => { throw new Error("locked"); };
  assert.equal((await (await f.call(body)).json()).detail, "send_failed");
  assert.equal(f.sent.length, 0);
  // What was sent shows at once: the map that was read before it is not served again.
  f.onList = () => {};
  assert.equal((await f.call(body)).status, 200);
  f.stale = [interrupted({ state: "working" })];
  assert.equal(all(await f.state())[0].state, "working");
});

test("the line of a thread is how its answer opens, without code, tables, folders or addresses", () => {
  assert.equal(lineOf("## Result\n\n| a | b |\n|---|---|\n\n**Published** in [the site](https://x.test/a). More later."), "Published in the site. More later.");
  assert.equal(lineOf("```js\nsecret()\n```\nOk. I changed C:\\Users\\ana\\work\\file.js and /home/ana/work/other.js today."), "Ok. I changed file.js and other.js today.");
  assert.equal(lineOf("See https://host.test/?key=1 for the whole of the report."), "See … for the whole of the report.");
  assert.equal(lineOf(""), "");
  const long = lineOf("word ".repeat(100));
  assert.ok(long.length <= 140 && long.endsWith("word…"));
});

test("the line of a thread takes time in step with its text, however odd the text is", () => {
  const took = (text) => { const at = performance.now(); lineOf(text); return performance.now() - at; };
  for (const unit of ["[", "![", "[a](", "[a](<", "![a](", "](", "`", "```\n", "/", "a/", "C:/", "~/", "https://", "*_", " ", "\n", "a.", "("]) {
    const small = took(unit.repeat(10_000 / unit.length)), large = took(unit.repeat(40_000 / unit.length));
    // Four times the text: in step it is about four times as long, squared it is sixteen. The margin is for a slow computer.
    assert.ok(large < 9 * small + 250 && large < 5000, `${JSON.stringify(unit)}: ${small.toFixed()} ms, then ${large.toFixed()} ms`);
  }
});

test("links, pictures and paths read as their words", () => {
  assert.equal(lineOf("Read [the page](https://en.wikipedia.org/wiki/Set_(maths)) before you go on."), "Read the page) before you go on.");
  assert.equal(lineOf("![a chart](chart.png)Done: [notes](<my notes (1).md>) and /srv/app/log/ are ready."), "Done: notes and log/ are ready.");
  assert.equal(lineOf("Look in /tmp and in ~/work//app//main.js for the rest of it."), "Look in /tmp and in main.js for the rest of it.");
});

test("each state, and which ones are for the user", () => {
  const is = (t, state, yours) => assert.deepEqual([t.state, t.yours], [state, yours]);
  is(only(thread("a", { state: "waiting_permission" })), "permission", true);
  is(only(thread("a", { state: "waiting_input" })), "input", true);
  is(only(thread("a", { state: "working" })), "working", false);
  is(only(thread("a", { state: "error", stateReason: "interrupted" })), "cut", true);
  is(only(thread("a", { state: "error", stateReason: "quota" })), "quota", true);
  is(only(thread("a", { lastText: "Both are ready. Do I delete the old one?" })), "asks", true);
  is(only(thread("a")), "done", false);
  is(only(thread("a", {}, { visitedAt: back(20) })), "unseen", false);
  is(only(thread("a", {}, { visitedAt: null })), "unseen", false);
  is(only(thread("a", { state: "unknown", turns: [] })), "new", false);
  is(only(thread("a", { state: "unknown" })), "unknown", false);
});

test("a subagent is a number of its parent, and its permission is the parent's", () => {
  const child = thread("c", { parentId: "t3:a", state: "working" }), stuck = thread("d", { parentId: "t3:c", state: "waiting_permission", since: back(3) });
  const map = buildMap({ sessions: [thread("a"), child, stuck], now: NOW });
  assert.equal(all(map).length, 1);
  assert.deepEqual([all(map)[0].agents, all(map)[0].state, all(map)[0].since], [1, "permission", back(3)]);
});

test("a closed subagent asks for nothing, and an open one at work keeps its parent working unless the parent asks", () => {
  const child = (fields) => thread("c", { parentId: "t3:a", ...fields });
  assert.equal(only(thread("a"), child({ state: "waiting_input", closed: true })).state, "done");
  assert.deepEqual([only(thread("a"), child({ state: "working" })).state, only(thread("a"), child({ state: "working", closed: true })).agents], ["working", 0]);
  assert.equal(only(thread("a", { lastText: "Both are ready. Do I delete the old one?" }), child({ state: "working" })).state, "asks");
});

test("closed, snoozed and the map's own thread stay out; what is old and seen is marked", () => {
  const map = buildMap({ now: NOW, sessions: [thread("closed", { closed: true }), thread("later", {}, { snoozedUntil: back(-60) }),
    thread("Mapa", {}, { pinned: true }), thread("old", { since: back(600) }), thread("fresh")] });
  assert.deepEqual(all(map).map((t) => [t.title, t.old]), [["fresh", false], ["old", true]]);
  assert.equal(map.totals.open, 2);
});

test("project, group and thread keep the order of what presses, and ungrouped goes last", () => {
  const g = (id) => ({ groupId: id, groupName: id });
  const map = buildMap({ now: NOW, sessions: [thread("x", { state: "error" }), thread("y", {}, g("Quiet")), thread("z", { state: "waiting_input" }, g("Busy")), thread("w", {}, g("Busy"))] });
  assert.deepEqual(map.projects[0].groups.map((x) => [x.name, x.threads.map((t) => t.title)]), [["Busy", ["z", "w"]], ["Quiet", ["y"]], [null, ["x"]]]);
});

test("an account is out of quota until its next good turn or its reset", () => {
  const ran = (id, seen, fields) => thread(id, fields, { accounts: { one: seen } });
  const cut = ran("a", { cutAt: back(10), resetAt: back(-30) }, { state: "error", stateReason: "quota" });
  const quota = (...s) => buildMap({ sessions: s, now: NOW, names: { one: "Mine" } }).quota;
  assert.deepEqual(quota(cut), [{ account: "Mine", until: back(-30) }]);
  assert.deepEqual(quota(cut, ran("b", { goodAt: back(2) }, { closed: true })), []);
  assert.equal(quota(cut, ran("b", { goodAt: back(20) })).length, 1);
  assert.equal(quota(cut, ran("b", {}, { state: "error", stateReason: "interrupted" })).length, 1); // a turn that was stopped proves nothing
  assert.equal(quota({ ...cut, state: "working" }).length, 1); // trying again proves nothing either, until it ends well
  assert.deepEqual(quota(ran("a", { cutAt: back(70), resetAt: back(1) })), []);
  const unsaid = ran("a", { cutAt: back(300), resetAt: null });
  assert.deepEqual(quota(unsaid), [{ account: "Mine", until: null }], "no hour is made up");
  assert.deepEqual(quota(unsaid, ran("b", { goodAt: back(2) })), []);
  assert.deepEqual(quota(ran("a", { cutAt: back(8 * 1440), resetAt: null })), [], "no window lasts longer than a week");
  const vague = ran("b", { cutAt: back(9), resetAt: null });
  assert.deepEqual(quota(cut, vague), [{ account: "Mine", until: back(-30) }], "a later cut without an hour keeps the one already told");
  assert.deepEqual(quota(ran("a", { cutAt: back(10), resetAt: back(1) }), vague), []);
  assert.deepEqual(quota(ran("a", { cutAt: back(70), resetAt: back(60) }), vague), [{ account: "Mine", until: null }], "a window that was over says nothing of a new cut");
});

test("a cut review is told until another one replaces it", () => {
  const cut = thread("r", { title: "Review the page", parentId: "t3:a", state: "error", createdAt: back(50) });
  assert.equal(only(thread("a"), cut).reviewCut, true);
  assert.equal(only(thread("a"), cut, thread("s", { title: "Second review", parentId: "t3:a", createdAt: back(40) })).reviewCut, false);
});

test("the address is the one T3 Code follows from a frame, and nothing private travels", () => {
  const map = buildMap({ sessions: [thread("a.b", { cwd: "C:\\private", lastText: "Fine.\n\nprivate words", edits: [{ path: "private.js" }] })], now: NOW });
  assert.equal(all(map)[0].href, "https://app.t3.codes/threads/env/a%2Eb");
  assert.ok(!JSON.stringify(map).includes("private"));
});

test("the service answers only this computer, a frame without origin and the key", async (t) => {
  const token = "k".repeat(43), env = { home: "nowhere", now: () => NOW };
  const service = createMapService({ env, key: () => token, adapter: { detect: async () => ({ found: true }), list: async () => [thread("a")] } });
  const port = await service.listen(0);
  t.after(() => service.server.close());
  const call = (method, headers, path = "/map/v1/state") => new Promise((ok, fail) => {
    request({ host: "127.0.0.1", port, method, path, agent: false, headers }, (res) => { let body = ""; res.on("data", (d) => { body += d; }); res.on("end", () => ok({ code: res.statusCode, headers: res.headers, body })); }).on("error", fail).end();
  });
  const key = { get Authorization() { return signed(token, "state"); } }; // a new one each time
  const good = await call("GET", { ...key, Origin: "null" });
  assert.equal(good.code, 200);
  assert.equal(good.headers["access-control-allow-origin"], "null");
  assert.equal(JSON.parse(good.body).totals.open, 1);
  assert.equal((await call("GET", { Origin: "null" })).code, 401);
  assert.equal((await call("GET", { Origin: "null", Authorization: `Bearer ${token}` })).code, 401); // the bare key is no longer a way in
  assert.equal((await call("GET", { ...key, Origin: "https://evil.test" })).code, 403);
  assert.equal((await call("GET", { ...key, Host: `evil.test:${port}` })).code, 403);
  assert.equal((await call("POST", { ...key, Origin: "null" })).code, 405);
  assert.equal((await call("GET", key, "/map/v1/other")).code, 404);
  const pre = await call("OPTIONS", { Origin: "null", "Access-Control-Request-Headers": "authorization" });
  assert.deepEqual([pre.code, pre.headers["access-control-allow-methods"], pre.headers["access-control-allow-headers"]], [204, "GET", "Authorization"]);
  assert.equal(await isRunning({ port, token }), true);
  assert.equal(await isRunning({ port, token: "x".repeat(43) }), false);
});

test("whoever else has the port never receives the key, and is not taken for the service", async (t) => {
  const got = [], token = "k".repeat(43);
  const other = createServer((req, res) => { got.push(req.url + JSON.stringify(req.headers)); res.end('{"schema":1,"proof":"x"}'); });
  await new Promise((ok) => other.listen(0, "127.0.0.1", ok));
  t.after(() => other.close());
  assert.equal(await isRunning({ port: other.address().port, token }), false);
  assert.ok(got.length === 1 && !got[0].includes(token));
});

test("a signed request is good once, for its address, its body and half a minute, and not after a restart", async (t) => {
  const f = await resumeService(t), token = "k".repeat(43);
  f.enabled = true;
  const go = (path, Authorization, body) => fetch(`http://127.0.0.1:${f.port}/map/v1/${path}`, { method: body === undefined ? "GET" : "POST", body, headers: { Authorization, Origin: "null", "Content-Type": "application/json" } });
  const once = signed(token, "state"), first = await go("state", once);
  assert.equal(first.headers.get(PROOF), signAnswer(token, once.split(".")[1], 200, await first.text()));
  assert.equal(first.headers.get("access-control-expose-headers"), PROOF);
  const again = await go("state", once);
  assert.deepEqual([again.status, await again.text()], [425, ""]);
  assert.equal((await go("all", signed(token, "state"))).status, 401);
  assert.equal((await go("state", signed("x".repeat(43), "state"))).status, 401);
  for (const away of [-LATE_MS - 1, LATE_MS + 1]) assert.equal((await go("state", signRequest({ token, path: "/map/v1/state", now: NOW + away }))).status, 425);
  const body = JSON.stringify(await f.body());
  assert.equal((await go("resume", signed(token, "resume", "POST", body), body.replace('"es"', '"en"'))).status, 401);
  // Taken by whoever had the port, and used on the real service when it comes back.
  const kept = signRequest({ token, method: "POST", path: "/map/v1/resume", body, now: NOW - 5_000 });
  await f.start();
  assert.equal((await go("resume", kept, body)).status, 425);
  assert.equal(f.sent.length, 0);
});

test("the page signs like the service, never sends the key and believes only a signed answer", async (t) => {
  const token = "Ab-_".repeat(10) + "xyz", seen = [];
  const tab = browser(true, { token });
  const { createHash, createHmac, randomBytes } = await import("node:crypto");
  for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 70_001]) {
    tab.world.bytes = randomBytes(size);
    assert.equal(tab.run("base64(sha256(bytes))"), createHash("sha256").update(tab.world.bytes).digest("base64url"), `${size} bytes`);
  }
  tab.world.text = "ñ € 🙂\n".repeat(30);
  assert.equal(tab.run("sign(text)"), createHmac("sha256", token).update(tab.world.text).digest("base64url"));

  const service = createMapService({ env: { home: "nowhere", now: () => Date.now() }, key: () => token, adapter: { detect: async () => ({ found: true }), list: async () => [thread("a")] } });
  const port = await service.listen(0);
  t.after(() => service.server.close());
  tab.world.fetch = (url, options) => { seen.push(String(url) + JSON.stringify(options)); return fetch(url, { ...options, headers: { ...options.headers, Origin: "null" } }); }; // as a browser does
  tab.world.at = `http://127.0.0.1:${port}/map/v1/state`;
  assert.equal(await tab.run("call(at).then((r) => r.json().totals.open)"), 1);
  assert.equal(await tab.run('call(at.replace("state", "resume"), { method: "POST", body: "{}" }).then((r) => r.status)'), 403);
  assert.ok(seen.length === 2 && !seen.join().includes(token));

  // Somebody else in the port: an answer without proof, and a true one kept from another request.
  const kept = await ask({ port, token }, "/map/v1/state");
  assert.equal(kept.proved, true);
  for (const proof of [undefined, kept.headers.get(PROOF)]) {
    const other = createServer((req, res) => { seen.push(req.url + JSON.stringify(req.headers)); res.writeHead(200, proof && { [PROOF]: proof }); res.end(kept.text); });
    await new Promise((ok) => other.listen(0, "127.0.0.1", ok));
    t.after(() => other.close());
    tab.world.at = `http://127.0.0.1:${other.address().port}/map/v1/state`;
    assert.equal(await tab.run("call(at).then(() => 'believed', () => 'refused')"), "refused");
    assert.equal((await ask({ port: other.address().port, token }, "/map/v1/state")).proved, false);
  }
  assert.ok(!seen.join().includes(token));
});

test("a reader that fails gives a code, never its message", async (t) => {
  const token = "k".repeat(43);
  const service = createMapService({ env: { home: "nowhere", now: () => NOW }, key: () => token, adapter: { detect: async () => ({ found: true }), list: async () => { throw new Error("C:\\private"); } } });
  const port = await service.listen(0);
  t.after(() => service.server.close());
  const body = JSON.parse((await ask({ port, token }, "/map/v1/state", { now: NOW })).text);
  assert.deepEqual([body.error, body.projects], ["unreadable", []]);
});

test("the key stays the same after a restart, and a damaged file is told", (t) => {
  const env = { home: mkdtempSync(join(tmpdir(), "waitdeck-map-")), platform: process.platform };
  t.after(() => rmSync(env.home, { recursive: true, force: true }));
  const first = readConfig(env);
  assert.equal(first.resume, false);
  assert.deepEqual(readConfig(env), first);
  for (const resume of [true, false, "true", 1]) {
    writeFileSync(join(env.home, ".waitdeck", "map.json"), JSON.stringify({ ...first, resume }));
    assert.equal(readConfig(env).resume, resume === true);
  }
  writeFileSync(join(env.home, ".waitdeck", "map.json"), '{"port":1}');
  assert.throws(() => readConfig(env), /damaged/);
});

test("the connector offers one tool whose page may only reach the local service", async () => {
  let config = { port: 4321, token: "k".repeat(43) };
  let alive = true;
  const handle = createMcp({ config: () => config, version: "1", ensure: async () => alive });
  const ask = (method, params) => handle({ jsonrpc: "2.0", id: 1, method, params });
  assert.equal((await ask("initialize", { protocolVersion: "2025-06-18" })).result.protocolVersion, "2025-06-18");
  assert.equal(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  const [tool] = (await ask("tools/list")).result.tools;
  const [page] = (await ask("resources/read", { uri: tool._meta.ui.resourceUri })).result.contents;
  assert.equal(page.mimeType, "text/html;profile=mcp-app");
  assert.deepEqual(page._meta.ui.csp, { connectDomains: ["http://127.0.0.1:4321"] });
  assert.ok(page.text.includes(config.token) && page.text.includes("http://127.0.0.1:4321/map/v1/state") && !page.text.includes("__WAITDECK"));
  assert.equal((await ask("tools/call", { name: "open_map" })).result.isError, false);
  config = { ...config, token: "n".repeat(43) }; // a new key while the connector is still open
  assert.ok((await ask("resources/read", { uri: "ui://waitdeck/map.html" })).result.contents[0].text.includes(config.token));
  alive = false;
  assert.equal((await ask("tools/call", { name: "open_map" })).result.isError, true);
  assert.equal((await ask("tools/call", { name: "other" })).error.code, -32602);
  assert.equal((await ask("resources/read", { uri: "ui://other" })).error.code, -32002);
  assert.equal((await ask("constructor")).error.code, -32601);
});

test("the page asks for nothing from outside and never writes a conversation as HTML", () => {
  const page = mapPage({ port: 1, token: "k" });
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write|eval\(|<link|src=/.test(page));
  assert.ok(readFileSync(new URL("../ui/map.html", import.meta.url)).length < 60_000);
});

test("the map renders a sibling resume action, keeps it held, and remembers each attempt through redraws", async () => {
  const code = mapPage({ port: 1, token: "fixture" }).split("<script>")[1].split("\ndraw(true); read();")[0];
  const handlers = {}, nodes = new Map(), posts = [], timers = [];
  let finish, lose;
  const make = (tag) => ({
    tag, children: [], dataset: {}, style: {}, attrs: {}, textContent: "",
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    closest() { return this; },
    get firstChild() { return this.children[0]; },
  });
  const world = vm.createContext({
    navigator: { language: "es" }, URL, URLSearchParams, location: { search: "" }, AbortSignal, crypto, TextEncoder, TextDecoder, btoa,
    document: {
      documentElement: make("html"), createElement: make, addEventListener: (k, h) => { handlers[k] = h; },
      getElementById(id) { if (!nodes.has(id)) nodes.set(id, make("div")); return nodes.get(id); },
    },
    addEventListener: (k, h) => { handlers[k] = h; },
    ResizeObserver: class { observe() {} }, IntersectionObserver: class { observe() {} },
    setTimeout: (callback) => timers.push(callback),
    fetch: (url, options) => { posts.push([url.pathname, JSON.parse(options.body)]); return new Promise((ok, fail) => { finish = ok; lose = fail; }); },
  });
  const run = (source) => vm.runInContext(source, world);
  run(code);
  world.fixture = buildMap({ sessions: [interrupted({ title: "Test thread" })], now: NOW, canResume: true });
  run("let reads = 0; call = (url, options) => fetch(url, options); read = () => { reads++; }; size = branches = () => {}; data = fixture; draw(true);");
  const row = () => nodes.get("tree").children[0].children[1].children[0].children[1].children[0];
  const action = () => row().children[1];
  const click = () => handlers.click({ target: action() });
  const settle = async (res) => { finish(res); await new Promise(setImmediate); };
  assert.deepEqual(row().children.map((n) => n.tag), ["button", "button", "button"]);
  assert.equal(action().attrs["aria-label"], "Retomar · Test thread");
  const first = action();
  handlers.pointerdown();
  run("draw(true)");
  assert.equal(action(), first);
  click();
  handlers.pointerup();
  timers.shift()();
  assert.equal(action().textContent, "Enviando…");
  assert.deepEqual(posts.map(([path, body]) => [path, body.lang, Object.keys(body).sort()]), [
    ["/map/v1/resume", "es", ["attempt", "id", "lang", "rev"]],
  ]);
  run("draw(true)");
  click();
  assert.equal(posts.length, 1);
  await settle({ ok: true, json: () => ({ result: "failed", detail: "send_failed" }) });
  assert.equal(row().children[2].textContent, "No se pudo enviar");
  let prevented = false;
  handlers.keydown({ key: "Enter", target: action(), repeat: true, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  click();
  await settle({ status: 409, json: () => ({ error: "changed" }) });
  assert.equal(row().children[2].textContent, "El hilo cambió");
  assert.equal(run("reads"), 2);
  click();
  await settle({ ok: true, json: () => ({ result: "failed", detail: "check_thread_before_retry" }) });
  run("draw(true)");
  assert.equal(action().textContent, "Míralo en el hilo antes de repetir");
  click();
  assert.equal(posts.length, 3);

  const display = (sessions) => {
    world.fixture = buildMap({ sessions, now: NOW, canResume: true });
    run('lang = "en"; data = fixture; draw(true);');
  };
  display([interrupted({ moment: 1 }, { nextAccount: "a", accounts: { a: { cutAt: back(2) } } })]);
  assert.match(action().textContent, /no return time/);
  assert.equal(action().attrs["aria-disabled"], "true");
  click();
  assert.equal(posts.length, 3);
  display([interrupted({ stateReason: "quota" }, { autoResume: true })]);
  assert.deepEqual([action().tag, action().textContent], ["span", "Will resume automatically"]);
  display([interrupted({ moment: 2 })]);
  click();
  assert.equal(posts.at(-1)[1].lang, "en");
  await settle({ ok: true, json: () => ({ result: "delivered" }) });
  assert.equal(action().textContent, "Sent");
  run("data = { ...fixture, canResume: false }; draw(true);");
  assert.equal(action().className, "guide-trigger");
  assert.equal(action().dataset.resume, undefined);

  const arrive = (sessions) => {
    world.fixture = buildMap({ sessions, now: NOW, canResume: true });
    run("data = fixture; forget(); draw(true);");
  };
  const text = () => {
    assert.equal(row().children.at(-1).className, "guide-trigger");
    return row().children.slice(1, -1).map((n) => n.textContent);
  };
  arrive([interrupted({ moment: 3 })]);
  assert.deepEqual(text(), ["Resume"]); // "Sent" was about an earlier moment
  click();
  lose(new Error("the reply was lost"));
  await new Promise(setImmediate);
  arrive([interrupted({ moment: 3 })]);
  assert.deepEqual(text(), [run("w().check")]);
  click();
  assert.equal(posts.length, 5);
  arrive([interrupted({ moment: 3.5 })]);
  click();
  await settle({ status: 401 }); // not signed: it does not prove that nothing was sent
  assert.deepEqual(text(), [run("w().check")]);
  arrive([interrupted({ state: "working" })]);
  assert.deepEqual(text(), []);
  arrive([interrupted({ moment: 4 })]);
  assert.deepEqual(text(), ["Resume"]);
  click();
  await settle({ status: 409, json: () => ({ error: "changed" }) });
  arrive([interrupted({ moment: 5 })]);
  assert.deepEqual(text(), ["Resume", run("w().changed")]); // told once, next to the thread as it is now
  arrive([interrupted({ moment: 6 })]);
  assert.deepEqual(text(), ["Resume"]);
  click();
  await settle({ status: 409, json: () => ({ error: "quota" }) });
  assert.deepEqual(text(), ["Resume"]);
  run('trouble = "down"; draw(true);');
  assert.equal(action().attrs["aria-disabled"], "true");
  const before = posts.length;
  click();
  assert.equal(posts.length, before);
  run("trouble = null; draw(true);");
  // The key can be let go when the focus is already elsewhere.
  timers.length = 0;
  handlers.keydown({ key: "Enter", target: action(), repeat: false });
  assert.equal(run("held"), true);
  handlers.keyup({ key: "Enter", target: make("body") });
  timers.shift()();
  assert.equal(run("held"), false);
  arrive([interrupted({ moment: 7 })]);
  click();
  await settle({ ok: true, json: () => ({ result: "queued" }) });
  assert.equal(action().textContent, "Queued");
  assert.equal(action().attrs["aria-disabled"], "true");
});

const ID = "11111111-2222-4333-8444-555555555555";
const other = (app, id, fields = {}) => session(app, id, {
  title: `${app} work`, state: "done", since: back(10), lastActivityAt: back(10), cwd: "/work/api", lastText: "It is done and the tests pass.", turns: [{ asked: "do it" }], ...fields,
});

test("Claude Code and Codex share the tree: no ids that clash, a mark only with more than one, a command only for a sure id", () => {
  const map = buildMap({ now: NOW, canResume: true, sessions: [
    thread(ID, { state: "error", reply: "now" }), other("claude", ID, { state: "error", reply: "now" }), other("codex", ID), other("codex", "x; rm -rf ~") ] });
  const threads = all(map), by = Object.fromEntries(threads.map((t) => [t.id, t]));
  assert.deepEqual(Object.keys(by).sort(), [ID, `claude:${ID}`, `codex:${ID}`, "codex:x; rm -rf ~"].sort());
  assert.deepEqual([by[ID].app, by[`claude:${ID}`].app, by[`codex:${ID}`].app], ["T3 Code", "Claude Code", "Codex"]);
  assert.deepEqual([by[`claude:${ID}`].command, by[`codex:${ID}`].command, by["codex:x; rm -rf ~"].command, by[ID].command],
    [`claude --resume ${ID}`, `codex resume ${ID}`, undefined, undefined]);
  assert.ok(by[ID].resume && !by[`claude:${ID}`].resume && !by[`codex:${ID}`].resume);
  assert.equal(by[`codex:${ID}`].href, null);
  assert.equal(all(buildMap({ sessions: [other("claude", ID), other("claude", "b")], now: NOW }))[0].app, undefined);
  assert.equal(all(buildMap({ sessions: [thread("a")], now: NOW }))[0].app, undefined);
});

test("what nobody can mark as seen is not \"unseen\", and what was left long ago folds", () => {
  assert.equal(only(other("claude", "a")).state, "done");
  assert.equal(only(other("codex", "a", { since: back(600) })).old, true);
  assert.equal(only(other("codex", "a", { since: back(600), state: "unknown" })).old, true);
  assert.equal(only(other("codex", "a", { since: back(600), state: "error" })).old, false);
  assert.equal(only(thread("a", { since: back(600), state: "unknown" })).old, false);
  assert.equal(all(buildMap({ sessions: [other("claude", "a", { closed: true })], now: NOW })).length, 0);
});

test("a folder joins a T3 Code project only when it is surely the same, and no whole path travels", () => {
  const place = (projectId, projectName, id, cwd) => thread(id, { cwd }, { projectId, projectName });
  const names = (...sessions) => {
    const map = buildMap({ sessions, now: NOW });
    assert.ok(!/work|home|Users/i.test(JSON.stringify(map.projects.map((p) => [p.id, p.name]))), "no folders above the last one");
    return map.projects.map((p) => [p.name, p.groups.flatMap((g) => g.threads).length]).sort();
  };
  assert.deepEqual(names(place("p", "Shop", "a", "C:\\Work\\shop-code"), other("claude", "b", { cwd: "c:/work/shop-code/" })), [["Shop", 2]]);
  assert.deepEqual(names(place("p", "Shop", "a", "/work/shop"), other("claude", "b", { cwd: "/home/shop" })), [["Shop", 1], ["shop", 1]]);
  assert.deepEqual(names(place("p", "Shop", "a", "/work/x"), place("q", "Web", "c", "/work/x"), other("codex", "b", { cwd: "/work/x" })), [["Shop", 1], ["Web", 1], ["x", 1]]);
  assert.deepEqual(names(other("claude", "a", { cwd: "/work/api" }), other("codex", "b", { cwd: "/work/api" }), other("codex", "c", { cwd: "/home/api" })), [["api", 1], ["api", 2]]);
  assert.deepEqual(names(other("claude", "a", { cwd: null })), [["", 1]]);
});

const reader = (id, name, list, found = true) => ({ id, name, detect: async () => ({ found }), list });

async function mapService(t, options) {
  const token = "k".repeat(43);
  const service = createMapService({ env: { home: "nowhere", now: () => NOW }, key: () => token, ...options });
  const port = await service.listen(0);
  t.after(() => service.server.close());
  const call = (path, headers = {}) => fetch(`http://127.0.0.1:${port}/map/v1/${path}`, { headers: { Authorization: signed(token, path), Origin: "null", ...headers } });
  return { token, port, call };
}

test("every program is read at its own address, one that fails is named by its code and T3 Code's address does not change", async (t) => {
  const { token, call } = await mapService(t, {
    adapter: reader("t3", "T3 Code", async () => [thread("a")]),
    others: [reader("claude", "Claude Code", async () => [other("claude", ID)]),
      reader("codex", "Codex", async () => { throw new Error("C:\\private"); })],
  });
  const res = await call("all"), text = await res.text(), map = JSON.parse(text);
  assert.equal(res.headers.get("access-control-allow-origin"), "null");
  assert.deepEqual([map.error, map.failed, map.totals.open], [null, [{ app: "Codex", code: "unreadable" }], 2]);
  assert.ok(!text.includes("private") && !text.includes(token));
  const state = await (await call("state")).json();
  assert.deepEqual([all(state).map((x) => [x.id, x.app]), state.failed], [[["a", undefined]], undefined]);
  assert.equal((await call("all", { Authorization: "" })).status, 401);
  assert.equal((await call("all", { Origin: "https://evil.test" })).status, 403);
  assert.equal((await call("all?x=1")).status, 404);
});

test("with no program there is nothing to find, and one alone is enough", async (t) => {
  const missing = (id) => reader(id, id, async () => [], false);
  const none = await mapService(t, { adapter: missing("t3"), others: [missing("claude"), missing("codex")] });
  const empty = await (await none.call("all")).json();
  assert.deepEqual([empty.error, empty.failed], ["not_found", []]);
  const one = await mapService(t, { adapter: missing("t3"), others: [reader("claude", "Claude Code", async () => [other("claude", ID)]), missing("codex")] });
  const map = await (await one.call("all")).json();
  assert.deepEqual([map.error, map.failed, map.totals.open, map.canResume], [null, [], 1, false]);
  const broken = await mapService(t, { adapter: missing("t3"), others: [reader("codex", "Codex", async () => { throw Object.assign(new Error(), { code: "format_changed" }); })] });
  assert.equal((await (await broken.call("all")).json()).error, "format_changed");
});

test("a session that T3 Code started is not shown twice by the real readers", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "waitdeck-all-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const projects = join(home, ".claude", "projects", "x"), day = join(home, ".codex", "sessions", "2026", "03", "10");
  mkdirSync(projects, { recursive: true });
  mkdirSync(day, { recursive: true });
  const lines = (rows) => rows.map((row) => JSON.stringify({ timestamp: back(10), ...row })).join("\n") + "\n";
  for (const [id, entrypoint] of [[ID, "cli"], [ID.replace("1", "9"), "t3-code"]]) writeFileSync(join(projects, `${id}.jsonl`), lines([
    { type: "user", entrypoint, cwd: "/work/api", message: { content: "Fix the bug" } },
    { type: "assistant", message: { content: [{ type: "text", text: "Fixed." }], stop_reason: "end_turn" } }]));
  for (const [id, originator] of [[ID, "codex_cli_rs"], [ID.replace("1", "8"), "T3 Code"]]) writeFileSync(join(day, `rollout-${id}.jsonl`), lines([
    { type: "session_meta", payload: { id, originator, cwd: "/work/api" } },
    { type: "event_msg", payload: { type: "user_message", message: "Add a test" } }]));
  const service = createMapService({ env: { home, platform: "linux", now: () => Date.now(), run: async () => ({ code: 1, stdout: "" }) }, key: () => "k".repeat(43),
    adapter: reader("t3", "T3 Code", async () => [thread("a")]) });
  const port = await service.listen(0);
  t.after(() => service.server.close());
  const map = JSON.parse((await ask({ port, token: "k".repeat(43) }, "/map/v1/all")).text);
  assert.deepEqual(all(map).map((x) => x.id).sort(), ["a", `claude:${ID}`, `codex:${ID}`]);
  assert.deepEqual(map.failed, []);
});

/** The page's whole script in a made-up browser. `loose` is a tab of its own; otherwise T3 Code's frame. */
function browser(loose, { language = "es", clipboard, token = "fixture" } = {}) {
  const code = mapPage({ port: 1, token }).split("<script>")[1].split("</script>")[0];
  const handlers = {}, nodes = new Map(), asked = [], told = [], opened = [], written = [];
  const make = (tag) => ({
    tag, className: "", children: [], dataset: {}, style: {}, textContent: "",
    setAttribute() {}, append(...c) { this.children.push(...c); }, prepend(...c) { this.children.unshift(...c); }, replaceChildren(...c) { this.children = c; },
    closest() { return this; }, querySelector() { return null; }, querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, right: 0, top: 0, bottom: 0, height: 0 }; }, get firstChild() { return this.children[0]; },
  });
  const world = vm.createContext({
    navigator: { language, clipboard: { writeText: clipboard ?? (async (text) => { written.push(text); }) } }, URL, URLSearchParams, location: { search: "" }, AbortSignal, AbortController, crypto, TextEncoder, TextDecoder, btoa,
    document: { documentElement: make("html"), body: make("body"), createElement: make, createElementNS: (_, tag) => make(tag), visibilityState: "visible",
      addEventListener: (k, h) => { handlers[k] = h; }, querySelectorAll: () => [],
      getElementById(id) { if (!nodes.has(id)) nodes.set(id, make("div")); return nodes.get(id); } },
    addEventListener: (k, h) => { handlers[k] = h; }, innerWidth: 800,
    ResizeObserver: class { observe() {} }, IntersectionObserver: class { observe() {} },
    setTimeout: () => 0, clearTimeout: () => {},
    open: (...args) => opened.push(args),
    fetch: async (url) => { asked.push(String(url)); return { ok: false, status: 500 }; },
  });
  if (loose) vm.runInContext("var parent = globalThis", world);
  else world.parent = { postMessage: (message) => told.push(message.method) };
  vm.runInContext(code, world);
  const show = (sessions, extra = {}) => {
    world.fixture = { ...buildMap({ sessions, now: NOW }), ...extra };
    vm.runInContext("data = fixture; trouble = null; draw(true);", world);
  };
  const find = (node, test) => [node, ...node.children.flatMap((c) => (typeof c === "object" ? find(c, test) : []))].filter((n) => typeof n === "object" && test(n));
  const rows = () => find(nodes.get("tree"), (n) => n.className.startsWith("thread "));
  const texts = () => [...nodes.values()].flatMap((root) => find(root, () => true).map((n) => n.textContent));
  const click = (target) => handlers.click({ target });
  return { world, asked, told, opened, written, show, rows, texts, click, find, nodes, run: (source) => vm.runInContext(source, world) };
}

test("in a browser tab the page asks for every program, tells no parent, opens links apart and copies commands", async () => {
  const page = browser(true);
  await new Promise(setImmediate);
  assert.deepEqual(page.asked, ["http://127.0.0.1:1/map/v1/all"]);
  assert.match(page.texts().join(" "), /waitdeck-map open/);
  const hostile = "<img src=x onerror=alert(1)>";
  page.show([thread("a", { title: hostile }), other("codex", ID), other("claude", "no-command")], { failed: [{ app: "Codex", code: "timeout" }] });
  const row = (title) => page.rows().find((r) => r.title === title);
  assert.deepEqual([row(hostile).tag, row("codex work").tag, row("claude work").tag], ["button", "button", "div"]);
  assert.ok(page.texts().includes(hostile), "as text, never as HTML");
  assert.ok(page.texts().some((x) => x === "No se ha podido leer Codex (timeout)."));
  assert.ok(page.texts().some((x) => x.startsWith("Codex · terminado")));
  page.click(row(hostile));
  assert.deepEqual(page.opened, [["https://app.t3.codes/threads/env/a", "_blank", "noopener"]]);
  page.click(row("codex work"));
  await new Promise(setImmediate);
  assert.deepEqual(page.written, [`codex resume ${ID}`]);
  assert.ok(page.texts().some((x) => x.startsWith("Orden copiada")));
  assert.deepEqual([page.told, page.asked.length], [[], 1]);
});

test("a browser that refuses the clipboard shows the command, in its own language", async () => {
  const page = browser(true, { language: "en-GB", clipboard: async () => { throw new Error("denied"); } });
  page.show([other("claude", ID, { cwd: null })]);
  page.click(page.rows()[0]);
  await new Promise(setImmediate);
  assert.ok(page.texts().includes(`Copy by hand: claude --resume ${ID}`));
  assert.ok(page.texts().includes("No project"));
});

test("inside T3 Code the page is as before: it reads T3 Code alone, talks to its parent and every row is a button", async () => {
  const page = browser(false);
  await new Promise(setImmediate);
  assert.deepEqual(page.asked, ["http://127.0.0.1:1/map/v1/state"]);
  assert.ok(page.told.includes("ui/initialize"));
  page.show([thread("a", {}, { environmentId: null }), thread("b")]);
  assert.deepEqual(page.rows().map((r) => r.tag), ["button", "button"]);
  page.click(page.rows().find((r) => r.title === "b"));
  assert.ok(page.told.includes("ui/open-link"));
  assert.equal(page.opened.length, 0);
});

test("a turn that got its message is remembered however many came after it", async (t) => {
  const f = await resumeService(t);
  f.enabled = true;
  const press = async () => (await (await f.call(await f.body())).json());
  assert.equal((await press()).result, "delivered");
  for (let i = 0; i < 600; i++) writeFileSync(join(f.home, ".waitdeck", "map-sent", String(i).padStart(43, "x")), "done 0");
  f.sessions = [interrupted({ moment: "next" }, { lastRun: "run-2" })];
  await f.start();
  assert.equal((await press()).result, "delivered");
  f.sessions = [interrupted()];
  await f.start();
  assert.equal((await press()).detail, "check_thread_before_retry");
  assert.equal(f.sent.length, 2);
});

test("a folder that is not a text does not leave the map without an answer", () => {
  for (const cwd of [5, {}, ["x"], true]) assert.equal(all(buildMap({ sessions: [session("codex", ID, { title: "t", state: "done", cwd, branch: cwd, lastActivityAt: back(5), turns: [{ asked: "x" }] })], now: NOW })).length, 1);
});

test("a program that cannot be read says so in words, in both languages", () => {
  for (const [language, sentence] of [["es", "No se ha podido leer Codex (unreadable)."], ["en", "Codex could not be read (unreadable)."]]) {
    const page = browser(true, { language });
    page.show([thread("a")], { failed: [{ app: "Codex", code: "unreadable" }] });
    assert.ok(page.texts().includes(sentence), language);
  }
});

test("groups without a name do not take the map down, and code never becomes a line", () => {
  assert.equal(buildMap({ sessions: [thread("a", {}, { groupId: "1" }), thread("b", {}, { groupId: "2" })], now: NOW }).projects[0].groups.length, 2);
  for (const code of ["```js\nconst x = '```';\nsecret()\n```", "````md\n```\nsecret()\n```\n````", "~~~\n```\nsecret()\n~~~", "- ```js\n  secret()\n  ```"]) assert.equal(lineOf(`${code}\n\nAll of it is done and published.`), "All of it is done and published.");
});
