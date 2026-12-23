import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { posix, win32 } from "node:path";

const require = createRequire(import.meta.url);
export const WEEK = 7 * 86_400_000;
export const STALE = 2 * 86_400_000; // Claude Code and Codex do not say when you are done with a session
export const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export function run(cmd, args, { input, timeoutMs = 5_000, cwd, windowsVerbatimArguments = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, windowsVerbatimArguments, windowsHide: true, shell: false,
      stdio: [input == null ? "ignore" : "pipe", "pipe", "pipe"] });
    const stdout = [], stderr = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
      child.stdin?.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeoutMs);
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8"), timedOut });
    });
    if (child.stdin) {
      child.stdin.on("error", (error) => { if (!["EPIPE", "ERR_STREAM_DESTROYED"].includes(error.code)) reject(error); });
      child.stdin.end(input);
    }
  });
}

export function openDatabase(file) {
  // Node 22 may emit an experimental warning when this built-in is first loaded.
  const emit = process.emitWarning;
  let DatabaseSync;
  try {
    process.emitWarning = function (warning, options, ...args) {
      const type = typeof options === "string" ? options : options?.type ?? warning?.name;
      if (type === "ExperimentalWarning" && /\bSQLite\b/i.test(warning.message ?? warning)) return;
      return emit.call(this, warning, options, ...args);
    };
    ({ DatabaseSync } = require("node:sqlite"));
  } finally {
    process.emitWarning = emit;
  }
  const db = new DatabaseSync(file, { readOnly: true });
  try { db.exec("PRAGMA busy_timeout = 100"); }
  catch (error) { db.close(); throw error; }
  return db;
}

export function adapterError(code, cause) {
  return Object.assign(new Error(code, { cause }), { code });
}

export function detectPath(path) {
  return { found: existsSync(path), detail: null };
}

export function entries(path) {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw adapterError("unreadable", error);
  }
}

function readSegment(fd, start, size, partialStart, partialEnd) {
  const bytes = Buffer.allocUnsafe(size);
  let read = 0;
  while (read < size) {
    const length = readSync(fd, bytes, read, size - read, start + read);
    if (length === 0) break;
    read += length;
  }
  if (!read) return "";
  const first = partialStart && bytes[0] !== 10 ? bytes.subarray(0, read).indexOf(10) + 1 : Number(partialStart);
  const last = partialEnd ? bytes.subarray(0, read).lastIndexOf(10) : read;
  if ((partialStart && first === 0) || last <= first) return "";
  return bytes.toString("utf8", first, last);
}

export function* jsonLines(text, relevant) {
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline < 0 ? text.length : newline;
    const line = text.slice(start, end);
    start = end + 1;
    if (!line || (relevant && !relevant.test(line))) continue;
    const row = parseJson(line);
    if (row && typeof row === "object") yield row;
  }
}

export function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export function readRecentLog(file, since, cache, parse, tailBytes = 2 * 1024 * 1024) {
  let fd;
  try {
    const { mtimeMs, size, ino } = statSync(file);
    if (mtimeMs < since) return null;
    const cached = cache.get(file);
    if (cached?.mtimeMs === mtimeMs && cached.size === size && cached.ino === ino) return cached;

    fd = openSync(file, "r");
    const tailStart = Math.max(0, size - tailBytes);
    const headSize = Math.min(tailStart, 192 * 1024);
    const head = headSize ? readSegment(fd, 0, headSize, false, true) : "";
    // Include the preceding byte so a line aligned with the cutoff is preserved.
    const tailOffset = tailStart > 0 ? tailStart - 1 : 0;
    const tail = readSegment(fd, tailOffset, size - tailOffset, tailStart > 0, false);
    const value = { mtimeMs, size, ino, data: parse(head, tail) };
    cache.set(file, value);
    return value;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw adapterError("unreadable", error);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function pruneLogs(cache, seen) {
  for (const file of cache.keys()) if (!seen.has(file)) cache.delete(file);
}

export function iso(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const millis = typeof value === "number" && Math.abs(value) < 1e11 ? value * 1000 : value;
  const date = new Date(millis);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

export function cut(text, max) {
  if (typeof text !== "string") return "";
  if (text.length <= max) return text;
  let end = max - 1;
  if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
  return text.slice(0, end) + "…";
}

const initialContext = /^(?:(?:# AGENTS\.md instructions[^\n]*\n\s*)?<([\w-]*(?:context|reminder|instructions|notice|guidelines|metadata)[\w-]*)\b[^>]*>[\s\S]*?<\/\1\s*>|<user-prompt-submit-hook\b[^>]*>[\s\S]*?<\/user-prompt-submit-hook\s*>|\[User attached[^\]]*\])\s*/i;

export function requestText(text) {
  let value = typeof text === "string" ? text.trim() : "";
  let match;
  while ((match = initialContext.exec(value))) value = value.slice(match[0].length);
  return value.trim();
}

export function messageText(content) {
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content
    .filter((block) => ["text", "input_text", "output_text"].includes(block?.type))
    .map((block) => block.text ?? "").join("\n") : "";
}

export function modelName(value) {
  if (typeof value !== "string" || !value || value === "<synthetic>") return null;
  const model = value.toLowerCase().replace(/-\d{8}$/, "");
  const names = /(?:^|[-.])(fable|opus|sonnet|haiku|helio|sol|luna|astra|spark|neon|codex)(?=$|[-.])/g;
  const words = [...model.matchAll(names)].map((match) => match[1]);
  const version = (model.match(/\d+/g) ?? []).join(".");
  if (words.length) return words.map((word) => word[0].toUpperCase() + word.slice(1)).join(" ") + (version ? " " + version : "");
  if (model.startsWith("gpt-")) return "GPT-" + model.slice(4).replace(/^([\d.]+)-(\d+)(?=-|$)/, "$1.$2");
  if (model.startsWith("gemini-")) return "Gemini " + model.slice(7).replaceAll("-", " ");
  return value;
}

export function pathName(path) {
  return typeof path === "string" && path ? path.split(/[\\/]/).filter(Boolean).at(-1) ?? null : null;
}

export function editPath(path, cwd) {
  if (typeof path !== "string" || !path) return null;
  const paths = /^[a-z]:|^\\\\/i.test(path) || /^[a-z]:|^\\\\/i.test(cwd ?? "") ? win32 : posix;
  if (paths.isAbsolute(path)) return paths.normalize(path);
  return cwd && paths.isAbsolute(cwd) ? paths.resolve(cwd, path) : null;
}

export function cleanToolName(name) {
  return typeof name === "string" && /^[\w.-]+$/.test(name) ? cut(name.split("__").at(-1), 120) : null;
}

export function lineChanges(diff) {
  if (typeof diff !== "string" || !/^@@ /m.test(diff)) return { added: null, removed: null };
  let added = 0, removed = 0, inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@ ")) inHunk = true;
    else if (line.startsWith("diff --git ")) inHunk = false;
    else if (inHunk && line.startsWith("+")) added++;
    else if (inHunk && line.startsWith("-")) removed++;
  }
  return { added, removed };
}

export function session(harness, nativeId, fields) {
  return {
    id: `${harness}:${nativeId}`, nativeId, harness,
    title: "Untitled", project: pathName(fields.cwd) ?? "No project", cwd: null, branch: null,
    state: "unknown", stateReason: null, since: fields.lastActivityAt,
    lastText: "", model: null, parentId: null, openUrl: null, closed: false, queued: false,
    reply: "none", turns: [], activity: null, counts: { commands: 0, files: 0, searches: 0, subagents: 0 },
    tasks: [], edits: [], compactions: 0, quota: null, ...fields,
  };
}

export function unsupported() {
  return { result: "unsupported", detail: null };
}
