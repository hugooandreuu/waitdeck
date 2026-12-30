import { existsSync } from "node:fs";
import { join } from "node:path";
import { reviewModel } from "../core/observed.js";
import { change as record, report } from "../core/trace.js";
import { enableResume, resume } from "./resume.js";
import { cleanToolName, cut, MAX_ANSWER, detectPath, eachLog, editPath, entries, iso, jsonLines, lineChanges, logReader, messageText, modelName,
  openDatabase, pathName, requestText, session, shownTurns, STALE, textOr, WEEK } from "./util.js";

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
  const records = Array.isArray(changes) ? changes.map((item) => [item?.path, item]) :
    changes && typeof changes === "object" ? Object.entries(changes) : [];
  // Keep incomplete records in the version log only. Otherwise a second
  // edit with a missing path or timestamp leaves an old review current.
  if (!records.length) return [{ path: null, at, body: null }];
  const edits = [];
  for (const [file, change] of records) {
    const path = editPath(change?.move_path || file, cwd);
    const text = change?.content; // without it the size is not known, which is not the same as zero
    const lines = typeof text === "string" ? (text ? text.replace(/\r?\n$/, "").split("\n").length : 0) : null;
    const kind = typeof change?.type === "string" ? change.type.toLowerCase() : "";
    const counts = kind === "add" ? { added: lines, removed: 0 } : kind === "delete" ?
      { added: 0, removed: lines } : lineChanges(change?.unified_diff ?? change?.diff);
    const diff = change?.unified_diff ?? change?.diff;
    const body = typeof text === "string" || (typeof diff === "string" && diff.trim())
      ? JSON.stringify([file, change]) : null;
    edits.push({ path, at, ...counts, body });
  }
  return edits;
}

function parseLog(head, tail, partial) {
  const data = { turns: [], firstRequest: "", lastText: "", compactions: 0, quota: null };
  let turn, pending, referenceText, talked = false;
  const open = (id, asked, startedAt, partial = false) => {
    turn = { id, asked: cut(asked, 1500), ref: globalThis.WaitdeckCoach.reference(asked), partial, startedAt,
      endedAt: null, state: "working", answer: "", commands: 0, searches: 0, subagents: 0, edits: [],
      questions: new Set(), failure: null };
    data.turns.push(turn);
    referenceText = turn.ref ? asked : null;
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
        data.meta = { id, timestamp, branch: git?.branch, parent: source?.subagent?.thread_spawn?.parent_thread_id,
          cli: source === "cli" && p.originator === "codex_cli_rs", cwd: p.cwd };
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
        data.modelId = p.model;
        data.effort = p.effort;
        data.model = modelName(p.model) ?? data.model;
      }
      if (row.type === "token_usage_record" && modelName(p.model)) {
        if (p.model !== data.modelId) data.effort = null;
        data.modelId = p.model;
        data.model = modelName(p.model);
      }
      if (event === "token_count") data.quota = quotaWindows(p.rate_limits) ?? data.quota;
      if (historyOnly) continue;
      if (turn?.state === "working" && (row.type === "turn_context" || row.type === "token_usage_record")) {
        turn.modelId = p.turn_id && p.turn_id !== turn.id ? null : p.model;
      }

      if (["task_started", "turn_started"].includes(event)) {
        const startedAt = iso(p.started_at) ?? at;
        if (turn?.state === "working") {
          turn.endedAt = startedAt;
          turn.state = "cut";
        }
        open(p.turn_id, pending?.text ?? "", startedAt);
        if (pending?.id && pending.id !== turn.id) turn.ref = null;
        pending = null;
        data.activity = { code: "starting", detail: null };
        continue;
      }
      if (partial && !turn && (DONE.has(event) || event === "error" || event === "item_completed" || event === "agent_message" ||
        (row.type === "response_item" && (WORK.has(p.type) || (message && p.role === "assistant")))))
        open(p.turn_id, "", at, true); // it began before the part that is read
      if (asked) {
        if (turn?.state === "working") {
          if (!turn.asked) {
            turn.asked = cut(asked, 1500);
            turn.ref = globalThis.WaitdeckCoach.reference(asked);
            referenceText = turn.ref ? asked : null;
          } else if (turn.ref && referenceText !== asked) turn.ref = null;
          if (p.turn_id && p.turn_id !== turn.id) turn.ref = null;
        } else {
          pending = { id: p.turn_id, text: cut(asked, 20001) };
        }
      }
      if (DONE.has(event)) {
        const finished = (!p.turn_id || p.turn_id === turn?.id || !turn?.id) ? turn :
          data.turns.find((entry) => entry.id === p.turn_id);
        const answer = cut(p.last_agent_message, MAX_ANSWER);
        if (answer && (!finished || finished === turn)) data.lastText = answer;
        if (finished) {
          // A visible answer may be commentary or belong to an adjacent
          // turn. Only an explicit, matching completion can be a report.
          if (finished.state !== "working" || finished.id !== p.turn_id || !answer) finished.ref = null;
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
          data.lastText = cut(answer, MAX_ANSWER);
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
        if (turn && !["failed", "declined"].includes(item.status)) {
          const run = p.turn_id && p.turn_id !== turn.id ? null : turn.id;
          const modelId = run ? turn.modelId : null;
          for (const { body, ...edit } of edits) turn.edits.push({ ...edit, modelId,
            log: record(run, modelId, edit.path, item.status && item.status !== "completed" ? null : body, at) });
        }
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
  data.pending = Boolean(pending);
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
  } catch { return null; }
  finally { db?.close(); }
}

function fromLog(log, titles, now) {
  const { data, mtimeMs } = log, { meta } = data;
  const title = titles.get(meta.id), latest = data.turns.at(-1);
  const asking = latest?.state === "working" && latest.questions.size > 0;
  const working = !asking && latest?.state === "working" && now - mtimeMs < 10 * 60_000;
  const lastActivityAt = data.lastAt ?? new Date(mtimeMs).toISOString();
  const parent = meta.parent;
  const numberOf = t => data.turns.indexOf(t) + (data.turns[0].partial ? 0 : 1);
  return session("codex", meta.id, {
    title: cut(title?.title || data.firstRequest || "Untitled", 160), cwd: data.cwd, branch: meta.branch ?? null,
    createdAt: iso(meta.timestamp) ?? data.turns[0]?.startedAt ?? lastActivityAt, lastActivityAt,
    since: (asking ? latest.questionAt : working ? latest.startedAt : latest?.endedAt) ?? lastActivityAt,
    state: asking ? "waiting_input" : working ? "working" : ENDED[latest?.state] ?? "unknown",
    stateReason: latest?.state === "cut" ? latest.failure ?? "interrupted" : null,
    modelId: data.modelId, effort: data.effort,
    model: data.model ?? modelName(title?.model), parentId: typeof parent === "string" ? "codex:" + parent : null,
    lastText: data.lastText, closed: Boolean(title?.archived) || (!working && now - mtimeMs > STALE),
    turns: shownTurns(data.turns, { at: lastActivityAt }),
    activity: working ? data.activity ?? { code: "starting", detail: null } : null,
    counts: { commands: latest?.commands ?? 0, files: new Set(latest?.edits.filter(e => e.path && e.at).map(e => e.path)).size,
      searches: latest?.searches ?? 0, subagents: latest?.subagents ?? 0 },
    reviewModelId: reviewModel(data.turns.flatMap(t => t.edits.map(e => e.modelId)), data.modelId),
    editLog: data.turns.flatMap(t => t.edits.map(e => ({ ...e.log, number: numberOf(t) }))),
    reports: data.turns.filter(t => t.state === "done" && !t.partial && t.ref)
      .map(t => report(t.id, t.modelId, t.ref, t.answer, t.startedAt, t.endedAt, numberOf(t))).filter(Boolean),
    edits: data.turns.flatMap(t => t.edits.filter(e => e.path && e.at).map(({ modelId, log, ...edit }) => edit)),
    compactions: data.compactions, quota: quotaAt(data.quota, now),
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
    const reader = logReader(now - WEEK, env.fresh ? new Map() : logs, parseLog);
    const files = new Map(), duplicates = new Set();
    for (const year of calendarDirectories(root, /^\d{4}$/)) {
      for (const month of calendarDirectories(year, /^(0[1-9]|1[0-2])$/)) {
        for (const day of calendarDirectories(month, /^(0[1-9]|[12]\d|3[01])$/)) {
          for (const entry of entries(day)) {
            if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
            const suffix = /([a-f0-9-]{36})\.jsonl$/i.exec(entry.name)?.[1]?.toLowerCase();
            if (suffix && files.has(suffix)) duplicates.add(suffix);
            if (suffix) files.set(suffix, join(day, entry.name));
            if (env.fresh && suffix !== env.fresh.toLowerCase()) continue;
            const log = reader.read(join(day, entry.name));
            if (!log) continue;
            const id = log.data.meta.id;
            if (found.has(id)) duplicates.add(id.toLowerCase());
            if (suffix !== id.toLowerCase()) duplicates.add(id.toLowerCase());
            if (!found.has(id) || found.get(id).mtimeMs < log.mtimeMs) found.set(id, log);
          }
        }
      }
    }
    reader.finish();
    if (!found.size) return [];
    const titles = readTitles(join(codexHome(env), "state_5.sqlite"));
    return eachLog([...found.values()], (log) => {
      const s = fromLog(log, titles ?? new Map(), now), { meta, turns, pending } = log.data, key = meta.id.toLowerCase();
      if (titles && meta.cli && meta.cwd === s.cwd && !pending && !duplicates.has(key) && files.has(key))
        enableResume(env, s, files.get(key), log, turns.at(-1)?.id);
      return s;
    });
  },
  async read(env, id) { return (await this.list({ ...env, fresh: id })).find(s => s.nativeId === id); },
  async send(env, id, text) { return resume(env, "codex", id, text); },
};
