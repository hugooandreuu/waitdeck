// What the installer finds and is not its own: files, folders, ports, locks and processes of someone else.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import test from "node:test";
import { install, lockFile, places, renewKey, status, stopService, uninstall, writeStartup } from "../src/map/install.js";
import { ROOT, windows, pause, freePort, json, up, world, stranger, alive } from "./helpers/install.js";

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

test("with a damaged map.json nothing is removed while the service may be on, and all of it once it is off", async (t) => {
  const { p, port } = await world(t);
  await install(p, { port });
  const good = readFileSync(p.config), before = readdirSync(p.dir).sort();
  writeFileSync(p.config, "{damaged");
  for (const options of [{}, { all: true }]) await assert.rejects(uninstall(p, options), /may still be on/);
  assert.deepEqual([readdirSync(p.dir).sort(), existsSync(p.startup)], [before, true]);
  writeFileSync(p.config, good);
  assert.equal(await up(p), true);
  await stopService(p);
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
    await rm(p.work, { recursive: true });
  }
  writeFileSync(p.work, "mine");
  await assert.rejects(install(p), /was not made by waitdeck-map/);
  unlinkSync(p.work);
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

test("--all deletes the notes of what was sent, and leaves a folder with anything else in it", async (t) => {
  const { p } = await world(t);
  const note = join(p.marks, "n".repeat(43));
  mkdirSync(p.marks, { recursive: true });
  writeFileSync(note, "done 1");
  writeFileSync(`${note}.1`, "sending 2");
  assert.deepEqual(await uninstall(p, { all: true }), ["record of what was sent"]);
  assert.equal(existsSync(p.marks), false);
  for (const [name, text] of [["mine.txt", "mine"], ["m".repeat(43), "mine"]]) {
    mkdirSync(p.marks, { recursive: true });
    writeFileSync(join(p.marks, name), text);
    const said = [];
    assert.deepEqual(await uninstall(p, { all: true, log: (line) => said.push(line) }), []);
    assert.equal(readFileSync(join(p.marks, name), "utf8"), text);
    assert.ok(said.some((line) => line.includes(p.marks)));
    await rm(p.marks, { recursive: true });
  }
});

test("a Startup file that starts another program with a script of the same name is not ours", windows, async (t) => {
  const { p } = await world(t);
  mkdirSync(join(p.startup, ".."), { recursive: true });
  const other = Buffer.from(`\ufeffCreateObject("WScript.Shell").Run """C:\\Other\\Other.exe"" ""C:\\Other\\waitdeck-map.js"" serve", 0, False\r\n`, "utf16le");
  writeFileSync(p.startup, other);
  await assert.rejects(uninstall(p), /not written by waitdeck-map/);
  assert.deepEqual(readFileSync(p.startup), other);
});

test("the same folder by another way is locked too", async (t) => {
  const { base, p, port } = await world(t);
  const link = join(base, "link");
  symlinkSync(p.home, link, "junction");
  const ends = await Promise.allSettled([install(p, { port }), install(places({ home: link, startup: join(p.startup, "..") }), { port })]);
  assert.deepEqual(ends.map((e) => e.status).sort(), ["fulfilled", "rejected"]);
  assert.match(ends.find((e) => e.reason).reason.message, /under way/);
});

test("a key inside a list is a damaged map.json, and nothing is removed with the service on", async (t) => {
  const { p, port } = await world(t);
  await install(p, { port });
  const good = readFileSync(p.config), { token } = json(p.config);
  writeFileSync(p.config, JSON.stringify({ port, token: [token] }));
  await assert.rejects(uninstall(p, { all: true }), /may still be on/);
  assert.ok(existsSync(p.pid) && existsSync(p.config) && existsSync(p.app));
  writeFileSync(p.config, good);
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
  await rm(p.sent, { recursive: true });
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

test("a file of someone else where the lock goes is left alone", { skip: process.platform === "win32" && "in Windows the lock is not a file" }, async (t) => {
  const { p, port } = await world(t);
  const file = lockFile(p);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, "mine, and long enough not to pass for an empty database");
  t.after(() => rm(file, { force: true }));
  await assert.rejects(install(p, { port }));
  assert.match(readFileSync(file, "utf8"), /^mine/);
  assert.equal(existsSync(p.app), false);
  // nor what SQLite would take for its own beside it
  unlinkSync(file);
  t.after(() => rm(`${file}-journal`, { force: true }));
  writeFileSync(`${file}-journal`, "mine");
  await assert.rejects(install(p, { port }), /was not made by waitdeck-map/);
  assert.equal(readFileSync(`${file}-journal`, "utf8"), "mine");
});
