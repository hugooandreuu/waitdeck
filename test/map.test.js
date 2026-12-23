import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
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
  assert.deepEqual(readConfig(env), first);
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
