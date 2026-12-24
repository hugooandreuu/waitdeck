import { existsSync } from "node:fs";
import { join } from "node:path";
import { cleanToolName, cut, detectPath, eachLog, editPath, entries, iso, jsonLines, lineChanges, logReader, messageText, modelName,
  openDatabase, pathName, requestText, session, shownTurns, STALE, textOr, unsupported, WEEK } from "./util.js";

const logs = new Map();
const RELEVANT = /"type"\s*:\s*"(?:session_meta|response_item|event_msg|turn_context|compacted|token_usage_record)"/;
const ENDED = { done: "done", cut: "error" }; // a turn left open and silent stays unknown
const DONE = new Set(["task_complete", "turn_complete", "turn_aborted"]);
const WORK = new Set(["function_call", "custom_tool_call", "function_call_output", "custom_tool_call_output", "reasoning"]);

/** "quota", "connection" or null. The code is a word, or an object with a single key when it carries details. */
function failureReason(error) {
  const info = error?.codex_error_info, code = typeof info === "string" ? info : Object.keys(info ?? {})[0] ?? "";
  if (code === "usage_limit_exceeded") return "quota";
  return /connection|stream|overloaded|internal_server|too_many_failed/.test(code) ? "connection" : null;
}

function quotaWindows(limits) {
  const windows = [limits?.primary, limits?.secondary].map((window) => window && ({
    usedPercent: Number.isFinite(window.used_percent) ? window.used_percent : null, resetsAt: iso(window.resets_at) }))
    .filter((window) => window && (window.usedPercent !== null || window.resetsAt));
  return windows.length ? windows : null;
}

/** The fullest window among those still running: one that has already started again says nothing about now. */
function quotaAt(windows, now) {
  return (windows ?? []).filter(({ resetsAt }) => !resetsAt || Date.parse(resetsAt) > now)
    .sort((a, b) => (b.usedPercent ?? -1) - (a.usedPercent ?? -1))[0] ?? null;
}

function fileEdits(changes, cwd, at) {
  if (!at || !changes || typeof changes !== "object") return [];
  const records = Array.isArray(changes) ? changes.map((item) => [item?.path, item]) : Object.entries(changes);
  const edits = [];
  for (const [file, change] of records) {
    const path = editPath(change?.move_path || file, cwd);
    if (!path) continue;
    const lines = typeof change?.content === "string" && change.content.length ?
      change.content.replace(/\r?\n$/, "").split("\n").length : 0;
    const kind = typeof change?.type === "string" ? change.type.toLowerCase() : "";
    const counts = kind === "add" ? { added: lines, removed: 0 } : kind === "delete" ?
      { added: 0, removed: lines } : lineChanges(change?.unified_diff ?? change?.diff);
    if (typeof change?.content !== "string" && ["add", "delete"].includes(kind)) {
      if (kind === "add") counts.added = null;
      else counts.removed = null;
    }
    edits.push({ path, at, ...counts });
  }
  return edits;
}

function parseLog(head, tail, partial) {
  const data = { turns: [], firstRequest: "", lastText: "", compactions: 0, quota: null };
  let turn, pending, talked = false;
  const open = (id, asked, startedAt, partial = false) => {
    turn = { id, asked, partial, startedAt, endedAt: null, state: "working", answer: "", commands: 0, searches: 0, subagents: 0, edits: [],
      questions: new Set(), failure: null };
    data.turns.push(turn);
    if (!partial) data.lastText = ""; // what was said before does not answer this request
    if (data.turns.length > 12) data.turns.shift();
  };
  for (const [text, historyOnly] of [[head, Boolean(head)], [tail, false]]) {
    for (const row of jsonLines(text, RELEVANT)) {
      const p = row.payload;
      if (!p || typeof p !== "object") continue;
      if (row.type === "session_meta") {
        if (data.meta) continue; // a helper may carry a copy of its parent's
        if (p.originator === "T3 Code") return null;
        const { id, timestamp, git, source } = p;
        if (typeof id !== "string" || !id) continue;
        data.meta = { id, timestamp, branch: git?.branch, parent: source?.subagent?.thread_spawn?.parent_thread_id };
        data.cwd = textOr(p.cwd);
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
      if (asked || partial || (message && p.role === "user" && Array.isArray(p.content) &&
        p.content.some((block) => block?.type === "input_image"))) talked = true;
      if (row.type === "compacted" || event === "context_compacted") data.compactions++;
      if (row.type === "turn_context") {
        data.cwd = textOr(p.cwd) ?? data.cwd;
        data.model = modelName(p.model) ?? data.model;
      }
      if (row.type === "token_usage_record") data.model = modelName(p.model) ?? data.model;
      if (event === "token_count") data.quota = quotaWindows(p.rate_limits) ?? data.quota;
      if (historyOnly) continue;

      if (["task_started", "turn_started"].includes(event)) {
        const startedAt = iso(p.started_at) ?? at;
        if (turn?.state === "working") {
          turn.endedAt = startedAt;
          turn.state = "cut";
        }
        open(p.turn_id, pending ?? "", startedAt);
        pending = null;
        data.activity = { code: "starting", detail: null };
        continue;
      }
      if (partial && !turn && (DONE.has(event) || event === "error" || event === "item_completed" || event === "agent_message" ||
        (row.type === "response_item" && (WORK.has(p.type) || (message && p.role === "assistant")))))
        open(p.turn_id, "", at, true); // it began before the part that is read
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
          if (p.error) finished.failure = failureReason(p.error);
          finished.state = event === "turn_aborted" || p.error || finished.failure ? "cut" : "done";
          finished.questions.clear();
          if (answer) finished.answer = cut(answer, 1500);
        }
        continue;
      }
      // Some errors are only notices. One that explains a cut counts unless the turn goes on afterwards.
      if (event === "error" && turn) turn.failure = failureReason(p);
      else if (turn && (event === "item_completed" || event === "agent_message" || row.type === "response_item")) turn.failure = null;
      if (turn && row.type === "response_item") {
        if (p.type === "function_call" && /^request_user_input/.test(p.name ?? "")) {
          turn.questions.add(p.call_id);
          turn.questionAt = at;
        } else if (p.type === "function_call_output") turn.questions.delete(p.call_id);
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
  return data.meta?.id ? (talked ? data : null) : undefined;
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
  const asking = latest?.state === "working" && latest.questions.size > 0;
  const working = !asking && latest?.state === "working" && now - mtimeMs < 10 * 60_000;
  const lastActivityAt = data.lastAt ?? new Date(mtimeMs).toISOString();
  const parent = meta.parent;
  return session("codex", meta.id, {
    title: cut(title?.title || data.firstRequest || "Untitled", 160), cwd: data.cwd, branch: meta.branch ?? null,
    createdAt: iso(meta.timestamp) ?? data.turns[0]?.startedAt ?? lastActivityAt, lastActivityAt,
    since: (asking ? latest.questionAt : working ? latest.startedAt : latest?.endedAt) ?? lastActivityAt,
    state: asking ? "waiting_input" : working ? "working" : ENDED[latest?.state] ?? "unknown",
    stateReason: latest?.state === "cut" ? latest.failure ?? "interrupted" : null,
    model: data.model ?? modelName(title?.model), parentId: typeof parent === "string" ? "codex:" + parent : null,
    lastText: data.lastText, closed: Boolean(title?.archived) || (!working && now - mtimeMs > STALE),
    turns: shownTurns(data.turns, { at: lastActivityAt }),
    activity: working ? data.activity ?? { code: "starting", detail: null } : null,
    counts: { commands: latest?.commands ?? 0, files: new Set(latest?.edits.map((edit) => edit.path)).size,
      searches: latest?.searches ?? 0, subagents: latest?.subagents ?? 0 },
    edits: data.turns.flatMap((turn) => turn.edits), compactions: data.compactions, quota: quotaAt(data.quota, now),
  });
}

function calendarDirectories(root, pattern) {
  return entries(root).filter((entry) => entry.isDirectory() && pattern.test(entry.name)).map((entry) => join(root, entry.name));
}

const codexHome = (env) => env.codexHome || join(env.home, ".codex");
const sessionsPath = (env) => join(codexHome(env), "sessions");

export default {
  id: "codex",
  name: "Codex",
  async detect(env) { return detectPath(sessionsPath(env)); },
  async list(env) {
    const root = sessionsPath(env), now = env.now(), found = new Map();
    const reader = logReader(now - WEEK, logs, parseLog);
    for (const year of calendarDirectories(root, /^\d{4}$/)) {
      for (const month of calendarDirectories(year, /^(0[1-9]|1[0-2])$/)) {
        for (const day of calendarDirectories(month, /^(0[1-9]|[12]\d|3[01])$/)) {
          for (const entry of entries(day)) {
            if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
            const log = reader.read(join(day, entry.name));
            if (!log) continue;
            const id = log.data.meta.id;
            if (!found.has(id) || found.get(id).mtimeMs < log.mtimeMs) found.set(id, log);
          }
        }
      }
    }
    reader.finish();
    if (!found.size) return [];
    const titles = readTitles(join(codexHome(env), "state_5.sqlite"));
    return eachLog([...found.values()], (log) => fromLog(log, titles, now));
  },
  async send() { return unsupported(); },
};
