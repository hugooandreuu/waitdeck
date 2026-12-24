// Puts the map's service on this computer for good, and takes it away again. Everything it creates is under ~/.waitdeck,
// plus one file in the Startup folder. An update is staged aside and swapped in, so a failure leaves the old one working.
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isRunning, readConfig } from "./service.js";

const SOURCE = fileURLToPath(new URL("../../", import.meta.url));
const PARTS = ["package.json", "LICENSE", "bin", "src", "ui"];
const MARK = ".waitdeck-installed"; // a folder without it was not made here, and is never removed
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

/** map.json, or null if there is none. Its errors never quote the file: it holds the key. */
function stored(p) {
  let text;
  try { text = readFileSync(p.config, "utf8"); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  try {
    const data = JSON.parse(text);
    if (Number.isInteger(data.port) && data.port > 0 && data.port < 65536 && /^[\w-]{43}$/.test(data.token)) return data;
  } catch { /* said below */ }
  throw new Error(`${p.config} is damaged: delete it and run this again.`);
}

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

/** The script that the Startup file starts, or null if there is no file. A file that is not letter by letter as written here is someone else's. */
function readStartup(p) {
  let text;
  try { text = readFileSync(p.startup, "utf16le"); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  const head = [HEAD, OLD_HEAD].find((h) => text.startsWith(`\ufeff${h}.Run "`));
  if (head && text.endsWith(TAIL)) {
    const line = text.slice(`\ufeff${head}.Run "`.length, -TAIL.length);
    const found = /^""[^"\r\n]+"" ""([^"\r\n]+[\\/]waitdeck-map\.js)"" serve(?: --home ""[^"\r\n]+"")?(?: --startup ""[^"\r\n]+"")?$/.exec(line);
    if (found) return head === HEAD ? found[1].replaceAll("%WAITDECK_PERCENT%", "%") : found[1];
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
  if (stat.isDirectory() && existsSync(join(folder, MARK))) return true;
  throw new Error(`${folder} was not made by waitdeck-map: move it away and run this again.`);
}
const erase = (folder) => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
/** Empties the work folder. Its name is enough to know it is ours: a cut at any moment leaves nothing that blocks the next run. */
const clear = (p) => erase(p.work);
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
    const last = existsSync(p.pid) ? Number(readFileSync(p.pid, "utf8")) : 0;
    if (last && listeners().some((l) => l.pid === last))
      throw new Error(`${damaged?.message ?? `${p.config} is missing.`} The map's service may still be on, as process ${last}: end it in Task Manager first. Nothing was changed.`);
  }
  const pid = config && listener(config.port);
  if (!config || !(await isRunning(config))) { rmSync(p.pid, { force: true }); return false; }
  if (listener(config.port) !== pid) throw new Error("The service has just changed: run this again."); // the one that proved it has the key is the one that ends
  if (!pid || pid === process.pid) throw new Error(`The service answers on port ${config.port} but its process was not found: close it by hand.`);
  process.kill(pid);
  for (const end = Date.now() + 8_000; await isRunning(config);) {
    if (Date.now() > end) throw new Error("The service did not stop: close it by hand.");
    await pause(100);
  }
  rmSync(p.pid, { force: true });
  return true;
}

/** Starts the installed copy and waits until that very process says it is listening. */
async function startService(p) {
  const config = stored(p);
  rmSync(p.pid, { force: true });
  let over = false;
  const child = spawn(process.execPath, [p.script, "serve", ...p.flags], { detached: true, stdio: "ignore", windowsHide: true, cwd: p.home });
  child.on("error", () => { over = true; }).on("exit", () => { over = true; }).unref();
  for (const end = Date.now() + 10_000; !over && Date.now() < end;) {
    await pause(150);
    if (existsSync(p.pid) && readFileSync(p.pid, "utf8") === String(child.pid) && await isRunning(config)) return;
  }
  child.kill();
  throw new Error(`The service did not start. Another program may be using port ${config.port}.`);
}

/** The name, command and arguments to give T3 Code. Its CLI has no way to add an MCP server, so this is done by hand. */
export const connector = (p) => ({ name: "waitdeck-map", command: process.execPath, args: [p.script, "mcp", ...p.flags] });

/** One at a time. The pipe goes away with its process, however that ends, so nothing is left locked. */
async function alone(p, work) {
  if (process.platform !== "win32") return work();
  const pipe = createServer((socket) => socket.destroy());
  const name = createHash("sha256").update(p.dir.toLowerCase()).digest("hex").slice(0, 32);
  await new Promise((ok, fail) => pipe.once("error", fail).listen(`\\\\.\\pipe\\waitdeck-map-${name}`, ok))
    .catch((error) => { throw error.code === "EADDRINUSE" ? new Error("Another install or uninstall is under way: wait for it to end.") : error; });
  // Windows does not move or remove the folder a process stands in
  const here = relative(p.dir, process.cwd());
  if (!here.startsWith("..") && !isAbsolute(here)) process.chdir(p.home);
  try { return await work(); } finally { await new Promise((ok) => pipe.close(ok)); }
}

export const install = (p, options = {}) => alone(p, () => putIn(p, options));

async function putIn(p, { port, source = SOURCE, log = () => {} }) {
  readStartup(p); // someone else's file stops this before anything is touched
  let had = ours(p.app);
  mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  // a run that was cut after the swap: the copy that was not confirmed goes, and the last one that worked is back
  if (existsSync(p.previous)) { discard(p); renameSync(p.previous, p.app); had = true; }
  clear(p);
  const fresh = !stored(p);
  if (port && fresh) writeFileSync(p.config, JSON.stringify({ port, token: randomBytes(32).toString("base64url") }), { mode: 0o600, flag: "wx" });
  readConfig(env(p)); // creates it the first time; an existing port and key stay
  const config = stored(p);
  if (port && config.port !== port) log(`Kept port ${config.port}: the one already in use by the map you have.`);
  // a port that did not work must not stay for the next try
  const forget = () => { if (fresh) rmSync(p.config, { force: true }); };

  try {
    mkdirSync(p.next, { recursive: true });
    writeFileSync(join(p.next, MARK), "");
    for (const part of PARTS) cpSync(join(source, part), join(p.next, part), { recursive: true });
    execFileSync(process.execPath, [join(p.next, "bin", "waitdeck-map.js"), "help"], { stdio: "ignore", windowsHide: true }); // it loads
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

async function takeOut(p, { all = false }) {
  const done = [];
  // what could stop this is looked at first, while everything is still in its place
  readStartup(p);
  ours(p.app);
  const stopped = await stopService(p);
  if (removeStartup(p)) done.push("start at sign-in");
  if (stopped) done.push("running service");
  if (discard(p)) done.push("installed copy");
  clear(p);
  if (all) {
    for (const file of [p.sent, p.page]) rmSync(file, { force: true });
    if (existsSync(p.config)) { rmSync(p.config); done.push("port and key"); }
    try { rmdirSync(p.dir); } catch (error) { if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error; }
  }
  return done;
}

/** The permission for the "Resume" button of the map. The service reads it again by itself. */
export function setResume(p, on) {
  readConfig(env(p));
  const data = stored(p);
  if (on) data.resume = true; else delete data.resume;
  replaceFile(p.config, JSON.stringify(data), { mode: 0o600 });
}

export async function status(p) {
  const config = stored(p), script = readStartup(p);
  return {
    installed: existsSync(join(p.app, MARK)) && existsSync(p.script),
    autostart: script === null ? "off" : script === p.script ? "installed copy" : "another copy",
    running: config ? await isRunning(config) : false,
    resume: config?.resume === true,
  };
}
