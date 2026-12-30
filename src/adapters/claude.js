import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { reviewModel } from "../core/observed.js";
import { change } from "../core/trace.js";
import { enableResume, localCommand, resume } from "./resume.js";
import { cleanToolName, cut, MAX_ANSWER, detectPath, eachLog, editPath, entries, iso, jsonLines, logReader, messageText, modelName, parseJson,
  pathName, requestText, run, session, shownTurns, STALE, textOr, UUID, WEEK } from "./util.js";

const logs = new Map(), liveCache = new WeakMap();
const RELEVANT = /"type"\s*:\s*"(?:user|assistant|system|custom-title|ai-title|agent-name|relocated|last-prompt)"/;
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);

const FAILURES = { rate_limit: "quota", server_error: "connection" };

/** What a "user" row really is. Claude Code also writes its own notices, local commands and interruptions there. */
function userRow(row) {
  const content = row.message?.content;
  if (row.type !== "user" || row.isMeta || row.toolUseResult || row.isCompactSummary) return null;
  if (typeof content !== "string" && !(Array.isArray(content) && content.some((block) =>
    ["text", "image", "document"].includes(block?.type)))) return null;
  const text = messageText(content).trimStart();
  if (/^\[Request interrupted by user/.test(text)) return "interrupted";
  if (/^<(?:command-name|local-command-[a-z]+|bash-(?:input|stdout|stderr))>/.test(text)) return "local"; // /model, /clear, !ls: the agent does not answer
  const reminder = text && !requestText(text) && !(Array.isArray(content) && content.some((block) => ["image", "document"].includes(block?.type)));
  if (reminder) return "reminder"; // it says nothing about whether the agent goes on
  return /^<task-notification>/.test(text) ? "notice" : "asked";
}

function askedText(row) {
  const text = requestText(messageText(row.message?.content));
  const command = /^<command-message>[\s\S]*?<command-name>([^<]*)<\/command-name>(?:\s*<command-args>([\s\S]*?)<\/command-args>)?/.exec(text);
  return cut(command ? (command[1] + " " + (command[2] ?? "")).trim() : text, 1500);
}

function parseLog(head, tail, partial) {
  const data = { turns: [], firstRequest: "", compactions: 0, lastText: "", sideAgents: new Set() };
  let turn, answerId, known = false, talked = false;
  const open = (asked, at, partial = false) => {
    turn = { asked, partial, startedAt: at, state: "working", endedAt: null, answer: "", edits: [], applied: new Set(),
      commands: 0, searches: 0, subagents: 0 };
    data.turns.push(turn);
    if (data.turns.length > 12) data.turns.shift();
  };
  const resume = (at) => {
    data.completed = false;
    data.failure = null;
    data.stateAt = at;
    if (turn) { turn.state = "working"; turn.endedAt = null; }
  };
  for (const [part, historyOnly] of [[head, Boolean(head)], [tail, false]]) {
    for (const row of jsonLines(part, RELEVANT)) {
      known = true;
      if (row.entrypoint === "t3-code" || row.entrypointInherited === "t3-code") return null;
      // A CLI conversation can later contain a print-mode reply. Keep excluding SDK-only logs.
      if (/^sdk-/.test(row.entrypoint ?? "") && !(row.entrypoint === "sdk-cli" && data.interactive)) return null;
      if (row.isSidechain) {
        if (typeof row.agentId === "string") data.sideAgents.add(row.agentId);
        continue;
      }
      if (row.type === "custom-title" && row.customTitle) data.customTitle = row.customTitle;
      if (row.type === "ai-title" && row.aiTitle) data.aiTitle = row.aiTitle;
      if (row.type === "agent-name" && row.agentName) data.agentName = row.agentName;
      // Without a text, nobody has typed anything: the session still follows the request that opened it (a scheduled task).
      if (row.type === "last-prompt") data.lastPrompt = cut(requestText(row.lastPrompt), 1500) || data.lastPrompt || data.firstRequest;
      if (row.type === "relocated") data.cwd = textOr(row.relocatedCwd) ?? data.cwd;
      const kind = userRow(row), human = kind === "asked";
      if (human) {
        data.firstRequest ||= askedText(row);
        talked = true;
      }
      if (row.type === "user" || row.type === "assistant") {
        if (row.entrypoint === "cli") data.interactive = true;
        if (row.sessionId && data.sessionId && data.sessionId !== row.sessionId) data.mixed = true;
        data.sessionId = row.sessionId;
        data.turnId = row.type === "assistant" ? row.uuid : null;
        if (partial) talked = true; // the request may be in the part that is not read
        data.cwd = textOr(row.cwd) ?? data.cwd;
        data.branch = row.gitBranch || data.branch;
      }
      const at = iso(row.timestamp);
      if (at) {
        data.createdAt ??= at;
        data.lastAt = at;
      }
      if (row.type === "system" && row.subtype === "compact_boundary") data.compactions++;
      if (historyOnly) continue;

      if (human) {
        if (turn?.state === "working") {
          turn.state = "cut";
          turn.endedAt = at;
        }
        open(askedText(row), at);
        turn.id = row.uuid;
        data.lastText = ""; // what was said before does not answer this request
        resume(at);
        data.activity = { code: "starting", detail: null };
        answerId = null;
      }
      if (kind === "notice") resume(at); // a helper finished: the agent carries on with the same request
      // It began before the part that is read.
      if (partial && !turn && (row.type === "assistant" || kind === "interrupted" || (row.type === "user" && !kind && !row.isMeta))) open("", at, true);
      if (kind === "interrupted") {
        data.completed = false;
        data.failure = { reason: "interrupted" };
        data.stateAt = at;
        if (turn) { turn.state = "cut"; turn.endedAt = at; }
      }
      if (row.type === "system" && row.subtype === "compact_boundary") {
        data.activity = { code: "compacting", detail: null };
      }
      if (row.type === "user" && !kind) {
        const blocks = row.message?.content;
        if (turn && Array.isArray(blocks)) {
          const errors = new Set(blocks.filter((block) => block?.type === "tool_result" && block.is_error)
            .map((block) => block.tool_use_id));
          if (errors.size) turn.edits = turn.edits.filter((edit) => !errors.has(edit.id));
          for (const b of blocks) {
            if (b?.type === "tool_result" && !b.is_error && b.tool_use_id) turn.applied.add(b.tool_use_id);
          }
        }
      }
      if (row.type !== "assistant") continue;
      const message = row.message ?? {};
      const failed = row.isApiErrorMessage || row.error;
      if (!failed && (data.completed || data.failure)) resume(at);
      if (modelName(message.model)) data.modelId = message.model;
      data.model = modelName(message.model) ?? data.model;
      const answer = messageText(message.content);
      if (answer.trim()) {
        const append = message.id && message.id === answerId;
        data.lastText = cut(append ? data.lastText + "\n" + answer : answer, MAX_ANSWER);
        if (turn) turn.answer = cut(data.lastText, 1500);
        answerId = message.id;
        data.activity = { code: "writing", detail: null };
      }
      if (Array.isArray(message.content)) for (const block of message.content) {
        if (block?.type === "thinking") data.activity = { code: "thinking", detail: null };
        if (block?.type !== "tool_use") continue;
        const { name, input } = block;
        let activity = { code: "tool", detail: cleanToolName(name) };
        if (EDIT_TOOLS.has(name)) {
          const path = editPath(input?.file_path, data.cwd);
          if (turn) {
            const body = typeof input?.content === "string" || typeof input?.new_string === "string" ||
              (Array.isArray(input?.edits) && input.edits.length) ? JSON.stringify(input) : null;
            turn.edits.push({ id: block.id, modelId: message.model, path, at, added: null, removed: null,
              log: change(turn.id, message.model, path, body, at) });
          }
          activity = { code: "edit", detail: pathName(input?.file_path) };
        } else if (name === "Bash" || name === "PowerShell") {
          if (turn) turn.commands++;
          activity = { code: "command", detail: null };
        } else if (name === "WebSearch") {
          if (turn) turn.searches++;
          activity = { code: "search_web", detail: null };
        } else if (name === "Grep" || name === "Glob") {
          activity = { code: "search_files", detail: null };
        } else if (name === "Task" || name === "Agent") {
          if (turn) turn.subagents++;
          activity = { code: "subagent", detail: null };
        }
        data.activity = activity;
      }
      if (failed) {
        data.completed = false;
        data.failure = { reason: FAILURES[row.error] ?? null };
        data.stateAt = at;
        if (turn) { turn.state = "cut"; turn.endedAt = at; }
      } else if (["end_turn", "stop_sequence"].includes(message.stop_reason)) {
        data.completed = true;
        data.stateAt = at;
        if (turn) { turn.state = "done"; turn.endedAt = at; }
      }
    }
  }
  return known ? (talked ? data : null) : undefined;
}

async function liveAgents(env, now) {
  // Browsing transcripts is not permission to start a CLI, even to query status.
  if (env.passive) return new Map();
  // In reply mode localTools has already excluded binaries under the trusted
  // project roots. A second search through PATH could pick one of them again.
  const program = env.local && localCommand(env.local, "claude", ["agents", "--json"]);
  if (env.local && !program) return new Map();
  const old = liveCache.get(env);
  if (old && now >= old.at && now - old.at < 2_000) return old.promise;
  const promise = (async () => {
    const windows = env.platform === "win32", local = join(env.home, ".local", "bin", windows ? "claude.exe" : "claude");
    // Installed with npm, on Windows it is a claude.cmd, and only cmd.exe can start one.
    const [cmd, args, options] = program ? [...program, { cwd: env.home }] :
      existsSync(local) ? [local, ["agents", "--json"], {}] : windows ?
      ["cmd.exe", ["/d", "/s", "/c", "claude agents --json"], { cwd: env.home }] : ["claude", ["agents", "--json"], {}];
    try {
      const result = await (env.run ?? run)(cmd, args, { ...options, timeoutMs: 3_000 });
      const rows = result.code === 0 && !result.timedOut ? parseJson(result.stdout) : null;
      const live = new Map();
      live.verified = Array.isArray(rows) && rows.every(row => typeof row?.sessionId === "string" && UUID.test(row.sessionId));
      if (Array.isArray(rows)) for (const row of rows) if (UUID.test(row?.sessionId ?? "")) live.set(row.sessionId.toLowerCase(), row);
      return live;
    } catch { return new Map(); }
  })();
  liveCache.set(env, { at: now, promise });
  return promise;
}

function stateOf(live, data) {
  if (live?.status === "busy") return "working";
  if (live?.status === "waiting") {
    const reason = typeof live.waitingFor === "string" ? live.waitingFor : live.waitingFor?.type ?? live.waitingFor?.kind;
    if (/permission|approval/i.test(reason ?? "")) return "waiting_permission";
    if (/input|question|response/i.test(reason ?? "")) return "waiting_input";
    return "unknown";
  }
  return data.failure ? "error" : data.completed ? "done" : "unknown";
}

function sessionFromLog(nativeId, file, log, live, now) {
  const data = log.data, cwd = textOr(live?.cwd) ?? data.cwd ?? null;
  const childIds = new Set(data.sideAgents);
  const subagents = join(dirname(file), nativeId, "subagents");
  let helpers = [];
  try { helpers = entries(subagents); } catch { /* the log already counts the ones it launched */ }
  for (const item of helpers) {
    if (item.isFile() && /^agent-[\w-]+\.jsonl$/.test(item.name)) childIds.add(item.name.slice(6, -6));
  }
  const latest = data.turns.at(-1), state = stateOf(live, data);
  const lastActivityAt = data.lastAt ?? new Date(log.mtimeMs).toISOString();
  const stateAt = ["waiting_input", "waiting_permission"].includes(state) ? lastActivityAt : data.stateAt;
  return session("claude", nativeId, {
    title: cut(data.customTitle || data.aiTitle || live?.name || data.agentName || data.firstRequest || "Untitled", 160),
    cwd, branch: data.branch || null, createdAt: iso(live?.startedAt) ?? data.createdAt ?? lastActivityAt,
    lastActivityAt, since: stateAt ?? lastActivityAt, state,
    stateReason: state === "error" ? data.failure.reason : null, model: data.model ?? null, modelId: data.modelId, lastText: data.lastText,
    turns: shownTurns(data.turns, { asked: data.lastPrompt, at: lastActivityAt }),
    activity: state === "working" ? data.activity ?? { code: "starting", detail: null } : null,
    counts: { commands: latest?.commands ?? 0, files: new Set(latest?.edits.filter(e => e.path && e.at).map(e => e.path)).size,
      searches: latest?.searches ?? 0, subagents: Math.max(latest?.subagents ?? 0, childIds.size) },
    reviewModelId: reviewModel(data.turns.flatMap(t => t.edits.map(e => e.modelId)), data.modelId),
    editLog: data.turns.flatMap((t, i) => t.edits.map(e => ({
      ...e.log, number: i + (data.turns[0].partial ? 0 : 1), patch: t.applied.has(e.id) ? e.log.patch : null,
    }))),
    edits: data.turns.flatMap(turn => turn.edits.filter(e => e.path && e.at).map(({ path, at, added, removed }) => ({ path, at, added, removed }))),
    compactions: data.compactions, closed: !live && now - log.mtimeMs > STALE,
  });
}

const projectsPath = (env) => join(env.claudeHome || join(env.home, ".claude"), "projects");

export default {
  id: "claude",
  name: "Claude Code",
  async detect(env) { return detectPath(projectsPath(env)); },
  async list(env) {
    const root = projectsPath(env);
    if (!existsSync(root)) return [];
    const now = env.now(), active = liveAgents(env, now);
    if (env.fresh) await active;
    const seen = new Set(), duplicates = new Set();
    const found = new Map(), reader = logReader(now - WEEK, env.fresh ? new Map() : logs, parseLog, 768 * 1024);
    for (const project of entries(root)) {
      if (!project.isDirectory()) continue;
      const dir = join(root, project.name);
      for (const entry of entries(dir)) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
        const id = entry.name.slice(0, -6);
        if (!UUID.test(id)) continue;
        if (seen.has(id.toLowerCase())) duplicates.add(id.toLowerCase());
        seen.add(id.toLowerCase());
        if (env.fresh && env.fresh !== id) continue;
        const file = join(dir, entry.name);
        const log = reader.read(file), previous = found.get(id);
        if (log && (!previous || previous.log.mtimeMs < log.mtimeMs)) found.set(id, { file, log });
      }
    }
    reader.finish();
    const live = await active;
    return eachLog([...found], ([id, { file, log }]) => {
      const agent = live.get(id.toLowerCase()), s = sessionFromLog(id, file, log, agent, now), data = log.data;
      if (live.verified && !agent && !duplicates.has(id.toLowerCase()) && data.interactive && !data.mixed &&
          data.sessionId === id && data.turns.at(-1)?.state === "done")
        enableResume(env, s, file, log, data.turnId);
      else if (agent) s.resumeBlock = "active";
      else if (env.passive && data.interactive && s.state === "done") s.resumeBlock = "folder";
      else if (env.local && !env.local.claude && data.interactive && s.state === "done") s.resumeBlock = "tool";
      return s;
    });
  },
  async read(env, id) { return (await this.list({ ...env, fresh: id })).find(s => s.nativeId === id); },
  async send(env, id, text) { return resume(env, "claude", id, text); },
};
