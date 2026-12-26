// What the three files of tests about the installer share.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { places, stopService } from "../../src/map/install.js";
import { isRunning } from "../../src/map/service.js";
import { FORMATS } from "../../src/map/startup.js";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const windows = { skip: process.platform !== "win32" && "it is about something only Windows has" };
export const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const freePort = () => new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
export const json = (file) => JSON.parse(readFileSync(file, "utf8"));
export const up = async (p) => isRunning(json(p.config));

/** What the system does at sign-in with the file we leave it. */
export function signIn(p) {
  if (process.platform === "win32") return execFileSync(join(process.env.SystemRoot, "System32", "cscript.exe"), ["//nologo", p.startup]);
  const [program, ...args] = FORMATS[process.platform === "darwin" ? "darwin" : "linux"].words(readFileSync(p.startup, "utf8"));
  spawn(program, args, { detached: true, stdio: "ignore" }).unref();
}

/** A home of its own, with a space, an accent and an apostrophe in its name. Whatever it starts is stopped at the end. */
export async function world(t) {
  const base = mkdtempSync(join(tmpdir(), "wd "));
  const home = join(base, "Año O'Neil"), startup = join(base, "Inicio año");
  mkdirSync(home);
  const p = places({ home, startup });
  t.after(async () => { await stopService(p).catch(() => {}); await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  return { base, p, port: await freePort() };
}

/** A process that has nothing to do with the map. */
export function stranger(t) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  t.after(() => child.kill());
  return child;
}
export const alive = (child) => { try { process.kill(child.pid, 0); return true; } catch { return false; } };

/** A copy of the program to install from, with something changed. */
export function edition(base, name, change) {
  const folder = join(base, name);
  for (const part of ["package.json", "LICENSE", "bin", "src", "ui"]) cpSync(join(ROOT, part), join(folder, part), { recursive: true });
  change(folder);
  return folder;
}
export const DEAD = 'process.exit(process.argv[2] === "help" ? 0 : 1);\n';
