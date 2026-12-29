#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { connector, install, inT3Code, keepPid, places, readStartup, removeStartup, renewKey, sameFolder, setResume, status, uninstall, writeStartup } from "../src/map/install.js";
import { createMapService, isRunning, readConfig } from "../src/map/service.js";
import { toolsLang } from "../src/lang.js";
import { ask } from "../src/map/sign.js";
import { createMcp, serveStdio } from "../src/map/mcp.js";
import { openPage, writeMapPage } from "../src/map/open.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const SELF = fileURLToPath(import.meta.url);
const HELP = `waitdeck-map ${version}
A live map of your open threads: inside T3 Code, or in your browser with Claude Code and Codex too.

  waitdeck-map open          show the map in your browser; T3 Code is not needed

  waitdeck-map install       copy the program to ~/.waitdeck/app, start it now and at sign-in
  waitdeck-map uninstall     remove all that and the permission to resume; the port and key stay, unless --all
  waitdeck-map status        whether it is ready, and if not, what to do next
  waitdeck-map allow-resume  let the map's "Resume" button send "sigue" (or "continue") to a thread when you press it
  waitdeck-map no-resume

  waitdeck-map mcp           the connector T3 Code runs: install says where to add it
  waitdeck-map serve         the local service the map reads (the connector starts it when needed)
  waitdeck-map autostart     start the service when you sign in
  waitdeck-map no-autostart

  --home DIR, --startup DIR   use other folders (for trials)
  --port N                    only with install, the first time: the port of the service

It only reads unless you allow "Resume", and nothing leaves this computer.`;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const die = (text) => { console.error(text); process.exit(1); };

let values, command;
try {
  const parsed = parseArgs({ allowPositionals: true, options: { home: { type: "string" }, startup: { type: "string" }, port: { type: "string" }, all: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  ({ values } = parsed);
  [command] = parsed.positionals;
  if (parsed.positionals.length > 1) die(`Unexpected: ${parsed.positionals[1]}`);
} catch (error) { die(error.message); }
const port = values.port === undefined ? undefined : Number(values.port);
if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) die("--port must be a number from 1 to 65535.");
if (port !== undefined && command !== "install") die("--port only goes with \"install\": the port stays in map.json, the same for every command.");
if (values.all && command !== "uninstall") die("--all only goes with \"uninstall\".");
const at = places({ home: values.home, startup: values.startup, userHome: homedir() });
const env = { home: at.home, platform: process.platform, now: () => Date.now(), passive: true,
  claudeHome: values.home ? undefined : process.env.CLAUDE_CONFIG_DIR, codexHome: values.home ? undefined : process.env.CODEX_HOME };

/** Whether the Startup file is ours and starts this same copy. */
function startsThis() {
  try { const script = readStartup(at); return script !== null && sameFolder(script, SELF); } catch { return false; }
}

/** Starts the service on its own, so that it outlives the session that needed it. */
async function ensure() {
  // the key is read each time: a service that starts may change an old one
  const starts = async (program, args) => {
    spawn(program, args, { detached: true, stdio: "ignore", windowsHide: true, cwd: homedir() }).on("error", () => {}).unref();
    for (const end = Date.now() + 6_000; Date.now() < end;) { await pause(250); if (await isRunning(readConfig(env))) return true; }
    return false;
  };
  if (await isRunning(readConfig(env))) return true;
  // T3 Code on Windows ends all that a session started, detached or not. What Explorer opens, as with a double click, is not part of the session.
  if (process.platform === "win32" && startsThis() && await starts(join(process.env.SystemRoot, "explorer.exe"), [at.startup])) return true;
  return starts(process.execPath, [SELF, "serve", ...at.flags]);
}

/** Whether the service that is on is recent enough to serve the page in a browser. */
async function servesBrowser() {
  try {
    const { status } = await ask(readConfig(env), "/map/v1/all", { signal: AbortSignal.timeout(20_000) });
    return status !== 404 && status !== 401; // the ones before signing do not know this kind of request
  } catch { return true; } // slow is not old: the page says what happens
}

const WHERE = "T3 Code, Settings > Tools > MCP servers";
const again = (word, script = SELF) => `node "${script}" ${[word, ...at.flags.map((w) => (w.startsWith("--") ? w : `"${w}"`))].join(" ")}`;

/** What to type in T3 Code, and where. Each value starts its line: T3 Code keeps the spaces in front of an argument. */
function sayConnector() {
  const { name, command: program, args } = connector(at);
  const state = inT3Code(at);
  if (state === "added") return console.log(`
T3 Code already has it: nothing else to do. No "Map" thread yet? Write "open the map" in a new one and pin it.`);
  if (state === "off") return console.log(`
T3 Code has it, turned off: turn it on in ${WHERE}. Then write "open the map" in a new thread.`);
  console.log(`
One step left, once, in ${WHERE}:
  ${state === "other" ? `"${name}" runs something else there: press "Edit" on it and put` : `press "Add server", keep "Command" and put`}

Name
${name}

Command
${program}

Arguments, one per line, without quotes
${args.join("\n")}

Save, write "open the map" in a new thread and pin it.
Check it with: ${again("status", at.script)}`);
}

/** The first thing that keeps the map from working inside T3 Code, said in the first line. */
function ready(s) {
  if (!s.installed) return `no. Run: ${again("install")}`;
  // from here on the installed copy is the one to name: this one may be in a folder that npx throws away
  const install = again("install", at.script);
  if (s.autostart !== "installed copy" || !s.running) return `no. Run again: ${install}`;
  if (s.t3 === "added") return `yes. In a new T3 Code thread, write "open the map".`;
  if (s.t3 === "off") return `no. Turn waitdeck-map on in ${WHERE}.`;
  if (s.t3 === "unknown") return `unknown: T3 Code's settings could not be read. Look for waitdeck-map in ${WHERE}; "install" says what to put.`;
  return `no. ${s.t3 === "other" ? "Change" : "Add"} waitdeck-map in ${WHERE}; to see what to put, run: ${install}`;
}
const IN_T3 = { added: "added", off: "added, turned off", other: "runs something else", missing: "not added", unknown: "unknown" };
const SYSTEMS = ["win32", "darwin", "linux"];

async function run() {
  if (command === "serve") {
    const config = readConfig(env);
    try { await createMapService({ env, key: () => readConfig(env).token, resume: () => readConfig(env).resume }).listen(config.port); } catch (error) {
      // already on; asked more than once because the one that is on may be changing an old key. A program that never answers
      // uses up a whole wait each time, so there is a limit of time too
      for (let left = 5, end = Date.now() + 3_000; error.code === "EADDRINUSE" && left && Date.now() < end; left--) { if (await isRunning(readConfig(env))) process.exit(0); await pause(200); }
      die(`Could not open port ${config.port}: ${error.code ?? error.message}`);
    }
    if (await renewKey(at)) console.log("The key was changed: open again the maps you had open.");
    if (!keepPid(at)) console.error(`Left as it is, because waitdeck-map does not write it like that: ${at.pid}`);
    console.log(`The map is being served on this computer, port ${config.port}. Ctrl+C stops it.`);
  } else if (command === "mcp") {
    serveStdio(createMcp({ config: () => ({ ...readConfig(env), lang: toolsLang(env) }), version, ensure }), process.stdin, process.stdout);
  } else if (command === "open") {
    if (!await ensure()) die("The map's service did not start.");
    if (!await servesBrowser()) die("The map's service that is running is from an older version. Run \"waitdeck-map install\" again, or stop it, and then \"waitdeck-map open\".");
    const url = writeMapPage(env);
    console.log(await openPage(url) ? "Opened in your browser." : `Open this file in your browser: ${url}`);
  } else if (command === "autostart" || command === "no-autostart") {
    if (!SYSTEMS.includes(process.platform)) die("Not on this system. Add \"waitdeck-map serve\" to your session's startup.");
    if (command === "autostart") { writeStartup(at, SELF); console.log(`Done: ${at.startup}`); } else console.log(removeStartup(at) ? "Removed." : "There was nothing to remove.");
  } else if (command === "install") {
    if (!SYSTEMS.includes(process.platform)) die(`There is no installer for this system, so nothing was changed. By hand:
  1. Keep this folder somewhere it will stay.
  2. In ${WHERE}, add command "${process.execPath}" with arguments "${SELF}" and "mcp".
  3. To have it on after a restart, add "${process.execPath} ${SELF} serve" to your session's startup.`);
    await install(at, { port, log: console.log });
    console.log(`Installed in ${at.app}. The service is running and will start when you sign in.`);
    if (process.platform === "linux") console.log("Without a desktop session it does not start by itself: T3 Code starts it when you ask for the map.");
    sayConnector();
  } else if (command === "uninstall") {
    if (!SYSTEMS.includes(process.platform)) die("Nothing to uninstall on this system: remove the startup line and the MCP server you added by hand.");
    const done = await uninstall(at, { all: values.all, log: console.log });
    console.log(done.length ? `Removed: ${done.join(", ")}.` : "There was nothing to remove.");
    console.log(`In ${WHERE}, remove waitdeck-map if you added it.`);
  } else if (command === "allow-resume" || command === "no-resume") {
    await setResume(at, command === "allow-resume");
    console.log(command === "allow-resume" ? "Allowed: the map's \"Resume\" button may send \"sigue\" (\"continue\" in English) to a thread, only when you press it." : "Off: the map cannot send anything to your threads.");
  } else if (command === "status") {
    let s;
    try { s = await status(at); } catch (error) { die(`Ready:            no. ${error.message}`); }
    console.log(`Ready:            ${ready(s)}
Installed:        ${s.installed ? "yes" : "no"}
Start at sign-in: ${s.autostart === "off" ? "no" : `yes (${s.autostart})`}
Service:          ${s.running ? "running" : "stopped"}
T3 Code:          ${IN_T3[s.t3]}
Resume allowed:   ${s.resume ? "yes" : "no"}`);
  } else { console.log(HELP); if (command && command !== "help") process.exit(1); }
}

try { await run(); } catch (error) { die(error.message); }
