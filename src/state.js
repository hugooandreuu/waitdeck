// Joins what the adapters found into the one object the page draws.
import { createHash } from "node:crypto";
import { readUrgency } from "./core/urgency.js";
import { readAsks } from "./core/asks.js";
import { observed, waitingOn } from "./core/observed.js";
import { trace } from "./core/trace.js";
import { readAdvice } from "./core/advice.js";

const LAST_TEXT = 20_000;
const BLOCKED = new Set(["waiting_permission", "waiting_input"]);

/**
 * Names the exact moment of a session that a reply answers: if the agent moves on, it changes. `moment` is what the adapter
 * knows beyond what is shown: messages too short to be a turn, others already in the queue, the end of a very long text.
 * While it works its text grows all the time, so there only the turn counts. The demo moves its dates on every reading.
 */
export function revisionOf(s, demo = false) {
  const turn = demo ? null : s.turns?.at(-1)?.startedAt ?? null;
  const text = s.state === "working" ? null : s.lastText;
  const scope = s.harness === "t3" && s.place?.chatStamp;
  return createHash("sha256").update(JSON.stringify([s.state, Boolean(s.closed), turn, text, s.moment ?? null,
    ...(scope ? [scope] : [])])).digest("base64url").slice(0, 16);
}

/** Topmost ancestor that is in the list. A loop in the data cannot hang it. */
function rootOf(session, byId) {
  const seen = new Set([session.id]);
  let top = session;
  while (top.parentId && byId.has(top.parentId) && !seen.has(top.parentId)) {
    top = byId.get(top.parentId);
    seen.add(top.id);
  }
  return top;
}

/** One spelling for a folder, to compare it. Only the opaque key reaches the map. */
function folderKey(cwd) {
  if (!cwd || typeof cwd !== "string") return "";
  const path = cwd.replaceAll("\\", "/").replace(/(?<=.)\/+$/, "");
  return /^(?:[a-z]:|\/\/)/i.test(path) ? path.toLowerCase() : path;
}

/**
 * Where a session of Claude Code or Codex goes: with the T3 Code project that works in that very folder, if there is only one.
 * Otherwise on its own, under the name of the folder: two folders with the same name are not taken for one.
 */
export function projectFinder(sessions, identify = s => s.place?.projectId) {
  const known = new Map();
  for (const s of sessions) {
    const key = folderKey(s.cwd), id = identify(s);
    if (!key || !id) continue;
    if (!known.has(key)) known.set(key, new Map());
    known.get(key).set(id, s.place.projectName ?? s.project);
  }
  return (s) => {
    const key = folderKey(s.cwd), there = known.get(key);
    if (there?.size === 1) return [...there][0];
    return [`dir:${createHash("sha256").update(key).digest("base64url").slice(0, 16)}`, key ? s.project : ""];
  };
}

// Labels for the explorer only. Account, run and environment fields stay off the page.
const branchKey = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("base64url").slice(0, 20);
const projectKey = s => s.place?.projectId && branchKey(s.place.environmentId, s.place.projectId);
function navigation(s, elsewhere) {
  const {place, project: fallback} = s;
  if (!place && (s.harness === "claude" || s.harness === "codex") && s.cwd) {
    const [key, project] = elsewhere(s);
    return {project, key, folder:"", folderKey:""};
  }
  const project = typeof place?.projectName === "string" && place.projectName.trim();
  const folder = typeof place?.groupName === "string" && place.groupName.trim() || "";
  if (!project && !folder && !place?.projectId && !place?.groupId) return null;
  const key = projectKey(s) || branchKey(place.environmentId, folderKey(s.cwd), project || fallback);
  return { project: project || (folder ? "" : fallback), key, folder,
    folderKey: place.groupId || folder ? branchKey(key, place.groupId || folder) : "" };
}

export function buildState({ sessions, adapters, version, run = null, demo, repliesEnabled, now, links }) {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const helpers = new Map();
  const tops = [];
  for (const s of sessions) {
    const root = rootOf(s, byId);
    // Two sessions that claim to be each other's parent: show both rather than none.
    if (root === s || rootOf(root, byId) !== root) tops.push(s);
    else helpers.set(root.id, [...(helpers.get(root.id) ?? []), s]);
  }
  const advice = readAdvice(sessions, now), elsewhere = projectFinder(sessions, projectKey);
  return {
    version, run, demo, repliesEnabled, adapters,
    generatedAt: new Date(now).toISOString(),
    sessions: tops.map(session => {
      const { edits, editLog, reports, moment, place, modelId, reviewModelId, hasEdits, effort, ...s } = session;
      // Closed workers can retain a running or blocked turn. Keep history,
      // never let a stale worker look live or request permission.
      const native = helpers.get(s.id) ?? [];
      // A host-created T3 thread has its own inbox and approvals. Include
      // its evidence here without silently rerouting its replies to the owner.
      const linked = links?.byParent.get(s.id) ?? [];
      const all = linked.length ? [...native, ...linked] : native;
      // An editor on a linked worker's team disqualifies its lead as a
      // reviewer. Its own inbox remains the only place to act on those children.
      const indirect = linked.flatMap(w => helpers.get(w.id) ?? []);
      const busy = c => !c.closed && (c.queued || c.stopped || c.pendingSteer || c.place?.activeHelpers ||
        !["done","error"].includes(c.state));
      const activeLinks = new Set(linked.filter(w => busy(w) || helpers.get(w.id)?.some(busy)).map(w => w.id));
      // Only a worker whose identity and checkout we matched can report
      // on the source. Its own children still contribute edit evidence.
      const team = indirect.length ? all.concat(indirect.map(c => ({...c,reports:[]}))) : all;
      const trail = trace(session, team);
      const mine = all.filter(c => !c.closed || c.state === "done" || c.state === "error");
      // The runtime counter has no join key. Report only activity the named
      // workers cannot explain. Historical children never consume a live slot.
      const namedActive = native.filter(c => !c.closed && (c.state === "working" || BLOCKED.has(c.state))).length;
      const activeHelpers = (place?.activeHelpers ?? 0) - namedActive;
      const family = new Set(mine.map(c => c.id));
      const nav = navigation({ ...s, place }, elsewhere);
      // A helper that is stuck on a permission stops its parent too, and nobody would see it otherwise.
      const stuck = waitingOn(s, native);
      const own = readUrgency({ ...s, edits }, now);
      const helped = stuck && stuck !== s; // what waits is the helper, not this answer
      return {
        ...s,
        ...(links?.byWorker.has(s.id) && { workerOf:links.byWorker.get(s.id) }),
        ...(activeLinks.size && { workerBusy:true }),
        ...(nav && { nav }),
        ...(activeHelpers > 0 && { activeHelpers }),
        coach: observed(session, advice, now, team),
        ...(trail && { trace: trail }),
        rev: revisionOf(session, demo),
        lastText: s.lastText.slice(0, LAST_TEXT),
        urgency: helped ? { ...readUrgency(stuck, now), childId: stuck.id, due: own.due } : own,
        asks: readAsks({ ...s, edits }, now), // read before lastText is cut
        children: mine.map(({ id, title, state, model, since, parentId, tasks, turns }) => ({
          id, title, state, model, since,
          ...(demo && turns?.length && { turns }),
          ...(links?.byWorker.has(id) && { linked:true }),
          ...(state === "done" && activeLinks.has(id) && { linkedPending:true }),
          ...(family.has(parentId) && { parentId }),
          ...(parentId !== s.id && !family.has(parentId) && { indirect: true }),
          ...(tasks?.length && { progress: { done: tasks.filter(t => t.status === "completed").length, total: tasks.length } }),
        })),
      };
    }),
    advice,
  };
}

/** The promise, or an error with the code "timeout" if it takes too long. */
export async function within(work, timeoutMs) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "timeout" })), timeoutMs);
  });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

/** Asks every adapter at once. One that fails is reported and does not take the others down. */
export async function collect(adapters, env, timeoutMs = 15_000) {
  const results = await Promise.all(adapters.map(async (a) => {
    const info = { id: a.id, name: a.name, found: false, detail: null, error: null };
    try {
      const work = (async () => {
        Object.assign(info, await a.detect(env));
        return info.found ? await a.list(env) : [];
      })();
      return { info, sessions: await within(work, timeoutMs) };
    } catch (e) {
      // Only the code travels to the page: the message could carry a path or a piece of a conversation.
      info.error = ["format_changed", "not_running", "unreadable", "timeout"].includes(e?.code) ? e.code : "unreadable";
      return { info, sessions: [] };
    }
  }));
  return { adapters: results.map((r) => r.info), sessions: results.flatMap((r) => r.sessions) };
}
