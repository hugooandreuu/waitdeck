// The command line, the start at sign-in and what status says.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import test from "node:test";
import { connector, install, inT3Code, places, setResume, status, stopService, uninstall, writeStartup } from "../src/map/install.js";
import { ask } from "../src/map/sign.js";
import { FORMATS } from "../src/map/startup.js";
import { ROOT, pause, freePort, json, up, signIn, world } from "./helpers/install.js";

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

test("uninstall takes back the permission to resume and keeps the port and the key", async (t) => {
  const { p, port } = await world(t);
  await install(p, { port });
  const { token } = json(p.config);
  await setResume(p, true);
  assert.deepEqual(await uninstall(p), ["permission to resume", "start at sign-in", "running service", "installed copy"]);
  assert.deepEqual(json(p.config), { port, token, signed: true });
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
