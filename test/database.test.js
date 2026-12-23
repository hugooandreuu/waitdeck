import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openDatabase } from "../src/adapters/util.js";

// Another process, as in real life: within one, SQLite shares the -shm and the test would prove nothing.
const WRITER = `const db = new (require("node:sqlite").DatabaseSync)(process.argv[1]);
db.exec("PRAGMA journal_mode = WAL; CREATE TABLE t(a); INSERT INTO t VALUES (1)");
console.log("ready");
process.stdin.on("data", () => { db.exec("INSERT INTO t VALUES (2)"); console.log("written"); }).on("end", () => process.exit());`;

test("reading a database somebody else is writing changes none of its files", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "waitdeck-db-")), file = join(folder, "a.sqlite");
  const writer = spawn(process.execPath, ["--no-warnings", "-e", WRITER, file], { stdio: ["pipe", "pipe", "inherit"] });
  const gone = once(writer, "exit");
  t.after(async () => { writer.stdin.end(); await gone; rmSync(folder, { recursive: true, force: true }); });
  const bytes = () => readdirSync(folder).sort().map((name) => [name, readFileSync(join(folder, name)).toString("base64")]);
  await once(writer.stdout, "data");
  let before = bytes();
  assert.equal(before.length, 3, "database, -shm and -wal");
  const db = openDatabase(file), count = () => db.prepare("SELECT count(*) AS n FROM t").get().n;
  assert.equal(count(), 1);
  assert.deepEqual(bytes(), before);
  writer.stdin.write("x"); await once(writer.stdout, "data");
  before = bytes();
  assert.equal(count(), 2, "what was written meanwhile is seen");
  db.close();
  assert.deepEqual(bytes(), before);
});
