import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { posix, win32 } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
export const WEEK = 7 * 86_400_000;
export const STALE = 2 * 86_400_000; // Claude Code and Codex do not say when you are done with a session
export const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export function run(cmd, args, { input, timeoutMs = 5_000, cwd, windowsVerbatimArguments = false, maxBytes = Infinity, onClient } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, windowsVerbatimArguments, windowsHide: true, shell: false,
      stdio: [input == null ? "ignore" : "pipe", "pipe", "pipe"] });
    onClient?.(child);
    const stdout = [], stderr = [];
    let timedOut = false, inputFailed = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill("SIGKILL"); } catch { /* do not infer exit from a failed signal */ }
      child.stdin?.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      // The lock still belongs to the child until close, even if the OS refuses both signals.
      if (!child.killed && child.exitCode == null) resolve({ code: null, stdout: "", stderr: "", timedOut });
    }, timeoutMs);
    const collect = (parts, chunk) => {
      maxBytes -= chunk.length;
      if (maxBytes >= 0) parts.push(chunk);
    };
    child.stdout.on("data", (chunk) => collect(stdout, chunk));
    child.stderr.on("data", (chunk) => collect(stderr, chunk));
    child.on("error", (error) => {
      // Windows can emit error on a denied kill after a successful spawn.
      // Only a failed launch is final. A live child still needs the deadline.
      if (!child.pid) { clearTimeout(timer); reject(error); }
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code: inputFailed || maxBytes < 0 ? null : code, stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8"), timedOut });
    });
    if (child.stdin) {
      child.stdin.on("error", (error) => { if (!["EPIPE", "ERR_STREAM_DESTROYED"].includes(error.code)) inputFailed = true; });
      child.stdin.end(input);
    }
  });
}

/** No -wal and no -journal next to it: nobody has the database open, so its file cannot change under us. */
export const atRest = (file) => !existsSync(file + "-wal") && !existsSync(file + "-journal");

/** node:sqlite, loaded only when it is needed. */
export function sqlite() {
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
  return DatabaseSync;
}

export function openDatabase(file) {
  const DatabaseSync = sqlite();
  // With a -wal but no -shm, opening it would create the -shm: whoever had it open closed badly, and only they should mend it.
  if (existsSync(file + "-wal") && !existsSync(file + "-shm")) throw adapterError("not_running");
  // Reading a WAL database at rest would leave -wal and -shm files in somebody else's folder. "immutable" does not.
  // While it is in use, a normal reader leaves its mark in the -shm: "readonly_shm" reads without touching it.
  const db = new DatabaseSync(`${pathToFileURL(file).href}?${atRest(file) ? "immutable" : "readonly_shm"}=1`, { readOnly: true });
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
    const value = { mtimeMs, size, ino, completeLine: tail.endsWith("\n"), data: null };
    try { value.data = parse(head, tail, tailStart > 0); } catch { value.data = undefined; }
    cache.set(file, value);
    return value;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw adapterError("unreadable", error);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * Reads many logs so that a bad one costs only itself. `parse` returns null for a session that does not belong here and
 * undefined for a file it cannot make sense of. If nothing at all could be read, that is reported instead of "no sessions".
 */
export function logReader(since, cache, parse, tailBytes) {
  const seen = new Set();
  let known = 0, strange = 0, failure;
  return {
    read(file) {
      let log;
      try { log = readRecentLog(file, since, cache, parse, tailBytes); }
      catch (error) { failure ??= error; return null; }
      if (!log) return null;
      seen.add(file);
      if (log.data !== undefined) known++;
      else if (log.size > 4096) strange++; // smaller ones are sessions opened and left without a word
      return log.data ? log : null;
    },
    finish() {
      for (const file of cache.keys()) if (!seen.has(file)) cache.delete(file);
      if (known) return;
      if (failure) throw failure;
      if (strange) throw adapterError("format_changed");
    },
  };
}

/** Turns each log into a session. One with something impossible inside is left out and does not hide the others. */
export function eachLog(logs, make) {
  const sessions = [];
  let broken;
  for (const log of logs) {
    try { sessions.push(make(log)); } catch (error) { broken ??= error; }
  }
  if (broken && !sessions.length) throw adapterError("format_changed", broken);
  return sessions;
}

export function iso(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const millis = typeof value === "number" && Math.abs(value) < 1e11 ? value * 1000 : value;
  const date = new Date(millis);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

/** As much of an answer as is read to find what it asks. The page gets less. */
export const MAX_ANSWER = 200_000;

export function cut(text, max) {
  if (typeof text !== "string") return "";
  if (text.length <= max) return text;
  let end = max - 1;
  if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
  return text.slice(0, end) + "…";
}

const CONTEXT = /context|reminder|instructions|notice|guidelines|metadata|^user-prompt-submit-hook$/i;

/** Where the block of context that opens the text ends, or 0. The name is read first so that hostile text stays fast. */
function contextEnd(text) {
  const attached = /^\[User attached[^\]]*\]\s*/i.exec(text);
  if (attached) return attached[0].length;
  const open = /^(?:# AGENTS\.md instructions[^\n]*\n\s*)?<([\w-]{1,80})(?![\w-])[^>]*>/i.exec(text);
  if (!open || !CONTEXT.test(open[1])) return 0;
  const close = new RegExp("</" + open[1] + "\\s*>\\s*", "ig");
  close.lastIndex = open[0].length;
  return close.exec(text) ? close.lastIndex : 0;
}

const REPLY = "<send_user_message_question_reply>", REPLY_END = "</send_user_message_question_reply>";

/** What was answered in the app, as a person would say it. Anything that is not one of its replies stays as it was written. */
function chosenReply(part) {
  for (const end of new Set([part.indexOf(REPLY_END), part.lastIndexOf(REPLY_END)])) { // an answer may quote the tag
    const answers = end < 0 ? null : parseJson(part.slice(0, end));
    if (Array.isArray(answers)) return answers.map((item) => [item?.question, item?.answer]
      .filter((text) => typeof text === "string").join(" ")).join("\n") + part.slice(end + REPLY_END.length);
  }
  return REPLY + part;
}

export function requestText(text) {
  let value = typeof text === "string" ? text.trim() : "";
  for (let end; (end = contextEnd(value));) value = value.slice(end);
  // Wrappers the apps put around what the person wrote, chose or scheduled. The limits keep hostile text fast.
  const task = /^<scheduled-task\b[^<>]{0,500}>/.exec(value)?.[0];
  if (task) return /\bname="([^"]*)"/.exec(task)?.[1] ?? "";
  const [first, ...replies] = value.replace(/<\/?pasted_content\b[^<>]{0,100}>/g, "").split(REPLY);
  return (first + replies.map(chosenReply).join("")).trim();
}

/** The turns to show. One that began before the part that is read has no request, so it only counts while it is the latest. */
export function shownTurns(turns, fallback) {
  return turns.filter((turn) => !turn.partial || turn === turns.at(-1)).map(({ partial, asked, startedAt, endedAt, state, answer }) =>
    ({ asked: asked || (partial && fallback.asked) || "", startedAt: startedAt ?? fallback.at, endedAt, state, answer }));
}

export function messageText(content) {
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content
    .filter((block) => ["text", "input_text", "output_text"].includes(block?.type))
    .map((block) => block.text ?? "").join("\n") : "";
}

// A later reply or a new selection must not replace the author of an edit.
// One missing or conflicting attribution makes the whole group uncertain.
export function reviewModel(ids, fallback) {
  if (!ids.length) return fallback ?? null;
  const [id] = ids;
  return typeof id === "string" && ids.every(value => value === id) ? id : null;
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

/** A text that is not empty, or null: the agents' files can bring anything in any field. */
export const textOr = (value) => (typeof value === "string" && value ? value : null);

export function session(harness, nativeId, fields) {
  fields = { ...fields, cwd: textOr(fields.cwd), branch: textOr(fields.branch) };
  return {
    id: `${harness}:${nativeId}`, nativeId, harness,
    title: "Untitled", project: pathName(fields.cwd) ?? "No project",
    state: "unknown", stateReason: null, since: fields.lastActivityAt,
    lastText: "", model: null, parentId: null, openUrl: null, closed: false, queued: false,
    reply: "none", turns: [], activity: null, counts: { commands: 0, files: 0, searches: 0, subagents: 0 },
    tasks: [], edits: [], compactions: 0, quota: null, ...fields,
  };
}

export function unsupported() {
  return { result: "unsupported", detail: null };
}
