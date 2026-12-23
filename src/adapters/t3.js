import { existsSync, readFileSync, statSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { adapterError, cleanToolName, cut, detectPath, editPath, iso, lineChanges, modelName, openDatabase, pathName,
  requestText, run, session, UUID } from "./util.js";

const P = "orchestration_v2_projection_";
const ACTIVE = new Set(["preparing", "starting", "running", "waiting"]);
const CUT = new Set(["failed", "interrupted", "cancelled"]);
const snapshots = new WeakMap();
const ACTIVITY = {
  file_change: "edit", command_execution: "command", file_search: "search_files", web_search: "search_web",
  subagent: "subagent", reasoning: "thinking", compaction: "compacting", assistant_message: "writing", dynamic_tool: "tool",
};

function activityFor(row) {
  return {
    code: ACTIVITY[row.type] ?? "tool",
    detail: row.type === "file_change" ? pathName(row.path) :
      row.type === "dynamic_tool" ? cleanToolName(row.tool) : null,
  };
}

function errorReason(runStatus, failure, lastText) {
  if (runStatus !== "failed") return "interrupted";
  if (failure === "usage_limit" || /hit your [^\n]{0,80}limit/i.test(lastText)) return "quota";
  if (failure === "transport_error" || /API Error|executor error|request failed/i.test(lastText.slice(-400))) return "connection";
  return null;
}

function cleanRequest(text) {
  return requestText(text).replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*#>\x60]+/g, "").replace(/\s+/g, " ").trim();
}

function separateTurn(text) {
  return text.length >= 12 && !(text.length < 40 && /^(sigue|ey\b|dime c[oó]mo va)/i.test(text));
}

const dbPath = (env) => join(env.home, ".t3", "userdata", "statev2.sqlite");
const binPath = (env) => join(env.home, ".t3", "bin");

function environmentId(file) {
  try { return readFileSync(join(dirname(file), "environment-id"), "utf8").trim(); }
  catch { return ""; }
}

function executable(env) {
  const local = join(binPath(env), env.platform === "win32" ? "t3.cmd" : "t3");
  if (existsSync(local)) return local;
  if (env.platform === "win32") return null;
  return (process.env.PATH ?? "").split(delimiter).filter(Boolean)
    .map((directory) => join(directory, "t3")).find((file) => existsSync(file)) ?? null;
}

function releaseSnapshot(env) {
  const cached = snapshots.get(env);
  if (!cached) return;
  snapshots.delete(env);
  clearTimeout(cached.timer);
  cached.db.close();
}

function statements(db) {
  return {
    threads: db.prepare("SELECT thread_id, project_id, title, created_at, updated_at, archived_at, payload_json FROM " +
      P + "threads WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    projects: db.prepare("SELECT project_id, title, workspace_root FROM projection_projects"),
    runs: db.prepare("SELECT run_id, status, requested_at, completed_at, json_extract(payload_json, '$.userMessageId') message_id " +
      "FROM " + P + "runs WHERE thread_id = ? ORDER BY ordinal"),
    messages: db.prepare("SELECT message_id, run_id, role, created_at, json_extract(payload_json, '$.createdBy') author, " +
      "substr(json_extract(payload_json, '$.text'), 1, 20001) text FROM " + P + "messages WHERE thread_id = ? ORDER BY created_at"),
    activeSubs: db.prepare("SELECT count(*) n, min(started_at) since FROM " + P +
      "subagents WHERE thread_id = ? AND status IN ('running','starting','waiting')"),
    pending: db.prepare("SELECT kind, created_at FROM " + P +
      "runtime_requests WHERE thread_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1"),
    plan: db.prepare("SELECT run_id, json_extract(payload_json, '$.steps') steps FROM " + P + "plans WHERE thread_id = ? ORDER BY rowid DESC"),
    items: db.prepare("SELECT type, run_id, updated_at, " +
      "CASE WHEN type = 'file_change' THEN json_extract(payload_json, '$.fileName') END path, " +
      "CASE WHEN type = 'file_change' THEN json_extract(payload_json, '$.diffStr') END diff, " +
      "CASE WHEN type = 'dynamic_tool' THEN json_extract(payload_json, '$.toolName') END tool, " +
      "CASE WHEN type = 'error' THEN json_extract(payload_json, '$.failure.class') END failure FROM " + P +
      "turn_items WHERE thread_id = ? AND type NOT IN ('user_message','checkpoint','notification','system_notice') ORDER BY updated_at"),
  };
}

function readThread(row, p, project, group, queries, environment, canReply) {
  const tid = row.thread_id;
  const runs = queries.runs.all(tid);
  const waiting = queries.pending.get(tid);
  const activeSubs = queries.activeSubs.get(tid);
  const messages = new Map(), answers = new Map();
  let lastText = "", lastMessageAt = null;
  for (const message of queries.messages.iterate(tid)) {
    if (message.role === "user") messages.set(message.message_id, message);
    if (message.role === "assistant" && message.text) {
      lastText = message.text;
      lastMessageAt = iso(message.created_at);
      answers.set(message.run_id, message);
    }
  }
  const createdAt = iso(row.created_at);
  const lastActivityAt = iso(row.updated_at) ?? lastMessageAt ?? createdAt;
  const turns = [], runTurns = new Map();
  let latest;
  for (const entry of runs) {
    if (entry.status === "queued") continue;
    latest = entry;
    const message = messages.get(entry.message_id);
    const asked = cleanRequest(message?.text);
    if (!turns.length || (message?.author === "user" && separateTurn(asked))) {
      turns.push({ asked: cut(asked || row.title, 1500), startedAt: iso(entry.requested_at) ?? createdAt, answer: "" });
    }
    const turn = turns.at(-1), answer = answers.get(entry.run_id);
    turn.endedAt = iso(entry.completed_at);
    turn.state = ACTIVE.has(entry.status) ? "working" : entry.status === "completed" ? "done" : "cut";
    if (answer) turn.answer = cut(answer.text, 1500);
    runTurns.set(entry.run_id, turn);
  }

  const cwd = p.worktreePath || project?.workspace_root || null;
  const closed = Boolean(row.archived_at || p.archivedAt || p.settledOverride === "settled" ||
    (p.settledAt && p.settledOverride !== "active"));
  const working = ACTIVE.has(latest?.status) || activeSubs.n > 0;
  const queued = runs.some((entry) => entry.status === "queued");
  const recentTurns = turns.slice(-12), recent = new Set(recentTurns);
  const currentRuns = new Set([...runTurns].filter(([, turn]) => turn === turns.at(-1)).slice(-300).map(([id]) => id));
  const counts = { commands: 0, files: 0, searches: 0, subagents: 0 };
  const files = new Set(), edits = [];
  let latestItem, failure, compactions = 0;
  for (const item of queries.items.iterate(tid)) {
    if (item.type === "compaction") compactions++;
    if (item.type === "error" && item.run_id === latest?.run_id) failure = item.failure;
    if (currentRuns.has(item.run_id)) {
      latestItem = item;
      if (item.type === "command_execution") counts.commands++;
      if (item.type === "web_search") counts.searches++;
      if (item.type === "subagent") counts.subagents++;
      if (item.type === "file_change" && item.path) files.add(item.path);
    }
    if (item.type === "file_change" && recent.has(runTurns.get(item.run_id))) {
      const path = editPath(item.path, cwd), at = iso(item.updated_at);
      if (path && at) edits.push({ path, at, ...lineChanges(item.diff) });
    }
  }
  counts.files = files.size;
  counts.subagents = Math.max(counts.subagents, activeSubs.n);
  const plan = queries.plan.all(tid).find((row) => currentRuns.has(row.run_id));
  const statuses = { pending: "pending", running: "in_progress", in_progress: "in_progress", completed: "completed" };
  const tasks = (plan ? JSON.parse(plan.steps ?? "[]") : [])
    .filter((step) => Object.hasOwn(statuses, step.status) && typeof step.text === "string")
    .map((step) => ({ text: cut(cleanRequest(step.text), 140), status: statuses[step.status] }));
  const state = waiting ? (waiting.kind.includes("input") ? "waiting_input" : "waiting_permission") :
    working ? "working" : CUT.has(latest?.status) ? "error" : latest?.status === "completed" ? "done" : "unknown";
  const since = waiting ? iso(waiting.created_at) : ACTIVE.has(latest?.status) ? iso(latest.requested_at) :
    working ? iso(latest?.completed_at) ?? iso(activeSubs.since) : iso(latest?.completed_at) ?? iso(latest?.requested_at);
  return session("t3", tid, {
    title: row.title || "Untitled", project: group, cwd, branch: p.branch || null,
    createdAt, lastActivityAt, since: since ?? lastActivityAt, state, lastText: cut(lastText, 20000),
    stateReason: state === "error" ? errorReason(latest.status, failure, lastText) : null,
    model: modelName(p.modelSelection?.model),
    parentId: p.lineage?.relationshipToParent === "subagent" && p.lineage.parentThreadId ? "t3:" + p.lineage.parentThreadId : null,
    openUrl: environment ? "t3code://threads/" + encodeURIComponent(environment) + "/" + encodeURIComponent(tid) : null,
    closed, queued, reply: canReply && !closed && UUID.test(tid) ? (working || waiting ? "queued" : "now") : "none",
    turns: recentTurns, activity: state === "working" ? (latestItem ? activityFor(latestItem) : { code: "starting", detail: null }) : null,
    counts, tasks, edits, compactions,
  });
}

export default {
  id: "t3",
  name: "T3 Code",
  async detect(env) { return detectPath(dbPath(env)); },
  async list(env) {
    const file = dbPath(env);
    if (!existsSync(file)) { releaseSnapshot(env); return []; }
    try {
      const { ino, dev, birthtimeMs } = statSync(file);
      const identity = [file, ino, dev, birthtimeMs].join(":");
      let cached = snapshots.get(env);
      if (cached?.identity !== identity) {
        releaseSnapshot(env);
        cached = { identity, db: openDatabase(file) };
        snapshots.set(env, cached);
      }
      clearTimeout(cached.timer);
      cached.timer = setTimeout(() => releaseSnapshot(env), 5_000).unref();
      const { db } = cached;
      const version = db.prepare("PRAGMA data_version").get().data_version;
      const environment = environmentId(file), canReply = Boolean(executable(env));
      if (cached.version === version && cached.environment === environment && cached.canReply === canReply) return cached.sessions;
      db.exec("BEGIN");
      const q = statements(db);
      const projects = new Map(q.projects.all().map((row) => [row.project_id, row]));
      const groups = new Map(), sessions = [];
      for (const row of q.threads.iterate()) {
        const p = JSON.parse(row.payload_json);
        if (["side_chat", "side"].includes(p.lineage?.relationshipToParent)) continue;
        const project = projects.get(row.project_id ?? p.projectId);
        const group = p.group?.name || project?.title || pathName(p.worktreePath || project?.workspace_root) || "No project";
        const key = group.toLowerCase();
        if (!groups.has(key)) groups.set(key, group);
        sessions.push(readThread(row, p, project, groups.get(key), q, environment, canReply));
      }
      db.exec("COMMIT");
      Object.assign(cached, { version, environment, canReply, sessions });
      return sessions;
    } catch (error) {
      releaseSnapshot(env);
      const changed = error instanceof SyntaxError || /no such (?:table|column)|malformed JSON/i.test(error.message);
      throw adapterError(changed ? "format_changed" : "unreadable", error);
    }
  },
  async send(env, nativeId, text) {
    if (typeof nativeId !== "string" || nativeId.length !== 36 || !UUID.test(nativeId) || typeof text !== "string" || !text.trim())
      return { result: "failed", detail: "invalid_reply" };
    const options = { input: text, timeoutMs: 60_000 };
    let cmd = executable(env) ?? "t3";
    let args = ["thread", "send", nativeId, "-"];
    if (env.platform === "win32") {
      cmd = "cmd.exe";
      args = ["/d", "/s", "/c", '"".\\t3.cmd" thread send ' + nativeId + ' -"'];
      options.cwd = binPath(env);
      options.windowsVerbatimArguments = true;
    }
    try {
      const result = await (env.run ?? run)(cmd, args, options);
      if (result.timedOut) return { result: "failed", detail: "check_thread_before_retry" };
      if (result.code !== 0) return { result: "failed", detail: "send_failed" };
      return { result: /^\s*Queued\b/.test(result.stdout ?? "") ? "queued" : "delivered", detail: null };
    } catch (error) {
      if (error.code === "ETIMEDOUT") return { result: "failed", detail: "check_thread_before_retry" };
      return { result: "failed", detail: "send_failed" };
    }
  },
};
