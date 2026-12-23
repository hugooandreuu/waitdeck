import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanToolName, cut, detectPath, editPath, entries, iso, jsonLines, messageText, modelName, parseJson,
  pathName, pruneLogs, readRecentLog, requestText, run, session, STALE, unsupported, UUID, WEEK } from "./util.js";

const logs = new Map(), liveCache = new WeakMap();
const RELEVANT = /"type"\s*:\s*"(?:user|assistant|system|custom-title|ai-title|agent-name|relocated)"/;
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);

function isHuman(row) {
  const content = row.message?.content;
  return row.type === "user" && !row.isMeta && !row.toolUseResult &&
    (typeof content === "string" || (Array.isArray(content) && content.some((block) =>
      ["text", "image", "document"].includes(block?.type))));
}

function parseLog(head, tail) {
  const data = { turns: [], firstRequest: "", compactions: 0, lastText: "", sideAgents: new Set(), hasUser: false };
  let turn, answerId;
  for (const [part, historyOnly] of [[head, Boolean(head)], [tail, false]]) {
    for (const row of jsonLines(part, RELEVANT)) {
      if (row.entrypoint === "t3-code" || row.entrypointInherited === "t3-code") return null;
      if (/^sdk-/.test(row.entrypoint ?? "")) return null; // `claude -p` and SDK scripts: nobody is in that conversation
      if (row.isSidechain) {
        if (typeof row.agentId === "string") data.sideAgents.add(row.agentId);
        continue;
      }
      if (row.type === "custom-title" && row.customTitle) data.customTitle = row.customTitle;
      if (row.type === "ai-title" && row.aiTitle) data.aiTitle = row.aiTitle;
      if (row.type === "agent-name" && row.agentName) data.agentName = row.agentName;
      if (row.type === "relocated" && row.relocatedCwd) data.cwd = row.relocatedCwd;
      const human = isHuman(row);
      if (human) {
        const asked = requestText(messageText(row.message?.content));
        if (asked) data.firstRequest ||= cut(asked, 1500);
        data.hasUser = true;
      }
      if (row.type === "user" || row.type === "assistant") {
        data.cwd = row.cwd || data.cwd;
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
        turn = { asked: cut(requestText(messageText(row.message?.content)), 1500), startedAt: at,
          state: "working", endedAt: null, answer: "", edits: [], commands: 0, searches: 0, subagents: 0 };
        data.turns.push(turn);
        if (data.turns.length > 12) data.turns.shift();
        data.activity = { code: "starting", detail: null };
        data.stateAt = at;
        data.completed = false;
        answerId = null;
      }
      if (row.type === "system" && row.subtype === "compact_boundary") {
        data.activity = { code: "compacting", detail: null };
      }
      if (row.type === "user" && !human) {
        const blocks = row.message?.content;
        if (turn && Array.isArray(blocks)) {
          const errors = new Set(blocks.filter((block) => block?.type === "tool_result" && block.is_error)
            .map((block) => block.tool_use_id));
          if (errors.size) turn.edits = turn.edits.filter((edit) => !errors.has(edit.id));
        }
      }
      if (row.type !== "assistant") continue;
      const message = row.message ?? {};
      data.model = modelName(message.model) ?? data.model;
      const answer = messageText(message.content);
      if (answer.trim()) {
        const append = message.id && message.id === answerId;
        data.lastText = cut(append ? data.lastText + "\n" + answer : answer, 20000);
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
          if (turn && path && at) turn.edits.push({ id: block.id, path, at, added: null, removed: null });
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
      if (["end_turn", "stop_sequence"].includes(message.stop_reason) && !row.isApiErrorMessage && !row.error) {
        data.completed = true;
        data.stateAt = at;
        if (turn) { turn.state = "done"; turn.endedAt = at; }
      }
    }
  }
  return data.hasUser ? data : null;
}

async function liveAgents(env, now) {
  const old = liveCache.get(env);
  if (old && now >= old.at && now - old.at < 2_000) return old.promise;
  const promise = (async () => {
    const executable = join(env.home, ".local", "bin", env.platform === "win32" ? "claude.exe" : "claude");
    try {
      const result = await (env.run ?? run)(existsSync(executable) ? executable : "claude", ["agents", "--json"], { timeoutMs: 1_000 });
      const rows = result.code === 0 && !result.timedOut ? parseJson(result.stdout) : null;
      return new Map(Array.isArray(rows) ? rows.filter((row) => UUID.test(row?.sessionId ?? ""))
        .map((row) => [row.sessionId.toLowerCase(), row]) : []);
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
  return data.completed ? "done" : "unknown";
}

function sessionFromLog(nativeId, file, log, live, now) {
  const data = log.data, cwd = live?.cwd || data.cwd || null;
  const childIds = new Set(data.sideAgents);
  const subagents = join(dirname(file), nativeId, "subagents");
  for (const item of entries(subagents)) {
    if (item.isFile() && /^agent-[\w-]+\.jsonl$/.test(item.name)) childIds.add(item.name.slice(6, -6));
  }
  const latest = data.turns.at(-1), state = stateOf(live, data);
  const lastActivityAt = data.lastAt ?? new Date(log.mtimeMs).toISOString();
  const stateAt = ["waiting_input", "waiting_permission"].includes(state) ? lastActivityAt : data.stateAt;
  return session("claude", nativeId, {
    title: cut(data.customTitle || data.aiTitle || live?.name || data.agentName || data.firstRequest || "Untitled", 160),
    cwd, branch: data.branch || null, createdAt: iso(live?.startedAt) ?? data.createdAt ?? lastActivityAt,
    lastActivityAt, since: stateAt ?? lastActivityAt, state, model: data.model ?? null, lastText: data.lastText,
    turns: data.turns.map(({ asked, startedAt, endedAt, state, answer }) =>
      ({ asked, startedAt: startedAt ?? lastActivityAt, endedAt, state, answer })),
    activity: state === "working" ? data.activity ?? { code: "starting", detail: null } : null,
    counts: { commands: latest?.commands ?? 0, files: new Set(latest?.edits.map((edit) => edit.path)).size,
      searches: latest?.searches ?? 0, subagents: Math.max(latest?.subagents ?? 0, childIds.size) },
    edits: data.turns.flatMap((turn) => turn.edits.map(({ path, at, added, removed }) => ({ path, at, added, removed }))),
    compactions: data.compactions, closed: !live && now - log.mtimeMs > STALE,
  });
}

const projectsPath = (env) => join(env.home, ".claude", "projects");

export default {
  id: "claude",
  name: "Claude Code",
  async detect(env) { return detectPath(projectsPath(env)); },
  async list(env) {
    const root = projectsPath(env);
    if (!existsSync(root)) return [];
    const now = env.now(), active = liveAgents(env, now);
    const found = new Map(), seen = new Set();
    for (const project of entries(root)) {
      if (!project.isDirectory()) continue;
      const dir = join(root, project.name);
      for (const entry of entries(dir)) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
        const id = entry.name.slice(0, -6);
        if (!UUID.test(id)) continue;
        const file = join(dir, entry.name);
        const log = readRecentLog(file, now - WEEK, logs, parseLog, 768 * 1024);
        if (!log) continue;
        seen.add(file);
        const previous = found.get(id);
        if (log.data && (!previous || previous.log.mtimeMs < log.mtimeMs)) found.set(id, { file, log });
      }
    }
    pruneLogs(logs, seen);
    const live = await active;
    return [...found].map(([id, { file, log }]) => sessionFromLog(id, file, log, live.get(id.toLowerCase()), now));
  },
  async send() { return unsupported(); },
};
