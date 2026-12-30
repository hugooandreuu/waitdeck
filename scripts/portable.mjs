// A private, side-by-side copy. No package manager, registry keys, PATH changes or agent setup.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const folders = ["bin", "src", "src/adapters", "src/core", "src/live", "src/map", "ui", "ui/lang"];
const original = [
  "package.json", "LICENSE", "bin/waitdeck.js",
  ...["demo", "lang", "process-lock", "sent-marks", "server", "start", "state", "subagents"].map(f => "src/" + f + ".js"),
  ...["claude", "codex", "index", "resume", "t3", "util"].map(f => "src/adapters/" + f + ".js"),
  ...["bridge", "skill", "stop", "wire"].map(f => "src/live/" + f + ".js"),
  ...["advice", "ask-words", "asks", "catalog", "coach", "due-words", "observed", "practice", "trace", "urgency"].map(f => "src/core/" + f + ".js"),
  ...["data", "demo-page", "mcp", "open", "practice", "service", "sign"].map(f => "src/map/" + f + ".js"),
  ...["app.js", "first.js", "first.css", "explorer.js", "explorer.css", "guide.css", "guide.js", "guide-words.js", "i18n.js", "index.html", "map.html", "practice.css", "practice.js", "reply.js", "style.css"].map(f => "ui/" + f),
  ...["de", "fr", "ja", "ko", "pl", "pt-BR", "ru", "sv", "zh"].flatMap(l => ["ui/lang/" + l + ".js", "ui/lang/" + l + ".map.js"]),
];
const marker = ".waitdeck-portable", launchers = ["Waitdeck.cmd", "Demo.cmd"];
// Early v1 receipts used this exact order, before the launcher and the first exercise.
const beforeLaunch = original.filter(name => name !== "src/subagents.js").concat(launchers);
const beforeTrace = beforeLaunch.filter(name => name !== "src/core/trace.js");
const previous = beforeTrace.filter(name => !["ui/explorer.js", "ui/explorer.css"].includes(name));
const legacy = previous.filter(name => !["src/start.js", "ui/first.css", "ui/first.js"].includes(name));
const beforeChat = [...original, ...launchers];
const chat = [...original, "src/adapters/t3-chat.js", "ui/chat.js", "ui/chat.css"];
const beforeStream = [...chat, ...launchers];
const files = [...chat, "src/chat-stream.js"];
const entries = [...files, ...launchers];
const hash = data => createHash("sha256").update(data).digest("hex");

function folder(path) {
  if (!lstatSync(path).isDirectory()) throw Error("Expected a plain folder, not a link: " + path);
}
function read(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 2_000_000) throw Error("Unexpected file: " + path);
  return readFileSync(path);
}
function launcher(mode) {
  // Pin this Node, not a node.exe from the working directory. %~dp0 is expanded only once.
  if (process.platform === "win32" && /[^\x20-\x7e]|[%"]/.test(process.execPath)) throw Error("Use Node in an ASCII path without %.");
  return Buffer.from([
    "@echo off", "setlocal DisableDelayedExpansion", 'cd /d "%~dp0" || exit /b 1',
    '"' + process.execPath + '" "%~dp0bin\\waitdeck.js" --' + mode + " --port 0",
    "exit /b %errorlevel%", "",
  ].join("\r\n"));
}

function install(target) {
  for (const name of folders) folder(join(root, name));
  const data = [...files.map(f => read(join(root, f))), launcher("snapshot"), launcher("demo")];
  const receipt = JSON.stringify({ format: "waitdeck-portable-1", target, hashes: data.map(hash) });
  mkdirSync(target, { mode: 0o700 }); // exclusive, even an empty folder is never taken
  for (const name of folders) mkdirSync(join(target, name), { mode: 0o700 });
  const put = (file, bytes) => writeFileSync(join(target, file), bytes, { flag: "wx", mode: 0o600 });
  put(marker, receipt);
  entries.forEach((name, i) => put(name, data[i]));
}

function rollback(target) {
  // No paths come from the receipt. Refuse even a single new, modified or linked entry.
  folder(target);
  const receipt = String(read(join(target, marker)));
  const original = JSON.parse(receipt);
  const inventory = [legacy, previous, beforeTrace, beforeLaunch, beforeChat, beforeStream].find(list => list.length === original?.hashes?.length) ?? entries;
  const allowed = new Set([...folders, marker, ...inventory]), present = new Set();
  for (const dir of ["", ...folders]) {
    const path = join(target, dir);
    folder(path);
    for (const name of readdirSync(path)) {
      const key = dir ? dir + "/" + name : name;
      if (!allowed.has(key)) throw Error("Extra file found. Left untouched: " + path);
      present.add(key);
    }
  }
  if (original.target !== target || !Array.isArray(original.hashes) || original.hashes.length !== inventory.length ||
      original.hashes.some(h => typeof h !== "string" || !/^[0-9a-f]{64}$/.test(h)))
    throw Error("This is not the original portable folder.");
  // Install creates the complete directory tree and manifest before copying.
  // A missing file needs no deletion. Recheck every surviving byte before the first unlink.
  const expected = { format: "waitdeck-portable-1", target,
    hashes: inventory.map((f, i) => present.has(f) ? hash(read(join(target, f))) : original.hashes[i]) };
  if (receipt !== JSON.stringify(expected)) throw Error("This copy has changed. Left untouched.");
  for (const name of [...inventory, marker]) if (present.has(name)) unlinkSync(join(target, name));
  for (const dir of folders.toReversed()) rmdirSync(join(target, dir));
  rmdirSync(target);
}

try {
  const [action, dest, extra] = process.argv.slice(2);
  if (!["install", "rollback"].includes(action) || !dest || extra !== undefined)
    throw Error('Usage: node scripts/portable.mjs install|rollback "NEW_LOCAL_FOLDER"');
  const path = resolve(dest);
  if (path === parse(path).root || (process.platform === "win32" && (!/^[a-z]:\\/i.test(path) || /[:. ]$|:/.test(basename(path)))))
    throw Error("Choose a local folder below an existing parent.");
  const parent = realpathSync.native(dirname(path));
  if (process.platform === "win32" && !/^[a-z]:\\/i.test(parent)) throw Error("Choose a local parent.");
  const target = join(parent, basename(path));
  if (action === "install") install(target);
  else rollback(target);
  console.log(action === "install" ? "Ready. Open Waitdeck.cmd or Demo.cmd." : "Portable copy removed.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
