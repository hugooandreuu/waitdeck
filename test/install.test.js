// Installing and updating the map: what stays when it goes well and when it does not. The rest is in
// install-others.test.js and install-cli.test.js, because Node runs files at the same time and the tests inside one in turn.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { connector, install, places, renewKey, setResume, status, stopService, uninstall } from "../src/map/install.js";
import { writeMapPage } from "../src/map/open.js";
import { isRunning } from "../src/map/service.js";
import { ROOT, pause, freePort, json, up, world, edition, DEAD } from "./helpers/install.js";

test("a home given by hand never reaches the real Startup folder", () => {
  const home = join(tmpdir(), "nowhere");
  assert.ok(places({ home }).startup.startsWith(home));
});

test("install, repeat and update with the service on, then uninstall twice", async (t) => {
  const { base, p, port } = await world(t);
  await install(p, { port });
  assert.deepEqual(await status(p), { installed: true, autostart: "installed copy", running: true, resume: false, t3: "unknown" });
  assert.deepEqual(connector(p).args.slice(0, 2), [p.script, "mcp"]);
  const first = readFileSync(p.config, "utf8"), pid = readFileSync(p.pid, "utf8");

  await setResume(p, true);
  const newer = join(base, "newer");
  for (const part of ["package.json", "LICENSE", "bin", "src", "ui"]) cpSync(join(ROOT, part), join(newer, part), { recursive: true });
  writeFileSync(join(newer, "ui", "added.txt"), "new");
  await install(p, { port: await freePort(), source: newer });
  assert.ok(existsSync(join(p.app, "ui", "added.txt")));
  assert.deepEqual(json(p.config), { ...JSON.parse(first), resume: true });
  assert.notEqual(readFileSync(p.pid, "utf8"), pid);
  assert.equal(await up(p), true);
  assert.deepEqual(readdirSync(p.dir).sort(), ["app", "map.json", "map.pid"]);
  assert.deepEqual(readdirSync(join(p.startup, "..")), [basename(p.startup)]);

  await setResume(p, false);
  assert.equal(readFileSync(p.config, "utf8"), first);

  assert.deepEqual(await uninstall(p), ["start at sign-in", "running service", "installed copy"]);
  assert.equal(await up(p), false);
  assert.deepEqual(readdirSync(p.dir), ["map.json"]);
  assert.equal(existsSync(p.startup), false);
  assert.deepEqual(await uninstall(p), []);
  writeFileSync(p.sent, JSON.stringify({ app: "waitdeck-map", sent: ["m".repeat(43)] }));
  writeMapPage({ home: p.home, platform: process.platform });
  assert.deepEqual(await uninstall(p, { all: true }), ["record of what was sent", "map page", "port and key"]);
  assert.equal(existsSync(p.dir), false);
  assert.deepEqual(await uninstall(p, { all: true }), []);
});

test("a copy that fails halfway leaves the previous one working", async (t) => {
  const { base, p, port } = await world(t);
  await install(p, { port });
  const pid = readFileSync(p.pid, "utf8"), boot = readFileSync(p.startup);
  const half = join(base, "half");
  for (const part of ["package.json", "LICENSE", "bin", "src"]) cpSync(join(ROOT, part), join(half, part), { recursive: true });
  await assert.rejects(install(p, { source: half }), /nothing was changed/);
  assert.equal(readFileSync(p.pid, "utf8"), pid);
  assert.equal(await up(p), true);
  assert.deepEqual(readdirSync(p.dir).sort(), ["app", "map.json", "map.pid"]);

  // one that copies and loads but whose service does not start
  cpSync(join(ROOT, "ui"), join(half, "ui"), { recursive: true });
  writeFileSync(join(half, "bin", "waitdeck-map.js"), 'process.exit(process.argv[2] === "help" ? 0 : 1);\n');
  await assert.rejects(install(p, { source: half }), /did not start/);
  assert.deepEqual(readFileSync(p.startup), boot);
  for (const end = Date.now() + 8_000; !await up(p) && Date.now() < end;) await pause(150);
  assert.equal(await up(p), true);
  assert.deepEqual(readdirSync(p.dir).filter((name) => name.startsWith("app")), ["app"]);
});

test("a run cut at any moment does not block the next one, which goes back to the last copy that worked", async (t) => {
  const { base, p, port } = await world(t);
  mkdirSync(p.next, { recursive: true }); // cut before its first file
  await install(p, { port });
  // cut right after the swap: a new copy that never started, and the good one aside
  mkdirSync(p.work);
  cpSync(p.app, p.previous, { recursive: true });
  writeFileSync(join(p.previous, "good.txt"), "");
  writeFileSync(p.script, "process.exit(1);\n");
  const broken = join(base, "broken");
  for (const part of ["package.json", "LICENSE", "bin", "src", "ui"]) cpSync(join(ROOT, part), join(broken, part), { recursive: true });
  writeFileSync(join(broken, "bin", "waitdeck-map.js"), 'process.exit(process.argv[2] === "help" ? 0 : 1);\n');
  await assert.rejects(install(p, { source: broken }), /did not start/);
  assert.ok(existsSync(join(p.app, "good.txt")));
  for (const end = Date.now() + 8_000; !await up(p) && Date.now() < end;) await pause(150);
  assert.equal(await up(p), true);
});

test("an update without its page is not taken for good", async (t) => {
  const { base, p, port } = await world(t);
  await install(p, { port });
  const pid = readFileSync(p.pid, "utf8"), bare = join(base, "bare");
  for (const part of ["package.json", "LICENSE", "bin", "src", "ui"]) cpSync(join(ROOT, part), join(bare, part), { recursive: true });
  rmSync(join(bare, "ui", "map.html"));
  await assert.rejects(install(p, { source: bare }), /nothing was changed/);
  assert.equal(readFileSync(p.pid, "utf8"), pid);
  assert.ok(existsSync(join(p.app, "ui", "map.html")));
  assert.equal(await up(p), true);
});

test("a \"previous\" that is not ours, or does not work, never takes the place of the good copy", async (t) => {
  const { base, p, port } = await world(t);
  await install(p, { port });
  const dead = edition(base, "dead", (f) => writeFileSync(join(f, "bin", "waitdeck-map.js"), DEAD));
  mkdirSync(p.previous, { recursive: true });
  writeFileSync(join(p.previous, ".waitdeck-installed"), "mine");
  await assert.rejects(install(p, { source: dead }), /was not made by waitdeck-map/);
  assert.equal(readFileSync(join(p.previous, ".waitdeck-installed"), "utf8"), "mine");
  assert.equal(await up(p), true);
  // ours, but left half removed
  cpSync(join(p.app, ".waitdeck-installed"), join(p.previous, ".waitdeck-installed"));
  writeFileSync(join(p.app, "good.txt"), "");
  await assert.rejects(install(p, { source: dead }), /did not start/);
  assert.ok(existsSync(join(p.app, "good.txt")));
  for (const end = Date.now() + 8_000; !await up(p) && Date.now() < end;) await pause(150);
  assert.equal(await up(p), true);
});

test("an update whose page would not carry the key is not taken for good", async (t) => {
  const { base, p, port } = await world(t);
  await install(p, { port });
  const pid = readFileSync(p.pid, "utf8");
  const source = edition(base, "keyless", (f) => { const page = join(f, "ui", "map.html"); writeFileSync(page, readFileSync(page, "utf8").replace("__WAITDECK_KEY__", "")); });
  await assert.rejects(install(p, { source }), /nothing was changed/);
  assert.equal(readFileSync(p.pid, "utf8"), pid);
});

test("a key that the first versions sent is changed once, and the port and the permission stay", async (t) => {
  const { p, port } = await world(t);
  mkdirSync(p.dir, { recursive: true });
  const old = "k".repeat(43);
  writeFileSync(p.config, JSON.stringify({ port, token: old, resume: true }));
  await install(p);
  const now = json(p.config);
  assert.notEqual(now.token, old);
  assert.deepEqual({ ...now, token: old }, { port, token: old, resume: true, signed: true });
  assert.equal(await isRunning({ port, token: old }), false);
  assert.equal(await up(p), true);
  await install(p);
  assert.deepEqual(json(p.config), now);
});

test("the connector starts the service again when it is off", async (t) => {
  const { p, port } = await world(t);
  await install(p, { port });
  await stopService(p);
  assert.equal(await up(p), false);
  const line = (id, method, params) => `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`;
  const out = spawnSync(process.execPath, connector(p).args, { encoding: "utf8", timeout: 30_000, input: line(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {} }) + line(2, "tools/call", { name: "open_map", arguments: {} }) });
  assert.ok(out.stdout.includes('"id":2'), out.stderr);
  assert.equal(await up(p), true);
});

test("the permission and the new key, changed at the same time, are both kept", async (t) => {
  const { p, port } = await world(t);
  mkdirSync(p.dir, { recursive: true });
  const old = "k".repeat(43);
  for (let i = 0; i < 20; i++) {
    writeFileSync(p.config, JSON.stringify({ port, token: old }));
    await Promise.all(i % 2 ? [setResume(p, true), renewKey(p)] : [renewKey(p), setResume(p, true)]);
    const { token, ...rest } = json(p.config);
    assert.notEqual(token, old);
    assert.deepEqual(rest, { port, signed: true, resume: true });
  }
});
