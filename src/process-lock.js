import { existsSync, lstatSync, mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sqlite } from "./adapters/util.js";

/**
 * Outside Windows: the lock SQLite takes on a file. The system drops it when its process ends, however that ends, so none is
 * ever left behind for another run to take over. The file is in a folder only this user can write in, and not in
 * ~/.waitdeck, which uninstall may remove.
 */
function fileLock(file, busy) {
  const folder = dirname(file);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const found = lstatSync(folder);
  if (!found.isDirectory() || found.uid !== process.getuid() || found.mode & 0o077) throw new Error(`${folder} is not a private folder of yours: remove it and run this again.`);
  // SQLite deletes what has these names beside its file; with its journal in memory the lock never makes them
  for (const beside of ["-journal", "-wal"].map((end) => file + end)) if (existsSync(beside)) throw new Error(`${beside} was not made by waitdeck-map: move it away and run this again.`);
  const Database = sqlite();
  const db = new Database(file);
  try { db.exec("PRAGMA journal_mode = MEMORY; BEGIN EXCLUSIVE"); } catch (error) { db.close(); throw error.errcode === 5 ? busy : error; } // 5: another holds it
  return () => db.close();
}

/** In Windows a pipe, which goes away with its process, however that ends, so nothing is left locked. */
async function pipeLock(name, busy) {
  const pipe = createServer((socket) => socket.destroy());
  await new Promise((ok, fail) => pipe.once("error", fail).listen(`\\\\.\\pipe\\${name}`, ok)).catch((error) => { throw error.code === "EADDRINUSE" ? busy : error; });
  return () => new Promise((ok) => pipe.close(ok));
}

export const lockPath = name => join(tmpdir(), `waitdeck-map-${process.getuid?.() ?? 0}`, `${name}.lock`);

export function processLock(name, busy) {
  return process.platform === "win32" ? pipeLock(name, busy) : fileLock(lockPath(name), busy);
}
