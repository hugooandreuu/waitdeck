import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { session } from "../src/adapters/util.js";
import { buildMap, lineOf } from "../src/map/data.js";
import { createMcp, mapPage } from "../src/map/mcp.js";
import { createMapService, isRunning, readConfig } from "../src/map/service.js";

const NOW = Date.parse("2026-03-10T12:00:00.000Z");
const back = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const thread = (id, fields = {}, place = {}) => session("t3", id, {
  title: id, state: "done", since: back(10), createdAt: back(100), lastActivityAt: back(10), lastText: "It is done and the tests pass.", turns: [{ asked: `do ${id}` }], ...fields,
  place: { environmentId: "env", projectId: "p", projectName: "Shop", groupId: null, groupName: null, visitedAt: back(5), endedAt: back(10), accounts: {}, ...place },
});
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
  const auth = { Authorization: `Bearer ${token}`, Origin: "null" };
  fixture.state = () => fetch(url + "state", { headers: auth }).then((res) => res.json());
  fixture.call = (body, headers = {}, method = "POST") => fetch(url + "resume", {
    method, headers: { ...auth, "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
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
  assert.equal(await raw({ Host: "elsewhere.test", Authorization: `Bearer ${"k".repeat(43)}`, "Content-Type": "application/json" }, [JSON.stringify(body)]), 403);
  assert.equal(await raw({ Authorization: `Bearer ${"k".repeat(43)}`, "Content-Type": "application/json" }, [JSON.stringify(body)]), 403); // no page sends without an origin
  assert.equal(await raw({ Origin: "null", Authorization: `Bearer ${"k".repeat(43)}`, "Content-Type": "application/json" }, [" ".repeat(300), " ".repeat(300)]), 413);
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
  assert.doesNotMatch(readFileSync(join(f.home, ".waitdeck", "map-sent.json"), "utf8"), /cut|run-/);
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
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), []);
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
  const key = { Authorization: `Bearer ${token}` };
  const good = await call("GET", { ...key, Origin: "null" });
  assert.equal(good.code, 200);
  assert.equal(good.headers["access-control-allow-origin"], "null");
  assert.equal(JSON.parse(good.body).totals.open, 1);
  assert.equal((await call("GET", { Origin: "null" })).code, 401);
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

test("a reader that fails gives a code, never its message", async (t) => {
  const token = "k".repeat(43);
  const service = createMapService({ env: { home: "nowhere", now: () => NOW }, key: () => token, adapter: { detect: async () => ({ found: true }), list: async () => { throw new Error("C:\\private"); } } });
  const port = await service.listen(0);
  t.after(() => service.server.close());
  const body = await (await fetch(`http://127.0.0.1:${port}/map/v1/state`, { headers: { Authorization: `Bearer ${token}` } })).json();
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
    navigator: { language: "es" }, URL, URLSearchParams, location: { search: "" }, AbortSignal, crypto,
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
  run("let reads = 0; read = () => { reads++; }; size = branches = () => {}; data = fixture; draw(true);");
  const row = () => nodes.get("tree").children[0].children[1].children[0].children[1].children[0];
  const action = () => row().children[1];
  const click = () => handlers.click({ target: action() });
  const settle = async (res) => { finish(res); await new Promise(setImmediate); };
  assert.deepEqual(row().children.map((n) => n.tag), ["button", "button"]);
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
  await settle({ ok: true, json: async () => ({ result: "failed", detail: "send_failed" }) });
  assert.equal(row().children[2].textContent, "No se pudo enviar");
  let prevented = false;
  handlers.keydown({ key: "Enter", target: action(), repeat: true, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  click();
  await settle({ status: 409, json: async () => ({ error: "changed" }) });
  assert.equal(row().children[2].textContent, "El hilo cambió");
  assert.equal(run("reads"), 2);
  click();
  await settle({ ok: true, json: async () => ({ result: "failed", detail: "check_thread_before_retry" }) });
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
  await settle({ ok: true, json: async () => ({ result: "delivered" }) });
  assert.equal(action().textContent, "Sent");
  run("data = { ...fixture, canResume: false }; draw(true);");
  assert.equal(action(), undefined);

  const arrive = (sessions) => {
    world.fixture = buildMap({ sessions, now: NOW, canResume: true });
    run("data = fixture; forget(); draw(true);");
  };
  const text = () => row().children.slice(1).map((n) => n.textContent);
  arrive([interrupted({ moment: 3 })]);
  assert.deepEqual(text(), ["Resume"]); // "Sent" was about an earlier moment
  click();
  lose(new Error("the reply was lost"));
  await new Promise(setImmediate);
  arrive([interrupted({ moment: 3 })]);
  assert.deepEqual(text(), [run("w().check")]);
  click();
  assert.equal(posts.length, 5);
  arrive([interrupted({ state: "working" })]);
  assert.deepEqual(text(), []);
  arrive([interrupted({ moment: 4 })]);
  assert.deepEqual(text(), ["Resume"]);
  click();
  await settle({ status: 409, json: async () => ({ error: "changed" }) });
  arrive([interrupted({ moment: 5 })]);
  assert.deepEqual(text(), ["Resume", run("w().changed")]); // told once, next to the thread as it is now
  arrive([interrupted({ moment: 6 })]);
  assert.deepEqual(text(), ["Resume"]);
  click();
  await settle({ status: 409, json: async () => ({ error: "quota" }) });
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
});
