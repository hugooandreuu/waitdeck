import { existsSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { delimiter, dirname, join, posix, win32 } from "node:path";
import { clean } from "../core/urgency.js";
import { reviewModel } from "../core/observed.js";
import { change, report } from "../core/trace.js";
import { chatFields, chatMessage, chatStamp, readChatPage } from "./t3-chat.js";
import { adapterError, atRest, cleanToolName, cut, MAX_ANSWER, detectPath, editPath, iso, lineChanges, modelName, openDatabase, pathName,
  requestText, run, session, UUID } from "./util.js";

const P = "orchestration_v2_projection_";
const ACTIVE = new Set(["preparing", "starting", "running", "waiting"]);
const CUT = new Set(["failed", "interrupted", "cancelled"]);
const snapshots = new WeakMap();
// Only receipt candidates need a new look at their initial instruction
// after SQLite changes. The thread title can be edited in T3 at any time.
const followed = new WeakSet();
export function followWorker(s) { followed.add(s); }
const QUIET = 6 * 3_600_000; // T3 Code writes to a running thread all the time: one this silent was left behind by a crash
// Windows passes this single argument through cmd.exe. Keep the two literal
// formats for top-level threads, even when the database contains other IDs.
const replyId = id => typeof id === "string" && ((id.length === 36 && UUID.test(id)) ||
  (id.length === 75 && /^mcp:launch:[a-f0-9]{64}$/.test(id)));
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
  return clean(requestText(text));
}

function separateTurn(text) {
  return text.length >= 12 && !(text.length < 40 && /^(sigue|ey\b|dime c[oó]mo va)/i.test(text));
}

const dbPath = (env) => join(env.home, ".t3", "userdata", "statev2.sqlite");
const binPath = (env) => join(env.home, ".t3", "bin");

// Only opaque identifiers may enter cmd.exe. No paths, prompts, option
// prefixes, environment expansions, quoting or shell operators from a thread.
const slug = v => typeof v === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(v);
const identifiers = (project, provider, model) => slug(project) && slug(provider) && slug(model);
function launchProfile(row, p, project, gone) {
  const provider = p.providerInstanceId ?? p.modelSelection?.instanceId;
  const model = p.modelSelection?.model, root = project?.workspace_root;
  if (gone || p.lineage?.parentThreadId || p.lineage?.relationshipToParent ||
      (p.projectId != null && p.projectId !== row.project_id) ||
      (p.modelSelection?.instanceId != null && p.modelSelection.instanceId !== provider) ||
      !identifiers(row.project_id,provider,model) || typeof root !== "string" ||
      !(posix.isAbsolute(root) || win32.isAbsolute(root)) || /[\u0000-\u001f\u007f]/.test(root)) return null;
  return { provider, model, root };
}

export const promptHash = text => createHash("sha256").update(text.trim().replaceAll("\r\n","\n")).digest("base64url");

function environmentId(file) {
  try { return readFileSync(join(dirname(file), "environment-id"), "utf8").trim(); }
  catch { return ""; }
}

/** True only when T3 Code left its process id behind and that process is gone: nothing can be running then. */
function serverGone(file) {
  try {
    const { pid } = JSON.parse(readFileSync(join(dirname(file), "server-runtime.json"), "utf8"));
    if (!Number.isInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0); // signal 0 only asks whether it exists
    return false;
  } catch (error) { return error.code === "ESRCH"; }
}

function executable(env) {
  const local = join(binPath(env), env.platform === "win32" ? "t3.cmd" : "t3");
  if (existsSync(local)) return local;
  if (env.platform === "win32") return null;
  return (process.env.PATH ?? "").split(delimiter).filter(Boolean)
    .map((directory) => join(directory, "t3")).find((file) => existsSync(file)) ?? null;
}

// Pin both ways of delegating to the profile we read. On Windows only the
// validated thread/project IDs, generated title and fixed flags enter cmd.exe.
// The base is relative to .t3/bin, so arbitrary home paths stay off the shell.
function threadCommand(env, executable, verb, args, input) {
  const win = env.platform === "win32", base = win ? ".." : join(env.home, ".t3");
  const argv = ["thread", verb, "--base-dir", base, ...args, "-"];
  const options = { input, timeoutMs:60_000, maxBytes:64*1024 };
  const exec = env.run ?? run;
  if (!win) return exec(executable, argv, options);
  const cmd = process.platform === "win32" ? join(process.env.SystemRoot, "System32", "cmd.exe") : "cmd.exe";
  return exec(cmd, ["/d","/s","/c",'"".\\t3.cmd" ' + argv.join(" ") + '"'],
    {...options,cwd:binPath(env),windowsVerbatimArguments:true});
}

const identityOf = (file, {ino,dev,birthtimeMs}, resting) => [file,ino,dev,birthtimeMs,resting].join(":");

function releaseSnapshot(env) {
  const cached = snapshots.get(env);
  if (!cached) return;
  snapshots.delete(env);
  clearTimeout(cached.timer);
  cached.db?.close();
}

function statements(db) {
  return {
    threads: db.prepare("SELECT thread_id, project_id, title, created_at, updated_at, archived_at, payload_json FROM " +
      P + "threads WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    projects: db.prepare("SELECT project_id, title, workspace_root FROM projection_projects"),
    runs: db.prepare("SELECT run_id, status, requested_at, completed_at, json_extract(payload_json, '$.providerInstanceId') instance, json_extract(payload_json, '$.userMessageId') message_id, " +
      "json_extract(payload_json, '$.modelSelection.model') model, json_extract(payload_json, '$.modelSelection.instanceId') selected, " +
      "json_extract(payload_json, '$.startedAt') started_at, json_extract(payload_json, '$.queueHeld') queue_held FROM " + P + "runs WHERE thread_id = ? ORDER BY ordinal"),
    messages: db.prepare("SELECT m.rowid n, message_id, run_id, role, created_at, " +
      chatFields + "FROM " + P + "messages m WHERE thread_id = ? ORDER BY created_at,m.rowid"),
    whole: db.prepare("SELECT json_extract(payload_json, '$.text') text FROM " + P + "messages WHERE thread_id = ? AND message_id = ?"),
    reference: db.prepare("SELECT 1 FROM " + P + "messages WHERE thread_id = ? AND role = 'user' " +
      "AND instr(substr(json_extract(payload_json, '$.text'), 1, 20001), 'WD1-') LIMIT 1"),
    thread: db.prepare("SELECT thread_id, project_id, title, created_at, updated_at, archived_at, payload_json FROM " +
      P + "threads WHERE thread_id = ? AND deleted_at IS NULL"),
    activeSubs: db.prepare("SELECT count(*) n, min(started_at) since FROM " + P +
      "subagents WHERE thread_id = ? AND status IN ('running','starting','waiting')"),
    pending: db.prepare("SELECT kind, created_at FROM " + P +
      "runtime_requests WHERE thread_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1"),
    // Cards that ask for a password or a sign-in are kept apart from the other requests.
    cards: db.prepare("SELECT type, run_id, coalesce(json_extract(payload_json, '$.startedAt'), updated_at) created_at FROM " + P +
      "turn_items WHERE thread_id = ? AND type IN ('secret_request','link_request') AND status = 'waiting' ORDER BY updated_at DESC"),
    // The last thing that leaves a sign-in card behind: the user wrote, or a turn ended well. T3 Code's own "/compact" is neither.
    moved: db.prepare("SELECT max(at) at FROM (SELECT max(created_at) at FROM " + P + "messages WHERE thread_id = :thread AND role = 'user' " +
      "AND json_extract(payload_json, '$.createdBy') = 'user' AND json_extract(payload_json, '$.scheduledTaskId') IS NULL AND json_extract(payload_json, '$.idleCompaction') IS NULL " +
      "UNION ALL SELECT max(r.requested_at) FROM " + P + "runs r WHERE r.thread_id = :thread AND r.status = 'completed' AND NOT EXISTS (SELECT 1 FROM " +
      P + "messages m WHERE m.message_id = json_extract(r.payload_json, '$.userMessageId') AND lower(trim(json_extract(m.payload_json, '$.text'))) = '/compact'))"),
    plan: db.prepare("SELECT run_id, json_extract(payload_json, '$.steps') steps FROM " + P + "plans WHERE thread_id = ? ORDER BY rowid DESC"),
    // Include these in the cache key even when only a turn item changed.
    signals: db.prepare("SELECT type, run_id FROM " + P + "turn_items WHERE thread_id = ? AND " +
      "((type = 'run_interrupt_request' AND status = 'completed') OR (type = 'user_message' AND status = 'pending' " +
      "AND json_extract(payload_json, '$.inputIntent') IN ('steer','promoted_queued_to_steer')))"),
    patches: db.prepare("SELECT run_id, updated_at, status, json_extract(payload_json, '$.fileName') path, " +
      "json_extract(payload_json, '$.diffStr') diff FROM " + P + "turn_items WHERE thread_id = ? AND " +
      "type = 'file_change' AND run_id IN (SELECT value FROM json_each(?)) ORDER BY updated_at"),
    items: db.prepare("SELECT type, run_id, updated_at, status, " +
      "CASE WHEN type = 'file_change' THEN json_extract(payload_json, '$.fileName') END path, " +
      "CASE WHEN type = 'file_change' THEN json_extract(payload_json, '$.diffStr') END diff, " +
      "CASE WHEN type = 'dynamic_tool' THEN json_extract(payload_json, '$.toolName') END tool, " +
      "CASE WHEN type = 'error' THEN json_extract(payload_json, '$.failure.class') END failure, " +
      "CASE WHEN type = 'error' THEN json_extract(payload_json, '$.failure.resetAt') END reset FROM " + P +
      "turn_items WHERE thread_id = ? AND type NOT IN ('user_message','checkpoint','notification','system_notice') ORDER BY updated_at"),
  };
}

/** A message sent into a turn already at work leaves behind a turn of its own, cancelled before it started. It says nothing of how the thread went. */
const handedOver = (entry, i, runs) => entry.status === "cancelled" && !entry.started_at && Boolean(entry.completed_at) &&
  runs.slice(0, i).some((r) => r.status !== "queued" && (!r.completed_at || iso(r.completed_at) >= iso(entry.completed_at)));

// Keep the final delegation check in step with the displayed thread. A steer
// can be pending before a queued run even exists.
function currentSignals(latest, signals) {
  const has = type => !!latest && signals.some(item => item.run_id === latest.run_id && item.type === type);
  const stopped = has("run_interrupt_request");
  return { stopped, pendingSteer: !stopped && has("user_message") };
}

const patchBody = item => item.status && item.status !== "completed" ? null : item.diff;

// SQLite changed but the thread time may not have moved. Recheck just the
// visible edits, including late arrivals. A helper can gain its first review
// reference, retract it or correct the verdict without touching the thread.
function unchangedEvidence(old, q, tid) {
  if (old.review || (old.value.parentId && q.reference.get(tid))) return false;
  // A separately launched worker stays a top-level thread. Its first
  // instruction can arrive after the thread and even after its first run.
  if (followed.has(old.value)) return false;
  const { cwd, editLog } = old.value;
  let i = 0;
  for (const item of q.patches.iterate(tid, old.visible)) {
    const before = editLog[i++];
    if (!before) return false;
    const after = change(item.run_id, null, editPath(item.path, cwd), patchBody(item), iso(item.updated_at));
    if (before.turn !== after.turn || before.at !== after.at || before.patch !== after.patch) return false;
  }
  return i === editLog.length;
}

function readThread(row, p, project, group, { runs, signals, waiting, activeSubs, silent, gone }, queries, environment, canReply, memo = {}) {
  const tid = row.thread_id;
  const messages = new Map(), answers = new Map(), requestsByRun = new Map();
  const parentId = p.lineage?.relationshipToParent === "subagent" && p.lineage.parentThreadId ? "t3:" + p.lineage.parentThreadId : null;
  const undone = new Set(runs.filter((entry) => entry.status === "rolled_back").map((entry) => entry.run_id));
  const queuedRuns = new Set(runs.filter(entry => entry.status === "queued").map(entry => entry.run_id));
  const said = [];
  let lastMessageAt = null, tail = null;
  for (const message of queries.messages.iterate(tid)) {
    if (undone.has(message.run_id)) continue;
    if (message.role === "user") {
      message.prompt = chatMessage(message,tid,parentId)?.text;
      if (message.prompt) tail = message;
      messages.set(message.message_id, message);
      if (message.run_id) requestsByRun.set(message.run_id, requestsByRun.has(message.run_id) ? null : message.message_id);
    }
    if (message.role === "assistant" && message.text) {
      if (queuedRuns.has(message.run_id) || !chatMessage(message,tid,parentId)) {
        // Keep the boundary. Falling back to the previous assistant message
        // would put a quick reply under a different question.
        message.text = "";
        message.hidden = true;
      } else tail = message;
      said.push(message);
      lastMessageAt = iso(message.created_at);
      answers.set(message.run_id, message);
    }
  }
  const firstText = messages.values().next().value?.text;
  const createdAt = iso(row.created_at);
  const lastActivityAt = iso(row.updated_at) ?? lastMessageAt ?? createdAt;
  const turns = [], runTurns = new Map(), order = new Map();
  let latest, request;
  for (const [i, entry] of runs.entries()) {
    if (entry.status === "queued" || undone.has(entry.run_id) || handedOver(entry, i, runs)) continue;
    latest = entry;
    const message = messages.get(entry.message_id);
    const asked = clean(message?.prompt ?? "");
    if (!turns.length || (message?.author === "user" && separateTurn(asked))) {
      turns.push({ asked: cut(asked || row.title, 1500), startedAt: iso(entry.requested_at) ?? createdAt, answer: "" });
    }
    const turn = turns.at(-1), answer = answers.get(entry.run_id);
    turn.endedAt = iso(entry.completed_at);
    turn.state = ACTIVE.has(entry.status) ? "working" : entry.status === "completed" ? "done" : "cut";
    if (answer) turn.answer = cut(answer.text, 1500);
    runTurns.set(entry.run_id, turn);
    order.set(entry.run_id, order.size);
    if (message?.author === "user") request = entry;
  }

  // If the last request ended without a word, the answer to the one before is not its answer, however short the request was.
  const from = request && order.get(request.run_id), start = request && iso(request.requested_at);
  // The order of the runs decides: one can be asked for while the one before is still talking. The clock is only for what belongs to no run.
  const last = said.findLast((m) => !request || (order.has(m.run_id) ? order.get(m.run_id) >= from : iso(m.created_at) >= start));
  // A late steer may still belong to the old run before T3 gives it its own turn.
  // Keep the transcript, but don't ask the user to answer the older message again.
  const overtaken = last && [...messages.values()].some((m) =>
    m.run_id === last.run_id && m.author === "user" && iso(m.created_at) > iso(last.created_at));
  const lastText = overtaken ? "" : last?.text ?? "";

  const cwd = p.worktreePath || project?.workspace_root || null;
  const closed = isClosed(row.archived_at, p);
  if (gone) waiting = undefined; // nobody is there to take the answer
  const working = !silent && (ACTIVE.has(latest?.status) || activeSubs.n > 0);
  const queue = runs.filter((entry) => entry.status === "queued");
  const queued = queue.length > 0, queueHeld = queue.some((r) => r.queue_held === 1);
  const { stopped, pendingSteer } = currentSignals(latest, signals);
  const paused = stopped || pendingSteer || queueHeld || (queued && !working && !waiting);
  const recentTurns = turns.slice(-12), recent = new Set(recentTurns);
  const currentRuns = new Set([...runTurns].filter(([, turn]) => turn === turns.at(-1)).slice(-300).map(([id]) => id));
  const counts = { commands: 0, files: 0, searches: 0, subagents: 0 };
  const files = new Set(), edits = [], writers = new Set();
  const editLog = [], reports = [], models = new Map();
  memo.visible = JSON.stringify([...runTurns].filter(([, turn]) => recent.has(turn)).map(([id]) => id));
  const numberOf = id => recentTurns.indexOf(runTurns.get(id)) + 1;
  for (const r of runs) {
    if (!recent.has(runTurns.get(r.run_id))) continue;
    const model = r.selected != null && r.selected !== r.instance ? null : r.model;
    models.set(r.run_id, model);
    if (r.status !== "completed") continue;
    const request = messages.get(r.message_id);
    if (!request?.text?.includes("WD1-")) continue;
    memo.review = true;
    if (request.run_id && request.run_id !== r.run_id) continue;
    // A second instruction (even a late correction) makes the reference
    // ambiguous. Keep the transcript, but never award a verdict for it.
    if (requestsByRun.has(r.run_id) && requestsByRun.get(r.run_id) !== r.message_id) continue;
    const answer = answers.get(r.run_id);
    const asked = iso(request.created_at), saidAt = iso(answer?.created_at);
    const start = iso(r.requested_at), end = iso(r.completed_at);
    if (!asked || !saidAt || saidAt <= asked || saidAt < start || saidAt > end) continue;
    const result = report(r.run_id, model, request.text, answer.text, start, end, numberOf(r.run_id));
    if (result) reports.push(result);
  }
  let latestItem, failure, compactions = 0;
  // For each account, its last good turn and the last time it ran out of quota here. A thread can change accounts.
  const accounts = {}, account = new Map(runs.map((entry) => [entry.run_id, entry.instance ?? p.providerInstanceId]));
  const note = (id, fields) => { if (id) accounts[id] = { ...accounts[id], ...fields }; };
  for (const entry of runs) if (entry.status === "completed") note(account.get(entry.run_id), { goodAt: iso(entry.completed_at) });
  for (const item of queries.items.iterate(tid)) {
    if (item.type === "compaction") compactions++;
    if (item.type === "error" && item.run_id === latest?.run_id) failure = item.failure;
    if (item.failure === "usage_limit") note(account.get(item.run_id), { cutAt: iso(item.updated_at), resetAt: iso(item.reset) });
    if (currentRuns.has(item.run_id)) {
      latestItem = item;
      if (item.type === "command_execution") counts.commands++;
      if (item.type === "web_search") counts.searches++;
      if (item.type === "subagent") counts.subagents++;
      if (item.type === "file_change" && item.path) files.add(item.path);
    }
    if (item.type === "file_change" && recent.has(runTurns.get(item.run_id))) {
      writers.add(item.run_id); // missing file metadata is not evidence that the author did not edit
      const path = editPath(item.path, cwd), at = iso(item.updated_at);
      editLog.push(change(item.run_id, models.get(item.run_id), path, patchBody(item), at, numberOf(item.run_id)));
      if (path && at) edits.push({ path, at, ...lineChanges(item.diff) });
    }
  }
  // The composer may already point at the next model. Attribute the visible
  // edits to their runs. A missing or contradictory identity counts as unknown.
  const contributors = writers.size ? runs.filter(r => writers.has(r.run_id)) : latest ? [latest] : [];
  const reviewModelId = reviewModel(contributors.map(r =>
    r.selected != null && r.selected !== r.instance ? null : r.model));
  counts.files = files.size;
  counts.subagents = Math.max(counts.subagents, activeSubs.n);
  const plan = queries.plan.all(tid).find((row) => currentRuns.has(row.run_id));
  const statuses = { pending: "pending", running: "in_progress", in_progress: "in_progress", completed: "completed" };
  const steps = plan ? JSON.parse(plan.steps ?? "[]") : [];
  const tasks = (Array.isArray(steps) ? steps : [])
    .filter((step) => Object.hasOwn(statuses, step?.status) && typeof step.text === "string")
    .map((step) => ({ text: cut(cleanRequest(step.text), 140), status: statuses[step.status] }));
  const state = waiting ? (waiting.kind.includes("input") ? "waiting_input" : "waiting_permission") :
    working ? "working" : CUT.has(latest?.status) ? "error" : latest?.status === "completed" ? "done" : "unknown";
  // What a reply is checked against besides what is shown. While it works it goes on writing, and that is not a change.
  const long = lastText.length > 20_000 ? queries.whole.get(tid, last.message_id)?.text : null;
  const moment = [[...messages.keys()].at(-1), latest?.run_id, queue.map((r) => r.queue_held === 1 ? [r.run_id, true] : r.run_id),
    ...(stopped ? ["stop"] : pendingSteer ? ["pendingSteer"] : []),
    waiting?.kind, waiting?.created_at, ...(state === "working" ? [] : [last?.message_id, long && createHash("sha256").update(long).digest("base64url")])];
  const since = waiting ? iso(waiting.created_at) : ACTIVE.has(latest?.status) ? iso(latest.requested_at) :
    working ? iso(latest?.completed_at) ?? iso(activeSubs.since) : iso(latest?.completed_at) ?? iso(latest?.requested_at);
  const recovery = p.limitRecovery;
  const stateReason = state === "error" ? errorReason(latest.status, failure, answers.get(latest.run_id)?.text ?? "") : null;
  if (stateReason === "quota" && failure !== "usage_limit") note(account.get(latest.run_id), { cutAt: iso(latest.completed_at), resetAt: null }); // only its words told it
  const stamp = chatStamp(row,p,environment,project?.workspace_root);
  return session("t3", tid, {
    title: row.title || "Untitled", project: group, cwd, branch: p.branch || null,
    createdAt, lastActivityAt, since: since ?? lastActivityAt, state, lastText: cut(long ?? lastText, MAX_ANSWER), moment,
    stateReason,
    model: modelName(p.modelSelection?.model),
    modelId: p.modelSelection?.model, reviewModelId, hasEdits: writers.size > 0,
    effort: p.modelSelection?.options?.reasoningEffort ?? p.modelSelection?.options?.effort ?? p.modelSelection?.options?.thought_level,
    parentId,
    openUrl: environment ? "t3code://threads/" + encodeURIComponent(environment) + "/" + encodeURIComponent(tid) : null,
    closed, queued, queueHeld, stopped, pendingSteer,
    reply: canReply && stamp && !last?.hidden && !closed && !paused && p.lineage?.relationshipToParent !== "subagent" && replyId(tid)
      ? (working || waiting ? "queued" : "now") : "none",
    turns: recentTurns, activity: state === "working" ? (latestItem ? activityFor(latestItem) : { code: "starting", detail: null }) : null,
    counts, tasks, edits, editLog, reports, compactions,
    // The inbox derives navigation and an active count, never the whole place.
    place: {
      chatStamp: stamp, chatProject: row.project_id ?? p.projectId ?? null,
      chatTail: tail ? {message_id:tail.message_id,n:tail.n} : null,
      chatLast: last && !overtaken && !last.hidden ? {message_id:last.message_id,n:last.n} : null,
      activeHelpers: !silent && !closed ? activeSubs.n : 0,
      environmentId: environment || null, projectId: row.project_id ?? null, projectName: project?.title ?? null,
      groupId: p.group?.id ?? null, groupName: p.group?.name ?? null, accounts,
      launchProfile: launchProfile(row, p, project, gone),
      firstPrompt: typeof firstText === "string" ? promptHash(firstText) : null,
      nextAccount: p.providerInstanceId ?? null, lastRun: latest?.run_id ?? null,
      // T3 may keep the recovery entry after it has started a newer run.
      autoResume: !paused && !queued && recovery?.autoResume === true && latest?.status === "failed" && recovery.runId === latest.run_id,
      visitedAt: iso(p.lastVisitedAt), snoozedUntil: iso(p.snoozedUntil), pinned: Boolean(p.pinnedAt), endedAt: iso(latest?.completed_at),
    },
  });
}

const isSide = (p) => ["side_chat", "side"].includes(p.lineage?.relationshipToParent);
const isClosed = (archived, p) => Boolean(archived || p.archivedAt || p.settledOverride === "settled" ||
  (p.settledAt && p.settledOverride !== "active"));
const projectOf = (row, p, projects) => {
  const project = projects.get(row.project_id ?? p.projectId);
  return { project, name: p.group?.name || project?.title || pathName(p.worktreePath || project?.workspace_root) || "No project" };
};
/** A password is asked for while its turn waits. A sign-in is asked for without waiting, until something moves past it. */
function cardOf(cards, runs, q, tid) {
  const card = cards.find((c) => c.type === "secret_request" ? runs.some((r) => r.run_id === c.run_id && ACTIVE.has(r.status))
    : !(iso(q.moved.get({ ":thread": tid }).at) > iso(c.created_at)));
  return card && { kind: "user_input", created_at: card.created_at };
}

// A child may have asked after the page last refreshed, without a change to
// the parent turn. Read only lineage and status metadata in the same snapshot
// as the final check. No child messages, titles or request contents.
function helperWaiting(db, q, root, requireIdle, linked) {
  const children = new Map();
  const links = db.prepare("SELECT thread_id, archived_at, " +
    "json_extract(payload_json, '$.lineage.parentThreadId') parent, json_extract(payload_json, '$.archivedAt') archivedAt, " +
    "json_extract(payload_json, '$.settledAt') settledAt, json_extract(payload_json, '$.settledOverride') settledOverride " +
    "FROM " + P + "threads WHERE deleted_at IS NULL AND CASE WHEN json_valid(payload_json) " +
    "THEN json_extract(payload_json, '$.lineage.relationshipToParent') END = 'subagent'");
  for (const row of links.iterate()) {
    if (!children.has(row.parent)) children.set(row.parent, []);
    children.get(row.parent).push(row);
  }
  // Only previously matched workers from local receipts may extend the
  // roots. Recheck their own status and all native descendants in this read.
  if (requireIdle && linked?.length) {
    const direct = children.get(root) ?? [];
    for (const worker of linked) {
      const row = q.thread.get(worker.nativeId);
      if (!row || row.project_id !== worker.place.projectId) return true;
      const p = JSON.parse(row.payload_json);
      if (p.lineage?.parentThreadId || isSide(p)) return true;
      direct.push({thread_id:row.thread_id,archived_at:row.archived_at,archivedAt:p.archivedAt,
        settledAt:p.settledAt,settledOverride:p.settledOverride});
    }
    children.set(root,direct);
  }
  const family = new Set([root]);
  for (const parent of family) for (const row of children.get(parent) ?? []) {
    const id = row.thread_id;
    if (family.has(id)) continue;
    family.add(id);
    if (isClosed(row.archived_at, row)) continue;
    if (q.pending.get(id)) return true;
    // A user asking for another helper expects the family to be idle. An
    // ordinary reply still follows T3's usual queue rules.
    const cards = q.cards.all(id);
    if (!requireIdle && !cards.length) continue;
    const runs = q.runs.all(id);
    if (cards.length && cardOf(cards, runs, q, id)) return true;
    if (requireIdle) {
      if (runs.some(r => r.status === "queued") || q.activeSubs.get(id).n) return true;
      const last = runs.findLast((r, i) => r.status !== "rolled_back" && !handedOver(r, i, runs));
      if (ACTIVE.has(last?.status) || currentSignals(last, q.signals.all(id)).pendingSteer) return true;
    }
  }
  return false;
}
const statusOf = (row, q, now, gone, runs = q.runs.all(row.thread_id)) => ({ runs,
  signals: q.signals.all(row.thread_id), waiting: q.pending.get(row.thread_id) ?? cardOf(q.cards.all(row.thread_id), runs, q, row.thread_id), activeSubs: q.activeSubs.get(row.thread_id), silent: gone || now - Date.parse(row.updated_at) > QUIET, gone });
function asAdapterError(error) {
  if (error.code === "not_running") return error;
  const changed = error instanceof SyntaxError || error instanceof TypeError || /no such (?:table|column)|malformed JSON/i.test(error.message);
  return adapterError(changed ? "format_changed" : "unreadable", error);
}

export default {
  id: "t3",
  name: "T3 Code",
  async detect(env) { return detectPath(dbPath(env)); },
  chat(env, chain, key, before) {
    const file = dbPath(env);
    if (!existsSync(file)) return null;
    const db = openDatabase(file);
    try {
      db.exec("BEGIN");
      return readChatPage(db, environmentId(file), chain, key, before);
    } finally { db.close(); }
  },
  close: releaseSnapshot,
  // Share the inbox's read-only WAL connection. No new file watcher, client or
  // open transaction between ticks. An idle database stays immutable.
  followChat(env, chain, key) {
    const file = dbPath(env), source = snapshots.get(env);
    if (!source?.db || !existsSync(file+"-wal")) return;
    const { db } = source;
    const version = db.prepare("PRAGMA data_version");
    let last = version.get().data_version;
    return () => {
      if (source !== snapshots.get(env)) return false; // a fresh inbox replaced our reader
      const n = version.get().data_version;
      if (n === last) return;
      if (source.identity !== identityOf(file,statSync(file),atRest(file))) return null;
      last = n;
      db.exec("BEGIN");
      try { return readChatPage(db,environmentId(file),chain,key); }
      finally { db.exec("ROLLBACK"); }
    };
  },
  async listFresh(env) {
    releaseSnapshot(env);
    return this.list(env);
  },
  async list(env, retried = false) {
    const file = dbPath(env);
    if (!existsSync(file)) { releaseSnapshot(env); return []; }
    try {
      const stat = statSync(file), { mtimeMs, size } = stat, resting = atRest(file);
      const identity = identityOf(file,stat,resting);
      let cached = snapshots.get(env);
      if (cached?.identity !== identity) {
        releaseSnapshot(env);
        cached = { identity, db: resting ? null : openDatabase(file), threads: new Map() };
        snapshots.set(env, cached);
      }
      clearTimeout(cached.timer);
      cached.timer = setTimeout(() => releaseSnapshot(env), 5_000).unref();
      const now = env.now(), gone = serverGone(file);
      const environment = environmentId(file), canReply = Boolean(executable(env));
      // The minutes are here because a silent thread stops counting as working without anything being written.
      const version = [resting ? mtimeMs + "/" + size : cached.db.prepare("PRAGMA data_version").get().data_version,
        environment, canReply, gone, Math.floor(now / 600_000)].join(":");
      if (cached.version === version) return cached.sessions;
      if (resting) cached.db = openDatabase(file); // closed again below: nobody else has it open
      const { db } = cached;
      db.exec("BEGIN");
      const q = statements(db);
      const projects = new Map(q.projects.all().map((row) => [row.project_id, row]));
      const groups = new Map(), sessions = [], threads = new Map();
      let broken;
      for (const row of q.threads.iterate()) {
        try {
          const p = JSON.parse(row.payload_json);
          if (isSide(p)) continue;
          const { project, name } = projectOf(row, p, projects);
          const key = name.toLowerCase();
          if (!groups.has(key)) groups.set(key, name);
          const group = groups.get(key), tid = row.thread_id;
          const status = statusOf(row, q, now, gone);
          const print = JSON.stringify([row, group, project?.workspace_root, status, environment, canReply]);
          const old = cached.threads.get(tid);
          const entry = old?.print === print && unchangedEvidence(old, q, tid) ? old : { print };
          entry.value ??= readThread(row, p, project, group, status, q, environment, canReply, entry);
          threads.set(tid, entry);
          sessions.push(entry.value);
        } catch (error) {
          if (error.code === "ERR_SQLITE_ERROR" && !/malformed JSON/i.test(error.message)) throw error;
          broken ??= error; // one thread that cannot be understood does not hide the others
        }
      }
      db.exec("COMMIT");
      if (resting) {
        db.close();
        cached.db = null;
        // T3 Code may have started while its file was being read as one that does not change.
        const after = statSync(file);
        if (!retried && (!atRest(file) || after.mtimeMs !== mtimeMs || after.size !== size)) {
          releaseSnapshot(env);
          return this.list(env, true);
        }
      }
      if (broken && !sessions.length) throw broken;
      Object.assign(cached, { version, sessions, threads });
      return sessions;
    } catch (error) {
      const wasResting = snapshots.get(env)?.identity.endsWith(":true");
      releaseSnapshot(env);
      if (wasResting && !retried && !atRest(file)) return this.list(env, true);
      throw asAdapterError(error);
    }
  },
  /** One thread as it is on the disk now, with nothing remembered from before. null if it is not there. */
  async read(env, nativeId, { requireIdle = false, linked } = {}) {
    const file = dbPath(env);
    if (!existsSync(file)) return null;
    let db;
    try {
      db = openDatabase(file);
      db.exec("BEGIN");
      const q = statements(db), row = q.thread.get(nativeId);
      if (!row) return null;
      const p = JSON.parse(row.payload_json);
      if (isSide(p)) return null;
      const { project, name } = projectOf(row, p, new Map(q.projects.all().map((r) => [r.project_id, r])));
      const current = readThread(row, p, project, name, statusOf(row, q, env.now(), serverGone(file)), q, environmentId(file), Boolean(executable(env)));
      if (current.reply !== "none" && helperWaiting(db, q, nativeId, requireIdle, linked)) current.reply = "none";
      return current;
    } catch (error) {
      throw asAdapterError(error);
    } finally {
      db?.close();
    }
  },
  // The host CLI prints a thread id, not a completion or an approval.
  // Pin the same data directory the reader inspected, even with T3CODE_HOME set.
  async startWorker(env, parent, tag, text) {
    const project = parent.place?.projectId, { provider, model } = parent.place?.launchProfile ?? {};
    const cmd = executable(env);
    if (!cmd || !replyId(parent.nativeId) || !identifiers(project,provider,model) ||
        typeof tag !== "string" || !/^Waitdeck-[a-f0-9]{16}$/.test(tag) ||
        typeof text !== "string" || !text.trim() || text.length > 20000 || !text.isWellFormed() || text.includes("\0")) return null;
    const result = await threadCommand(env,cmd,"start",["--title",tag,"--provider",provider,"--model",model,project],text);
    const id = result.code === 0 && !result.timedOut && result.stdout?.trim();
    return replyId(id) && id !== parent.nativeId ? id : null;
  },
  async send(env, nativeId, text) {
    if (!replyId(nativeId) || typeof text !== "string" || !text.trim())
      return { result: "failed", detail: "invalid_reply" };
    try {
      const result = await threadCommand(env,executable(env) ?? "t3","send",[nativeId],text);
      // 127 is what T3 Code's own launcher answers when the app is not there: then nothing was started.
      if (result.code === 127) return { result: "failed", detail: "send_failed" };
      const word = result.code === 0 && !result.timedOut && /^\s*(Sent|Queued)\b/.exec(result.stdout ?? "")?.[1];
      if (word) return { result: word === "Queued" ? "queued" : "delivered", detail: null };
      // It ran and did not say what we know: it may have been delivered before it failed.
      return { result: "failed", detail: "check_thread_before_retry" };
    } catch (error) {
      // Only when the program could not be started is it certain that nothing went out.
      return { result: "failed", detail: ["ENOENT", "EACCES"].includes(error.code) ? "send_failed" : "check_thread_before_retry" };
    }
  },
};
