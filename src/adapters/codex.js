import { existsSync } from "node:fs";
import { join } from "node:path";
import { cleanToolName, cut, detectPath, editPath, entries, iso, jsonLines, lineChanges, messageText, modelName,
  openDatabase, pathName, pruneLogs, readRecentLog, requestText, session, STALE, unsupported, WEEK } from "./util.js";

const logs = new Map();
const RELEVANT = /"type"\s*:\s*"(?:session_meta|response_item|event_msg|turn_context|compacted|token_usage_record)"/;
const ENDED = { done: "done", cut: "error" }; // a turn left open and silent stays unknown
const DONE = new Set(["task_complete", "turn_complete", "turn_aborted"]);

function quotaFrom(limits) {
  if (!limits) return null;
  const windows = [limits.primary, limits.secondary].filter((window) =>
    window && (Number.isFinite(window.used_percent) || iso(window.resets_at)));
  windows.sort((a, b) => (b.used_percent ?? -1) - (a.used_percent ?? -1));
  const window = windows[0];
  return window ? { usedPercent: Number.isFinite(window.used_percent) ? window.used_percent : null,
    resetsAt: iso(window.resets_at) } : null;
}

function fileEdits(changes, cwd, at) {
  if (!at || !changes || typeof changes !== "object") return [];
  const records = Array.isArray(changes) ? changes.map((item) => [item?.path, item]) : Object.entries(changes);
  const edits = [];
  for (const [file, change] of records) {
    const path = editPath(change?.move_path || file, cwd);
    if (!path) continue;
    const lines = typeof change.content === "string" && change.content.length ?
      change.content.replace(/\r?\n$/, "").split("\n").length : 0;
    const kind = typeof change.type === "string" ? change.type.toLowerCase() : "";
    const counts = kind === "add" ? { added: lines, removed: 0 } : kind === "delete" ?
      { added: 0, removed: lines } : lineChanges(change.unified_diff ?? change.diff);
    if (typeof change.content !== "string" && ["add", "delete"].includes(kind)) {
      if (kind === "add") counts.added = null;
      else counts.removed = null;
    }
    edits.push({ path, at, ...counts });
  }
  return edits;
}

function parseLog(head, tail) {
  const data = { turns: [], firstRequest: "", lastText: "", compactions: 0, quota: null };
  let turn, pending;
  for (const [text, historyOnly] of [[head, Boolean(head)], [tail, false]]) {
    for (const row of jsonLines(text, RELEVANT)) {
      const p = row.payload;
      if (!p || typeof p !== "object") continue;
      if (row.type === "session_meta") {
        if (p.originator === "T3 Code") return null;
        const { id, timestamp, git, source } = p;
        data.meta = { id, timestamp, branch: git?.branch, parent: source?.subagent?.thread_spawn?.parent_thread_id };
        data.cwd = p.cwd ?? null;
        data.model = modelName(p.model) ?? data.model;
        continue;
      }
      if (!data.meta?.id) continue;
      const at = iso(row.timestamp);
      if (at) data.lastAt = at;
      const event = row.type === "event_msg" ? p.type : null;
      const message = row.type === "response_item" && p.type === "message";
      const asked = event === "user_message" ? requestText(p.message) :
        message && p.role === "user" ? requestText(messageText(p.content)) : "";
      if (asked) data.firstRequest ||= cut(asked, 1500);
      if (row.type === "compacted" || event === "context_compacted") data.compactions++;
      if (row.type === "turn_context") {
        data.cwd = p.cwd ?? data.cwd;
        data.model = modelName(p.model) ?? data.model;
      }
      if (row.type === "token_usage_record") data.model = modelName(p.model) ?? data.model;
      if (event === "token_count") data.quota = quotaFrom(p.rate_limits) ?? data.quota;
      if (historyOnly) continue;

      if (["task_started", "turn_started"].includes(event)) {
        const startedAt = iso(p.started_at) ?? at;
        if (turn?.state === "working") {
          turn.endedAt = startedAt;
          turn.state = "cut";
        }
        turn = { id: p.turn_id, asked: pending ?? "", startedAt, endedAt: null, state: "working", answer: "",
          commands: 0, searches: 0, subagents: 0, edits: [] };
        data.turns.push(turn);
        if (data.turns.length > 12) data.turns.shift();
        pending = null;
        data.activity = { code: "starting", detail: null };
        continue;
      }
      if (asked) {
        const prompt = cut(asked, 1500);
        if (turn?.state === "working") {
          if (!turn.asked) turn.asked = prompt;
        } else {
          pending = prompt;
        }
      }
      if (DONE.has(event)) {
        const finished = (!p.turn_id || p.turn_id === turn?.id || !turn?.id) ? turn :
          data.turns.find((entry) => entry.id === p.turn_id);
        const answer = cut(p.last_agent_message, 20000);
        if (answer && (!finished || finished === turn)) data.lastText = answer;
        if (finished) {
          finished.endedAt = iso(p.completed_at) ?? at;
          finished.state = event === "turn_aborted" || p.error ? "cut" : "done";
          if (answer) finished.answer = cut(answer, 1500);
        }
        continue;
      }
      if ((message && p.role === "assistant") || event === "agent_message") {
        const answer = message ? messageText(p.content) : p.message;
        if (typeof answer === "string" && answer.trim()) {
          data.lastText = cut(answer, 20000);
          if (turn?.state === "working") turn.answer = cut(answer, 1500);
          data.activity = { code: "writing", detail: null };
        }
      }
      if (row.type === "compacted" || event === "context_compacted") data.activity = { code: "compacting", detail: null };
      if (row.type === "response_item" && p.type === "reasoning") data.activity = { code: "thinking", detail: null };
      if (row.type === "response_item" && ["function_call", "custom_tool_call"].includes(p.type)) {
        const name = p.name;
        if (["exec_command", "shell", "local_shell", "shell_command"].includes(name)) data.activity = { code: "command", detail: null };
        else if (name === "apply_patch") data.activity = { code: "edit", detail: null };
        else if (name === "spawn_agent") data.activity = { code: "subagent", detail: null };
        else data.activity = { code: "tool", detail: cleanToolName(name) };
      }
      const item = event === "item_completed" ? p.item : null;
      if (!item) continue;
      if (item.type === "CommandExecution") {
        if (turn) turn.commands++;
        data.activity = { code: "command", detail: null };
      } else if (item.type === "FileChange") {
        const edits = fileEdits(item.changes, data.cwd, at);
        if (turn && !["failed", "declined"].includes(item.status)) turn.edits.push(...edits);
        data.activity = { code: "edit", detail: pathName(edits.at(-1)?.path) };
      } else if (item.type === "WebSearch" || (item.type === "Extension" && /web.?search/i.test(item.kind ?? ""))) {
        if (turn) turn.searches++;
        data.activity = { code: "search_web", detail: null };
      } else if (item.type === "CollabAgentToolCall" || item.type === "Subagent") {
        if (turn) turn.subagents++;
        data.activity = { code: "subagent", detail: null };
      }
    }
  }
  return data.meta?.id && data.firstRequest ? data : null;
}

function readTitles(file) {
  if (!existsSync(file)) return new Map();
  let db;
  try {
    db = openDatabase(file);
    const columns = new Set(db.prepare("PRAGMA table_info(threads)").all().map(({ name }) => name));
    const optional = ["model", "archived"].filter((name) => columns.has(name));
    return new Map(db.prepare("SELECT " + ["id", "title", ...optional].join(", ") + " FROM threads").all()
      .map((row) => [row.id, row]));
  } catch { return new Map(); }
  finally { db?.close(); }
}

function fromLog(log, titles, now) {
  const { data, mtimeMs } = log, { meta } = data;
  const title = titles.get(meta.id), latest = data.turns.at(-1);
  const working = latest?.state === "working" && now - mtimeMs < 10 * 60_000;
  const lastActivityAt = data.lastAt ?? new Date(mtimeMs).toISOString();
  const parent = meta.parent;
  return session("codex", meta.id, {
    title: cut(title?.title || data.firstRequest, 160), cwd: data.cwd, branch: meta.branch ?? null,
    createdAt: iso(meta.timestamp) ?? data.turns[0]?.startedAt ?? lastActivityAt, lastActivityAt,
    since: (working ? latest.startedAt : latest?.endedAt) ?? lastActivityAt, state: working ? "working" : ENDED[latest?.state] ?? "unknown",
    stateReason: !working && latest?.state === "cut" ? "interrupted" : null,
    model: data.model ?? modelName(title?.model), parentId: typeof parent === "string" ? "codex:" + parent : null,
    lastText: data.lastText, closed: Boolean(title?.archived) || (!working && now - mtimeMs > STALE),
    turns: data.turns.map(({ asked, startedAt, endedAt, state, answer }) =>
      ({ asked, startedAt: startedAt ?? lastActivityAt, endedAt, state, answer })),
    activity: working ? data.activity ?? { code: "starting", detail: null } : null,
    counts: { commands: latest?.commands ?? 0, files: new Set(latest?.edits.map((edit) => edit.path)).size,
      searches: latest?.searches ?? 0, subagents: latest?.subagents ?? 0 },
    edits: data.turns.flatMap((turn) => turn.edits), compactions: data.compactions, quota: data.quota,
  });
}

function calendarDirectories(root, pattern) {
  return entries(root).filter((entry) => entry.isDirectory() && pattern.test(entry.name)).map((entry) => join(root, entry.name));
}

const sessionsPath = (env) => join(env.home, ".codex", "sessions");

export default {
  id: "codex",
  name: "Codex",
  async detect(env) { return detectPath(sessionsPath(env)); },
  async list(env) {
    const root = sessionsPath(env), now = env.now(), found = new Map(), seen = new Set();
    for (const year of calendarDirectories(root, /^\d{4}$/)) {
      for (const month of calendarDirectories(year, /^(0[1-9]|1[0-2])$/)) {
        for (const day of calendarDirectories(month, /^(0[1-9]|[12]\d|3[01])$/)) {
          for (const entry of entries(day)) {
            if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
            const file = join(day, entry.name), log = readRecentLog(file, now - WEEK, logs, parseLog);
            if (!log) continue;
            seen.add(file);
            if (!log.data) continue;
            const id = log.data.meta.id;
            if (!found.has(id) || found.get(id).mtimeMs < log.mtimeMs) found.set(id, log);
          }
        }
      }
    }
    pruneLogs(logs, seen);
    if (!found.size) return [];
    const titles = readTitles(join(env.home, ".codex", "state_5.sqlite"));
    return [...found.values()].map((log) => fromLog(log, titles, now));
  },
  async send() { return unsupported(); },
};
