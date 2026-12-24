// Puts the map's service on this computer for good, and takes it away again. Everything it creates is under ~/.waitdeck,
// plus one file in the Startup folder. An update is staged aside and swapped in, so a failure leaves the old one working.
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMapPage } from "./open.js";
import { areMarks, isConfig, isRunning, readConfig } from "./service.js";

const SOURCE = fileURLToPath(new URL("../../", import.meta.url));
const PARTS = ["package.json", "LICENSE", "bin", "src", "ui"];
const MARK = ".waitdeck-installed"; // a folder without it was not made here, and is never removed
const MARK_TEXT = "Made by waitdeck-map\n";
// The page of a copy, made by that very copy: the service starts without it, so its absence would go unnoticed.
const PAGE_CHECK = 'const { mapPage } = await import(process.argv[1]); const key = "x".repeat(43); if (!mapPage({ port: 1, token: key }).includes(`const URL_ = "http://127.0.0.1:1/map/v1/state", KEY = "${key}";`)) process.exit(1);';
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Every path the program uses. A home given by hand also moves the Startup folder, so that a trial never touches the real one. */
export function places({ home, startup, userHome }) {
  const root = resolve(home ?? userHome);
  const appData = (!home && process.env.APPDATA) || join(root, "AppData", "Roaming");
  const boot = resolve(startup ?? join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup"));
  const dir = join(root, ".waitdeck"), app = join(dir, "app"), work = join(dir, "waitdeck-map-work");
  return {
    home: root, dir, app, work, next: join(work, "new"), previous: join(work, "previous"), gone: join(work, "gone"), config: join(dir, "map.json"), pid: join(dir, "map.pid"), sent: join(dir, "map-sent.json"), page: join(dir, "map.html"),
    startup: join(boot, "waitdeck-map.vbs"), script: join(app, "bin", "waitdeck-map.js"),
    // what has to be repeated to every copy of the program that is started from here
    flags: [...(home ? ["--home", root] : []), ...(startup ? ["--startup", boot] : [])],
  };
}

const env = (p) => ({ home: p.home, platform: process.platform });

/** A whole new file or the old one, never half of it. */
function replaceFile(file, content, options) {
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, content, options);
  try { renameSync(temp, file); } catch (error) { rmSync(temp, { force: true }); throw error; }
}

/** What a file says; null if there is none, and also if there is a folder or a link in its place, which is never ours. */
function textOf(file) {
  try { return lstatSync(file).isFile() ? readFileSync(file, "utf8") : null; } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
/** map.pid holds a number, or nothing if the write was cut. Anything else there is someone else's. */
const pidIsOurs = (p) => /^\d*$/.test(textOf(p.pid) ?? "?");
function dropPid(p) {
  if (pidIsOurs(p)) rmSync(p.pid);
}
/** Writes down the process that serves. False, and nothing written, if something of someone else is in that place. */
export function keepPid(p) {
  if (existsSync(p.pid) && !pidIsOurs(p)) return false;
  writeFileSync(p.pid, String(process.pid));
  return true;
}
/** Whether two paths are the same folder or file. Windows gives the real path of each; the names as written only count if one of them is not there. */
export function sameFolder(a, b) {
  try { return realpathSync.native(a) === realpathSync.native(b); } catch { return resolve(a).toLowerCase() === resolve(b).toLowerCase(); }
}

/** map.json, or null if there is none. Its errors never quote the file: it holds the key. */
function stored(p) {
  let text;
  try { text = readFileSync(p.config, "utf8"); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  try {
    const data = JSON.parse(text);
    if (isConfig(data)) return data;
  } catch { /* said below */ }
  throw new Error(`${p.config} is damaged: delete it and run this again.`);
}

/** The pages from before signing send the key, and one left open goes on doing it: that key is changed, once, and "signed" says it is done. */
export const renewKey = (p) => editing(p, () => {
  const config = stored(p);
  if (!config || config.signed === true) return false;
  replaceFile(p.config, JSON.stringify({ ...config, token: randomBytes(32).toString("base64url"), signed: true }), { mode: 0o600 });
  return true;
});

/**
 * Windows Script Host is what starts a console program without its black window. UTF-16 so that any folder name works.
 * Run replaces %NAME% by its value, so each "%" of a folder is written as a variable that holds just that sign.
 */
const HEAD = 'Set sh = CreateObject("WScript.Shell")\r\nsh.Environment("PROCESS")("WAITDECK_PERCENT") = "%"\r\nsh';
const OLD_HEAD = 'CreateObject("WScript.Shell")'; // what the first versions wrote
const TAIL = '", 0, False\r\n';

export function writeStartup(p, script) {
  readStartup(p);
  const words = [process.execPath, script].map((word) => `""${word}""`).concat("serve", p.flags.map((w) => (w.startsWith("--") ? w : `""${w}""`)));
  mkdirSync(resolve(p.startup, ".."), { recursive: true });
  replaceFile(p.startup, Buffer.from(`\ufeff${HEAD}.Run "${words.join(" ").replaceAll("%", "%WAITDECK_PERCENT%")}${TAIL}`, "utf16le"));
}

/** The script that the Startup file starts, or null if there is no file. A file that is not letter by letter as written here is someone else's,
 *  and one that serves the map of another folder belongs to that one. */
export function readStartup(p) {
  let text;
  try { text = readFileSync(p.startup, "utf16le"); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  const head = [HEAD, OLD_HEAD].find((h) => text.startsWith(`\ufeff${h}.Run "`));
  if (head && text.endsWith(TAIL)) {
    const line = text.slice(`\ufeff${head}.Run "`.length, -TAIL.length);
    const found = /^""(?:[^"\r\n]+[\\/])?node\.exe"" ""([^"\r\n]+[\\/]waitdeck-map\.js)"" serve(?: --home ""([^"\r\n]+)"")?(?: --startup ""[^"\r\n]+"")?$/i.exec(line);
    if (found) {
      const [script, home = homedir()] = found.slice(1).map((path) => (head === HEAD ? path?.replaceAll("%WAITDECK_PERCENT%", "%") : path));
      if (sameFolder(home, p.home)) return script;
      throw new Error(`${p.startup} starts the map of another folder, ${home}: left as it is.`);
    }
  }
  throw new Error(`${p.startup} was not written by waitdeck-map: left as it is.`);
}

export function removeStartup(p) {
  if (readStartup(p) === null) return false;
  rmSync(p.startup);
  return true;
}

function ours(folder) {
  let stat;
  try { stat = lstatSync(folder); } catch (error) { if (error.code === "ENOENT") return false; throw error; }
  if (stat.isDirectory() && textOf(join(folder, MARK)) === MARK_TEXT) return true;
  throw new Error(`${folder} was not made by waitdeck-map: move it away and run this again.`);
}
/** The same, but an empty one is no one's: a run cut before its first file leaves it so. */
function disposable(folder) {
  try { if (lstatSync(folder).isDirectory() && !readdirSync(folder).length) return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; }
  return ours(folder);
}
/** Removes a folder of ours. The mark goes last: cut halfway, the next run still knows whose it is. */
function erase(folder) {
  if (!disposable(folder)) return;
  const remove = (path) => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  for (const name of readdirSync(folder)) if (name !== MARK) remove(join(folder, name));
  remove(folder);
}
/** Stops at anything in the way that is not ours, before a single file is touched. True if there is an installed copy. */
function inspect(p) {
  readStartup(p);
  let work;
  try { work = lstatSync(p.work); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (work && !work.isDirectory()) throw new Error(`${p.work} was not made by waitdeck-map: move it away and run this again.`);
  for (const folder of [p.next, p.gone]) disposable(folder);
  ours(p.previous);
  return ours(p.app);
}
/** Empties the work folder of what is ours. If someone put something else in it, that stays, and so does the folder. */
function clear(p) {
  for (const folder of [p.next, p.previous, p.gone]) erase(folder);
  try { rmdirSync(p.work); } catch (error) { if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error; }
}
/** Whether a copy loads and makes its page. */
function works(folder) {
  const run = (...args) => execFileSync(process.execPath, args, { stdio: "ignore", windowsHide: true });
  run(join(folder, "bin", "waitdeck-map.js"), "help");
  run("--input-type=module", "-e", PAGE_CHECK, pathToFileURL(join(folder, "src", "map", "mcp.js")).href);
}
/**
 * After a run that was cut following the swap: the last copy that worked goes back to its place, instead of the one that was
 * never confirmed. If it does not work any more, the one in place stays. Nothing is erased until the exchange is done.
 */
function goBack(p) {
  if (!existsSync(p.previous)) return;
  try { works(p.previous); } catch { return; }
  const had = existsSync(p.app);
  erase(p.gone);
  if (had) renameSync(p.app, p.gone);
  try { renameSync(p.previous, p.app); } catch (error) { if (had) renameSync(p.gone, p.app); throw error; }
}
/** Takes the installed copy away in one move, so that it is never left half removed in its place. */
function discard(p) {
  if (!ours(p.app)) return false;
  erase(p.gone);
  mkdirSync(p.work, { recursive: true });
  renameSync(p.app, p.gone);
  try { erase(p.gone); } catch { /* the next run removes it */ }
  return true;
}

/** The programs that listen on this computer only, as Windows tells it. A listening line has no remote end, in any language. */
function listeners() {
  const table = execFileSync(join(process.env.SystemRoot, "System32", "netstat.exe"), ["-ano", "-p", "TCP"], { encoding: "latin1", windowsHide: true });
  return [...table.matchAll(/^\s*TCP\s+127\.0\.0\.1:(\d+)\s+0\.0\.0\.0:0\s+.*?(\d+)\s*$/gm)].map(([, port, pid]) => ({ port: Number(port), pid: Number(pid) }));
}
const listener = (port) => listeners().find((l) => l.port === port)?.pid ?? null;

/**
 * Stops the service, if it is this one that answers. The number in map.pid may be old and belong to another program by now,
 * so the process that is ended is the one that holds the port, after it has proved it has the key.
 */
export async function stopService(p) {
  let config = null, damaged = null;
  try { config = stored(p); } catch (error) { damaged = error; }
  if (!config) {
    // without its key the service cannot be recognised: if it may be on, everything stays as it is
    const last = Number(textOf(p.pid) ?? 0);
    if (last && listeners().some((l) => l.pid === last))
      throw new Error(`${damaged?.message ?? `${p.config} is missing.`} The map's service may still be on, as process ${last}: end it in Task Manager first. Nothing was changed.`);
  }
  const pid = config && listener(config.port);
  if (!config || !(await isRunning(config))) { dropPid(p); return false; }
  if (listener(config.port) !== pid) throw new Error("The service has just changed: run this again."); // the one that proved it has the key is the one that ends
  if (!pid || pid === process.pid) throw new Error(`The service answers on port ${config.port} but its process was not found: close it by hand.`);
  process.kill(pid);
  for (const end = Date.now() + 8_000; await isRunning(config);) {
    if (Date.now() > end) throw new Error("The service did not stop: close it by hand.");
    await pause(100);
  }
  dropPid(p);
  return true;
}

/** Starts the installed copy and waits until that very process says it is listening. */
async function startService(p) {
  const config = stored(p);
  dropPid(p);
  let over = false;
  const child = spawn(process.execPath, [p.script, "serve", ...p.flags], { detached: true, stdio: "ignore", windowsHide: true, cwd: p.home });
  child.on("error", () => { over = true; }).on("exit", () => { over = true; }).unref();
  for (const end = Date.now() + 10_000; !over && Date.now() < end;) {
    await pause(150);
    if (textOf(p.pid) === String(child.pid) && await isRunning(stored(p))) return; // read again: the service may have changed an old key
  }
  child.kill();
  throw new Error(`The service did not start. Another program may be using port ${config.port}.`);
}

/** The name, command and arguments to give T3 Code. Its CLI has no way to add an MCP server, so this is done by hand. */
export const connector = (p) => ({ name: "waitdeck-map", command: process.execPath, args: [p.script, "mcp", ...p.flags] });

/** Changes map.json one at a time, so that none writes back what another has just changed. Install and uninstall use it from inside their own turn. */
async function editing(p, work) {
  for (const end = Date.now() + 5_000; ;) {
    try { return await alone(p, work, "-config"); } catch (error) { if (!error.busy || Date.now() > end) throw error; }
    await pause(50);
  }
}

/** One at a time. The pipe goes away with its process, however that ends, so nothing is left locked. */
async function alone(p, work, what = "") {
  if (process.platform !== "win32") return work();
  // the same folder by another way (a link, a short name) is the same folder
  const real = (path) => { try { return realpathSync.native(path); } catch { return dirname(path) === path ? path : join(real(dirname(path)), basename(path)); } };
  const dir = real(p.dir);
  const pipe = createServer((socket) => socket.destroy());
  const name = createHash("sha256").update(dir.toLowerCase()).digest("hex").slice(0, 32);
  await new Promise((ok, fail) => pipe.once("error", fail).listen(`\\\\.\\pipe\\waitdeck-map-${name}${what}`, ok))
    .catch((error) => { throw error.code === "EADDRINUSE" ? Object.assign(new Error(`Another ${what ? "change of map.json" : "install or uninstall"} is under way: wait for it to end.`), { busy: true }) : error; });
  // Windows does not move or remove the folder a process stands in
  const here = relative(p.dir, process.cwd());
  if (!here.startsWith("..") && !isAbsolute(here)) process.chdir(p.home);
  try { return await work(); } finally { await new Promise((ok) => pipe.close(ok)); }
}

export const install = (p, options = {}) => alone(p, () => putIn(p, options));

async function putIn(p, { port, source = SOURCE, log = () => {} }) {
  inspect(p);
  if (existsSync(p.pid) && !pidIsOurs(p)) throw new Error(`${p.pid} was not written by waitdeck-map: move it away and run this again.`);
  mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  goBack(p);
  clear(p);
  const had = existsSync(p.app);
  const fresh = !stored(p);
  if (port && fresh) writeFileSync(p.config, JSON.stringify({ port, token: randomBytes(32).toString("base64url"), signed: true }), { mode: 0o600, flag: "wx" });
  readConfig(env(p)); // creates it the first time; an existing port and key stay
  const config = stored(p);
  if (port && config.port !== port) log(`Kept port ${config.port}: the one already in use by the map you have.`);
  // a port that did not work must not stay for the next try
  const forget = () => { if (fresh) rmSync(p.config, { force: true }); };

  try {
    mkdirSync(p.next, { recursive: true });
    writeFileSync(join(p.next, MARK), MARK_TEXT);
    for (const part of PARTS) cpSync(join(source, part), join(p.next, part), { recursive: true });
    works(p.next);
  } catch (error) {
    clear(p);
    forget();
    throw new Error(`Could not copy the program, nothing was changed: ${error.code ?? error.message}`);
  }

  let wasRunning = false, swapped = false;
  try {
    wasRunning = await stopService(p);
    if (had) renameSync(p.app, p.previous);
    renameSync(p.next, p.app);
    swapped = true;
    await startService(p);
    writeStartup(p, p.script); // the last step that can fail, and it changes the file whole or not at all
  } catch (error) {
    // each step on its own: whatever fails here, the service that was on is started again
    const attempt = async (step) => { try { await step(); } catch { /* the next run finishes it */ } };
    if (swapped) await attempt(() => stopService(p));
    // the version we go back to may be one that sends the key: it gets its old one, and the next update changes it again
    if (config.signed !== true) await attempt(() => editing(p, () => {
      const { signed, ...now } = stored(p);
      replaceFile(p.config, JSON.stringify({ ...now, token: config.token }), { mode: 0o600 });
    }));
    if (swapped) await attempt(() => discard(p));
    if (existsSync(p.previous) && !existsSync(p.app)) await attempt(() => renameSync(p.previous, p.app));
    if (!existsSync(p.previous)) await attempt(() => clear(p));
    // it may have come from somewhere else (autostart): the script it was started with is in the Startup file
    if (wasRunning) restart(p, had);
    await attempt(forget);
    throw error;
  }
  // it works: from here on the old copy is not one to go back to
  try { if (had) renameSync(p.previous, p.gone); clear(p); } catch { /* the next run removes it */ }
}

/** After a failed update: the previous service again, from the installed copy or from the Startup file that was there. */
function restart(p, had) {
  const script = had ? (existsSync(p.app) ? p.script : join(p.previous, "bin", "waitdeck-map.js")) : null;
  if (!script && !existsSync(p.startup)) return;
  const [program, args] = script ? [process.execPath, [script, "serve", ...p.flags]] : [join(process.env.SystemRoot, "System32", "wscript.exe"), [p.startup]];
  spawn(program, args, { detached: true, stdio: "ignore", windowsHide: true, cwd: p.home }).on("error", () => {}).unref();
}

export const uninstall = (p, options = {}) => alone(p, () => takeOut(p, options));

async function takeOut(p, { all = false, log = () => {} }) {
  const done = [];
  inspect(p);
  const stopped = await stopService(p);
  // without --all the port and the key stay, but not the permission to send: whoever installs again gives it again
  let config = null;
  try { config = stored(p); } catch { /* damaged: the service reads no permission from it */ }
  if (config?.resume) { await setResume(p, false); done.push("permission to resume"); }
  if (removeStartup(p)) done.push("start at sign-in");
  if (stopped) done.push("running service");
  if (discard(p)) done.push("installed copy");
  clear(p);
  if (all) {
    if (existsSync(p.pid)) log(`Left as it is, because waitdeck-map does not write it like that: ${p.pid}`);
    const marks = (text) => { try { return areMarks(JSON.parse(text)); } catch { return false; } };
    for (const [file, written] of [[p.sent, marks], [p.page, isMapPage], [p.config, () => config !== null]]) {
      if (!existsSync(file)) continue;
      if (!written(textOf(file) ?? "")) { log(`Left as it is, because waitdeck-map does not write it like that: ${file}`); continue; }
      rmSync(file);
      if (file === p.config) done.push("port and key");
    }
    try { rmdirSync(p.dir); } catch (error) { if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error; }
  }
  return done;
}

/** The permission for the "Resume" button of the map. The service reads it again by itself. */
export const setResume = (p, on) => editing(p, () => {
  readConfig(env(p));
  const data = stored(p);
  if (on) data.resume = true; else delete data.resume;
  replaceFile(p.config, JSON.stringify(data), { mode: 0o600 });
});

export async function status(p) {
  const config = stored(p), script = readStartup(p);
  return {
    installed: existsSync(join(p.app, MARK)) && existsSync(p.script),
    autostart: script === null ? "off" : script === p.script ? "installed copy" : "another copy",
    running: config ? await isRunning(config) : false,
    resume: config?.resume === true,
  };
}
