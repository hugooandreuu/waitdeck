import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { connector, install, inT3Code, lockFile, places, renewKey, setResume, status, stopService, uninstall, writeStartup } from "../src/map/install.js";
import { writeMapPage } from "../src/map/open.js";
import { isRunning } from "../src/map/service.js";
import { ask } from "../src/map/sign.js";
import { FORMATS } from "../src/map/startup.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const windows = { skip: process.platform !== "win32" && "it is about something only Windows has" };
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const freePort = () => new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const up = async (p) => isRunning(json(p.config));

/** What the system does at sign-in with the file we leave it. */
function signIn(p) {
  if (process.platform === "win32") return execFileSync(join(process.env.SystemRoot, "System32", "cscript.exe"), ["//nologo", p.startup]);
  const [program, ...args] = FORMATS[process.platform === "darwin" ? "darwin" : "linux"].words(readFileSync(p.startup, "utf8"));
  spawn(program, args, { detached: true, stdio: "ignore" }).unref();
}

/** A home of its own, with a space, an accent and an apostrophe in its name. Whatever it starts is stopped at the end. */
async function world(t) {
  const base = mkdtempSync(join(tmpdir(), "wd "));
  const home = join(base, "Año O'Neil"), startup = join(base, "Inicio año");
  mkdirSync(home);
  const p = places({ home, startup });
  t.after(async () => { await stopService(p).catch(() => {}); rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  return { base, p, port: await freePort() };
}

/** A process that has nothing to do with the map. */
function stranger(t) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  t.after(() => child.kill());
  return child;
}
const alive = (child) => { try { process.kill(child.pid, 0); return true; } catch { return false; } };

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

test("an old process number that another program has now is never killed", async (t) => {
  const { p, port } = await world(t);
  const other = stranger(t);
  await install(p, { port });
  // the service is on, but the file names someone else
  writeFileSync(p.pid, String(other.pid));
  assert.equal(await stopService(p), true);
  assert.equal(await up(p), false);
  assert.equal(alive(other), true);
  // the service is off
  writeFileSync(p.pid, String(other.pid));
  assert.equal(await stopService(p), false);
  await uninstall(p);
  assert.equal(alive(other), true);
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

test("a port taken by another program: a first install leaves nothing behind", async (t) => {
  const { p } = await world(t);
  const other = createServer((socket) => socket.on("error", () => {})); // whoever asks may hang up
  const port = await new Promise((ok) => other.listen(0, "127.0.0.1", () => ok(other.address().port)));
  t.after(() => other.close());
  await assert.rejects(install(p, { port }), /did not start/);
  assert.equal(existsSync(p.startup), false);
  assert.deepEqual(readdirSync(p.dir), [], "the port that did not work is not kept either");
});

test("a folder or a startup file that is not ours is left alone", async (t) => {
  const { p, port } = await world(t);
  mkdirSync(p.app, { recursive: true });
  writeFileSync(join(p.app, "mine.txt"), "mine");
  await assert.rejects(install(p, { port }), /was not made by waitdeck-map/);
  await assert.rejects(uninstall(p), /was not made by waitdeck-map/);
  assert.ok(existsSync(join(p.app, "mine.txt")));
  mkdirSync(join(p.startup, ".."), { recursive: true });
  writeFileSync(p.startup, "something else", "utf16le");
  await assert.rejects(uninstall(p), /not written by waitdeck-map/);
  assert.ok(existsSync(p.startup));
});

test("from the command line, to the sign-in file and back, without ever printing the key", async (t) => {
  const { p, port } = await world(t);
  const where = ["--home", p.home, "--startup", join(p.startup, "..")];
  const run = (script, ...args) => execFileSync(process.execPath, [script, ...args, ...where], { encoding: "utf8" });
  const bin = join(ROOT, "bin", "waitdeck-map.js");
  let said = run(bin, "install", "--port", String(port));
  assert.ok(said.includes(p.script) && said.includes("Settings > Tools > MCP servers"));
  // the service that is on takes the permission without a restart
  const press = async () => {
    const { token } = json(p.config);
    return (await ask({ port, token }, "/map/v1/resume", { method: "POST", body: "{}", headers: { Origin: "null", "Content-Type": "application/json" } })).status;
  };
  assert.equal(await press(), 403);
  said += run(p.script, "allow-resume") + run(p.script, "status");
  assert.equal(await press(), 400);
  run(p.script, "no-resume");
  assert.equal(await press(), 403);
  run(p.script, "allow-resume");
  assert.match(said, /Resume allowed: +yes/);
  assert.match(said, /^Ready: +unknown: /m);
  assert.ok(!said.includes(json(p.config).token));

  // the file the system runs at sign-in starts the service
  await stopService(p);
  signIn(p);
  for (const end = Date.now() + 8_000; !await up(p) && Date.now() < end;) await pause(150);
  assert.equal(await up(p), true);

  // uninstall from the installed copy itself
  assert.match(run(p.script, "uninstall"), /installed copy/);
  assert.equal(existsSync(p.app), false);
  assert.equal(await up(p), false);
  assert.match(run(bin, "uninstall"), /nothing to remove/);
});

test("a Startup file of someone else stops install, uninstall and autostart before they touch anything", async (t) => {
  const { p, port } = await world(t);
  mkdirSync(join(p.startup, ".."), { recursive: true });
  const mine = Buffer.from('\ufeff\' see waitdeck-map.js\r\nMsgBox "hello"\r\n', "utf16le");
  writeFileSync(p.startup, mine);
  for (const action of [() => install(p, { port }), () => uninstall(p, { all: true }), async () => writeStartup(p, p.script)])
    await assert.rejects(action, /not written by waitdeck-map/);
  assert.deepEqual(readFileSync(p.startup), mine);
  assert.equal(existsSync(p.dir), false);
  if (process.platform !== "win32") return;
  // the one the first versions wrote is ours
  writeFileSync(p.startup, `\ufeffCreateObject("WScript.Shell").Run """${process.execPath}"" ""C:\\repo\\bin\\waitdeck-map.js"" serve --home ""${p.home}""", 0, False\r\n`, "utf16le");
  assert.equal((await status(p)).autostart, "another copy");
  assert.deepEqual(await uninstall(p), ["start at sign-in"]);
});

test("a Startup file that cannot be changed leaves the previous version on", windows, async (t) => {
  const { p, port } = await world(t);
  await install(p, { port });
  const boot = readFileSync(p.startup);
  writeFileSync(join(p.app, "old.txt"), "");
  // as if that version were one of those that send the key and do not change it
  const main = join(p.app, "bin", "waitdeck-map.js"), before = { port, token: "k".repeat(43) };
  writeFileSync(main, readFileSync(main, "utf8").replace("await renewKey(at)", "false"));
  writeFileSync(p.config, JSON.stringify(before));
  const powershell = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  // open for reading only by others: it can be read, not replaced
  const lock = spawn(powershell, ["-NoProfile", "-Command", "$f = [IO.File]::Open($env:WD_FILE, 'Open', 'Read', 'Read'); 'ready'; Start-Sleep 60"], { env: { ...process.env, WD_FILE: p.startup }, stdio: ["ignore", "pipe", "ignore"] });
  await new Promise((ok) => lock.stdout.once("data", ok));
  try { await assert.rejects(install(p)); } finally { const gone = new Promise((ok) => lock.once("exit", ok)); lock.kill(); await gone; }
  for (const end = Date.now() + 8_000; !await up(p) && Date.now() < end;) await pause(150);
  assert.equal(await up(p), true);
  assert.ok(existsSync(join(p.app, "old.txt")));
  assert.deepEqual(readFileSync(p.startup), boot);
  assert.deepEqual(json(p.config), before); // the new key is not for it: the next update makes another
  assert.equal(existsSync(p.work), false);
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

test("with a damaged map.json nothing is removed while the service may be on, and all of it once it is off", async (t) => {
  const { p, port } = await world(t);
  await install(p, { port });
  const good = readFileSync(p.config), before = readdirSync(p.dir).sort();
  writeFileSync(p.config, "{damaged");
  for (const options of [{}, { all: true }]) await assert.rejects(uninstall(p, options), /may still be on/);
  assert.deepEqual([readdirSync(p.dir).sort(), existsSync(p.startup)], [before, true]);
  writeFileSync(p.config, good);
  assert.equal(await up(p), true);
  run("uninstall"); // a new process: this one may reuse its connection to the service that is gone
  writeFileSync(p.config, "{damaged");
  assert.deepEqual(await uninstall(p), ["start at sign-in", "installed copy"]);
  // what is damaged may not be ours: it is left, and said
  const said = [];
  assert.deepEqual(await uninstall(p, { all: true, log: (line) => said.push(line) }), []);
  assert.ok(said.length === 1 && said[0].includes(p.config) && !said[0].includes("damaged"));
  assert.equal(readFileSync(p.config, "utf8"), "{damaged");
});

test("two installs at once: one is told to wait and the other ends well", async (t) => {
  const { p, port } = await world(t);
  const ends = await Promise.allSettled([install(p, { port }), install(p, { port })]);
  assert.deepEqual(ends.map((e) => e.status).sort(), ["fulfilled", "rejected"]);
  assert.match(ends.find((e) => e.reason).reason.message, /under way/);
  assert.deepEqual(readdirSync(p.dir).sort(), ["app", "map.json", "map.pid"]);
  assert.equal(await up(p), true);
});

test("a folder with % and &: it starts at sign-in, and updates itself while standing in its own folder", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "wd "));
  const p = places({ home: join(base, "%TEMP% & 100%"), startup: join(base, "%TEMP% & start") });
  mkdirSync(p.home);
  t.after(async () => { await stopService(p).catch(() => {}); rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  await install(p, { port: await freePort() });
  execFileSync(process.execPath, [p.script, "install", ...p.flags], { cwd: p.app, stdio: "pipe" });
  assert.equal((await status(p)).autostart, "installed copy");
  await stopService(p);
  signIn(p);
  for (const end = Date.now() + 8_000; !await up(p) && Date.now() < end;) await pause(150);
  assert.equal(await up(p), true);
});

test("autostart writes the same kind of file for any copy", async (t) => {
  const { p } = await world(t);
  writeStartup(p, join(p.home, "bin", "waitdeck-map.js"));
  assert.equal((await status(p)).autostart, "another copy");
});

test("what someone else left where the map keeps its things is never removed", async (t) => {
  const { p, port } = await world(t);
  await install(p, { port });
  const state = () => [readFileSync(p.pid, "utf8"), readdirSync(p.app).sort(), existsSync(p.startup)];
  const before = state();
  // in the place of each folder of an update: everything stops before it is touched
  for (const folder of [p.next, p.previous, p.gone]) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "mine.txt"), "mine");
    for (const action of [() => install(p), () => uninstall(p, { all: true })]) await assert.rejects(action, /was not made by waitdeck-map/);
    assert.equal(readFileSync(join(folder, "mine.txt"), "utf8"), "mine");
    assert.deepEqual(state(), before);
    assert.equal(await up(p), true);
    rmSync(p.work, { recursive: true });
  }
  writeFileSync(p.work, "mine");
  await assert.rejects(install(p), /was not made by waitdeck-map/);
  rmSync(p.work);
  // next to them, and with the names of the other files: all goes but that
  mkdirSync(p.work);
  const mine = [join(p.work, "mine.txt"), p.sent, p.page], said = [];
  for (const file of mine) writeFileSync(file, '["mine"]');
  await install(p);
  assert.deepEqual(await uninstall(p, { all: true, log: (line) => said.push(line) }), ["start at sign-in", "running service", "installed copy", "port and key"]);
  for (const file of mine) assert.equal(readFileSync(file, "utf8"), '["mine"]');
  assert.equal(said.length, 2);
  assert.deepEqual(readdirSync(p.dir).sort(), ["map-sent.json", "map.html", "waitdeck-map-work"]);
});

test("a Startup file that starts another program with a script of the same name is not ours", windows, async (t) => {
  const { p } = await world(t);
  mkdirSync(join(p.startup, ".."), { recursive: true });
  const other = Buffer.from(`\ufeffCreateObject("WScript.Shell").Run """C:\\Other\\Other.exe"" ""C:\\Other\\waitdeck-map.js"" serve", 0, False\r\n`, "utf16le");
  writeFileSync(p.startup, other);
  await assert.rejects(uninstall(p), /not written by waitdeck-map/);
  assert.deepEqual(readFileSync(p.startup), other);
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

test("uninstall takes back the permission to resume and keeps the port and the key", async (t) => {
  const { p, port } = await world(t);
  await install(p, { port });
  const { token } = json(p.config);
  await setResume(p, true);
  assert.deepEqual(await uninstall(p), ["permission to resume", "start at sign-in", "running service", "installed copy"]);
  assert.deepEqual(json(p.config), { port, token, signed: true });
});

test("the same folder by another way is locked too", async (t) => {
  const { base, p, port } = await world(t);
  const link = join(base, "link");
  symlinkSync(p.home, link, "junction");
  const ends = await Promise.allSettled([install(p, { port }), install(places({ home: link, startup: join(p.startup, "..") }), { port })]);
  assert.deepEqual(ends.map((e) => e.status).sort(), ["fulfilled", "rejected"]);
  assert.match(ends.find((e) => e.reason).reason.message, /under way/);
});

test("an option that would do nothing is refused, and a damaged map.json is never quoted", (t) => {
  const base = mkdtempSync(join(tmpdir(), "wd "));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, "bin", "waitdeck-map.js"), ...args, "--home", base], { encoding: "utf8" });
  assert.match(run("status", "--port", "4000").stderr, /--port only goes with "install"/);
  assert.match(run("status", "--all").stderr, /--all only goes with "uninstall"/);
  mkdirSync(join(base, ".waitdeck"));
  const key = "SECRETKEY".repeat(5);
  for (const text of [`${key}`, `{"port":1,"token":${key}`, "null"]) {
    writeFileSync(join(base, ".waitdeck", "map.json"), text);
    for (const command of ["serve", "allow-resume"]) {
      const { status, stdout, stderr } = run(command);
      assert.equal(status, 1);
      assert.match(stderr, /is damaged/);
      assert.doesNotMatch(stdout + stderr, /SECRET/);
    }
  }
});

/** A copy of the program to install from, with something changed. */
function edition(base, name, change) {
  const folder = join(base, name);
  for (const part of ["package.json", "LICENSE", "bin", "src", "ui"]) cpSync(join(ROOT, part), join(folder, part), { recursive: true });
  change(folder);
  return folder;
}
const DEAD = 'process.exit(process.argv[2] === "help" ? 0 : 1);\n';

test("a key inside a list is a damaged map.json, and nothing is removed with the service on", async (t) => {
  const { p, port } = await world(t);
  await install(p, { port });
  const good = readFileSync(p.config), { token } = json(p.config);
  writeFileSync(p.config, JSON.stringify({ port, token: [token] }));
  await assert.rejects(uninstall(p, { all: true }), /may still be on/);
  assert.ok(existsSync(p.pid) && existsSync(p.config) && existsSync(p.app));
  writeFileSync(p.config, good);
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

test("files and folders of someone else with our names do not stop --all, and stay", async (t) => {
  const { p } = await world(t);
  mkdirSync(p.sent, { recursive: true });
  writeFileSync(p.pid, "mine");
  writeFileSync(p.config, JSON.stringify({ port: await freePort(), token: "k".repeat(43) }));
  const said = [];
  assert.deepEqual(await uninstall(p, { all: true, log: (line) => said.push(line) }), ["port and key"]);
  assert.deepEqual(readdirSync(p.dir).sort(), ["map-sent.json", "map.pid"]);
  assert.equal(readFileSync(p.pid, "utf8"), "mine");
  assert.ok(said.some((line) => line.includes(p.sent)) && said.some((line) => line.includes(p.pid)));
  rmSync(p.sent, { recursive: true });
  writeFileSync(p.sent, "[]");
  await uninstall(p, { all: true });
  assert.equal(readFileSync(p.sent, "utf8"), "[]");
});

test("the start at sign-in of another home is not taken away", async (t) => {
  const { base, p, port } = await world(t);
  await install(p, { port });
  const boot = readFileSync(p.startup), other = places({ home: join(base, "other"), startup: join(p.startup, "..") });
  for (const action of [() => uninstall(other, { all: true }), () => install(other)]) await assert.rejects(action, /map of another folder/);
  assert.deepEqual(readFileSync(p.startup), boot);
  assert.equal(await up(p), true);
});

test("the same folder by another way is locked before it exists", async (t) => {
  const { base, p, port } = await world(t);
  const link = join(base, "link");
  symlinkSync(p.home, link, "junction");
  // each with its own Startup folder: only the lock can stop the second one
  const at = (home, name) => places({ home: join(home, "a", "b"), startup: join(base, name) });
  const one = at(p.home, "s1");
  const ends = await Promise.allSettled([install(one, { port }), install(at(link, "s2"), { port })]);
  await stopService(one).catch(() => {}); // before its folder is removed
  assert.match(ends.find((e) => e.reason)?.reason.message ?? "", /under way/);
  assert.equal(ends.filter((e) => e.status === "fulfilled").length, 1);
});

test("an update whose page would not carry the key is not taken for good", async (t) => {
  const { base, p, port } = await world(t);
  await install(p, { port });
  const pid = readFileSync(p.pid, "utf8");
  const source = edition(base, "keyless", (f) => { const page = join(f, "ui", "map.html"); writeFileSync(page, readFileSync(page, "utf8").replace("__WAITDECK_KEY__", "")); });
  await assert.rejects(install(p, { source }), /nothing was changed/);
  assert.equal(readFileSync(p.pid, "utf8"), pid);
});

test("a map.pid of someone else is never written over", async (t) => {
  const { p, port } = await world(t);
  mkdirSync(p.dir);
  writeFileSync(p.pid, "mine");
  await assert.rejects(install(p, { port }), /map\.pid was not written by waitdeck-map/);
  assert.deepEqual(readdirSync(p.dir), ["map.pid"]);
  writeFileSync(p.config, JSON.stringify({ port, token: "k".repeat(43) }));
  const child = spawn(process.execPath, [join(ROOT, "bin", "waitdeck-map.js"), "serve", ...p.flags], { stdio: "ignore" });
  t.after(() => child.kill());
  for (const end = Date.now() + 10_000; !(await up(p)) && Date.now() < end;) await pause(100);
  assert.equal(await up(p), true);
  await pause(300); // it is written after the port is open
  assert.equal(readFileSync(p.pid, "utf8"), "mine");
});

test("the start at sign-in belongs to a folder, not to the way its name is written", { skip: process.platform === "darwin" && "the Mac takes both names for one folder" }, async (t) => {
  const { base, p } = await world(t);
  const at = (name) => places({ home: join(base, name), startup: join(p.startup, "..") });
  const one = at("\u0130"), two = at("i\u0307"), link = at("link");
  mkdirSync(one.home);
  mkdirSync(two.home);
  symlinkSync(one.home, link.home, "junction");
  writeStartup(one, one.script);
  await assert.rejects(uninstall(two), /map of another folder/);
  assert.ok(existsSync(one.startup));
  assert.deepEqual(await uninstall(link), ["start at sign-in"]);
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

/** A home written for another system: its startup file is made and read back without that system. */
function at(t, platform) {
  const base = mkdtempSync(join(tmpdir(), "wd "));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return { base, p: places({ home: join(base, "h"), startup: join(base, "boot"), platform }) };
}

test("each system has its own startup file in its own place", () => {
  const home = join(tmpdir(), "nowhere");
  assert.equal(places({ home, platform: "darwin" }).startup, join(home, "Library", "LaunchAgents", "dev.waitdeck.map.plist"));
  assert.equal(places({ home, platform: "linux" }).startup, join(home, ".config", "autostart", "waitdeck-map.desktop"));
});

const STRANGE = join("a b", "Año O'Neil", "%h & $x", "bin", "waitdeck-map.js");

for (const platform of ["darwin", "linux"]) test(`${platform}: the startup file gives back the words it was made from, and anything else is left alone`, (t) => {
  const { base, p } = at(t, platform);
  const script = join(base, STRANGE);
  writeStartup(p, script);
  const text = readFileSync(p.startup, "utf8");
  const words = FORMATS[platform].words(text);
  assert.deepEqual(words.slice(1), [script, "serve", ...p.flags]);
  assert.match(words[0], /node/);
  // changed by hand, or someone else's
  const made = (list) => FORMATS[platform].render(list);
  for (const other of [`${text}extra\n`, text.replaceAll("serve", "shell"), "mine", made(["/usr/bin/nodemon", ...words.slice(1)]),
    made([...words, "--help"]), made([...words.slice(0, 3), "--startup", "/x", "--home", p.home]),
    made([...words.slice(0, 3), "--home", words[words.indexOf("--home") + 1], "--startup", "--help"])]) {
    writeFileSync(p.startup, other);
    assert.throws(() => writeStartup(p, script), /not written by waitdeck-map/);
    assert.equal(readFileSync(p.startup, "utf8"), other);
  }
  // written with a node that carries its version in its name
  writeFileSync(p.startup, made([join(base, "node-v22.15.0"), ...words.slice(1)]));
  writeStartup(p, script);
  // of another home
  writeFileSync(p.startup, text);
  assert.throws(() => writeStartup(places({ home: join(base, "other"), startup: join(base, "boot"), platform }), script), /map of another folder/);
  assert.throws(() => writeStartup(p, join(base, "two\nlines", "waitdeck-map.js")), /line break/);
  if (platform === "linux" && sep === "/") assert.throws(() => writeStartup(p, join(base, "a\\nb", "waitdeck-map.js")), /backslash/);
  // a file that happens to have the name of our temporary one stays
  const near = `${p.startup}.${process.pid}.tmp`;
  writeFileSync(near, "mine");
  writeStartup(p, script);
  assert.equal(readFileSync(near, "utf8"), "mine");
});

test("the startup files are written as each system reads them", () => {
  const words = ["/usr/bin/node", "/h/a & <b>/100% $x \\ \"q\"/waitdeck-map.js", "serve"];
  assert.ok(FORMATS.darwin.render(words).includes('    <string>/h/a &amp; &lt;b&gt;/100% $x \\ "q"/waitdeck-map.js</string>\n'));
  assert.ok(FORMATS.linux.render(words).includes('\nExec="/usr/bin/node" "/h/a & <b>/100%% \\\\$x \\\\\\\\ \\\\"q\\\\"/waitdeck-map.js" "serve"\n'));
  for (const format of Object.values(FORMATS)) assert.deepEqual(format.words(format.render(words)), words);
});

test("status knows whether T3 Code has this copy, and reads nothing else of its settings into what it says", (t) => {
  const { p } = at(t, process.platform);
  assert.equal(inT3Code(p), "unknown"); // no T3 Code here
  const folder = join(p.home, ".t3", "userdata"), file = join(folder, "settings.json");
  mkdirSync(folder, { recursive: true });
  assert.equal(inT3Code(p), "missing");
  const { command, args } = connector(p);
  const has = (servers) => { writeFileSync(file, JSON.stringify({ secret: "x", mcpServers: servers })); return inT3Code(p); };
  assert.equal(has({}), "missing");
  assert.equal(has({ "any-name": { transport: { type: "stdio", command, args } } }), "added");
  assert.equal(has({ "waitdeck-map": { command: "node", args } }), "added");
  assert.equal(has({ "waitdeck-map": { enabled: false, transport: { type: "stdio", command, args } } }), "off");
  assert.equal(has({ "waitdeck-map": { transport: { type: "stdio", command, args: args.map((word) => ` ${word}`) } } }), "other");
  const empty = join(p.home, "node.exe");
  writeFileSync(empty, "", { mode: 0o755 });
  for (const wrong of [join(p.home, "gone", "node"), "invented", "", p.home, file, empty])
    assert.equal(has({ "waitdeck-map": { transport: { type: "stdio", command: wrong, args } } }), "other", wrong);
  assert.equal(has({ "waitdeck-map": { transport: { type: "http", url: "http://127.0.0.1:1" } } }), "other");
  assert.equal(has({ "waitdeck-map": { transport: { type: "http", command, args } } }), "other");
  writeFileSync(file, "{damaged");
  assert.equal(inT3Code(p), "unknown");
});

test("status says in its first line whether it is ready, and install gives the step inside T3 Code", async (t) => {
  const { p, port } = await world(t);
  const where = ["--home", p.home, "--startup", join(p.startup, "..")];
  const run = (...args) => execFileSync(process.execPath, [join(ROOT, "bin", "waitdeck-map.js"), ...args, ...where], { encoding: "utf8" });
  assert.match(run("status"), /^Ready: +no\. Run: node .*install/);
  mkdirSync(join(p.home, ".t3", "userdata"), { recursive: true });
  const said = run("install", "--port", String(port));
  // every value starts its line: T3 Code would keep the spaces in front of an argument
  const { command, args } = connector(p);
  assert.ok(said.includes(`\nCommand\n${command}\n`) && said.includes(`\n${args.join("\n")}\n`), said);
  assert.match(run("status"), /^Ready: +no\. Add waitdeck-map in T3 Code/);
  writeFileSync(join(p.home, ".t3", "userdata", "settings.json"), JSON.stringify({ mcpServers: { "waitdeck-map": { transport: { type: "stdio", command, args } } } }));
  assert.match(run("status"), /^Ready: +yes\./);
  assert.match(run("install"), /T3 Code already has it: nothing else to do/);
  await stopService(p);
  const stopped = run("status");
  assert.match(stopped, /^Ready: +no\. Run again: node .*install/);
  assert.ok(stopped.includes(p.script), stopped); // not the copy that was asked
  execFileSync(process.execPath, [p.script, "install", ...where]); // and that one can do it
  assert.match(run("status"), /^Ready: +yes\./);
  run("uninstall"); // a new process stops it: this one may reuse its connection to the service that is gone
  writeFileSync(p.config, "{damaged");
  assert.throws(() => run("status"), (error) => /^Ready: +no\. /.test(error.stderr));
});

test("only an entry that names this copy has its program run, and an old node does not count", { skip: process.platform === "win32" && "it takes a shell script for a program" }, (t) => {
  const { p } = at(t, process.platform);
  const folder = join(p.home, ".t3", "userdata"), ran = join(p.home, "ran"), fake = join(p.home, "node");
  mkdirSync(folder, { recursive: true });
  const has = (server) => { writeFileSync(join(folder, "settings.json"), JSON.stringify({ mcpServers: { "waitdeck-map": server } })); return inT3Code(p); };
  const prints = (version) => writeFileSync(fake, `#!/bin/sh\n: > "${ran}"\necho ${version}\n`, { mode: 0o755 });
  const { args } = connector(p);
  prints("v22.15.0");
  assert.equal(has({ enabled: false, command: fake, args: ["another-server"] }), "other");
  assert.equal(existsSync(ran), false);
  assert.equal(has({ command: fake, args }), "added");
  for (const old of ["v20.11.1", "v22.14.0", "v1.2"]) {
    prints(old);
    assert.equal(has({ command: fake, args }), "other", old);
  }
});

test("uninstall --all says what it removed, even without map.json", async (t) => {
  const { p } = at(t, process.platform);
  mkdirSync(p.dir, { recursive: true });
  writeFileSync(p.sent, JSON.stringify({ app: "waitdeck-map", sent: [] }));
  assert.deepEqual(await uninstall(p, { all: true }), ["record of what was sent"]);
});

test("a file of someone else where the lock goes is left alone", { skip: process.platform === "win32" && "in Windows the lock is not a file" }, async (t) => {
  const { p, port } = await world(t);
  const file = lockFile(p);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, "mine, and long enough not to pass for an empty database");
  t.after(() => rmSync(file, { force: true }));
  await assert.rejects(install(p, { port }));
  assert.match(readFileSync(file, "utf8"), /^mine/);
  assert.equal(existsSync(p.app), false);
  // nor what SQLite would take for its own beside it
  rmSync(file);
  t.after(() => rmSync(`${file}-journal`, { force: true }));
  writeFileSync(`${file}-journal`, "mine");
  await assert.rejects(install(p, { port }), /was not made by waitdeck-map/);
  assert.equal(readFileSync(`${file}-journal`, "utf8"), "mine");
});
