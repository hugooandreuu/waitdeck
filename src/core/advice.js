// Advice on how the agents are organised: facts only, each with its evidence and an id that stays put so it can be muted.
import { createHash } from "node:crypto";
import { readUrgency } from "./urgency.js";

const MIN = 60_000;
const REVIEW = /\b(?:review(?:er|ing)?|audit(?:or|ing)?|revisa(?:r)?|revisi[oó]n|revisor|auditor[ií]a|audita(?:r)?)(?![\p{L}])/iu;

/** Comparable path. Windows paths ignore case and slash direction; elsewhere a backslash is part of the name. */
function pathKey(path) {
  if (/^\/(?!\/)/.test(path)) return path;
  const slashed = path.replaceAll("\\", "/");
  return /^[a-z]:\/|^\/\//i.test(slashed) || path.includes("\\") ? slashed.toLowerCase() : slashed;
}

const advice = (id, code, severity, sessionIds, evidence) => ({ id, code, severity, sessionIds, evidence });

const generated = (path) => /(?:^|[\\/])(?:node_modules|dist|build|out|coverage|\.next|target|vendor|__generated__|generated|gen|docs[\\/]preview)(?:[\\/]|$)|(?:^|[\\/])(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|[^\\/]+\.lock[b]?)$|[.-](?:min|bundle|generated|gen|g|pb|designer)\.|\.(?:map|d\.ts)$/i.test(path);
const code = (path) => /\.(?:[cm]?[jt]sx?|vue|svelte|astro|css|scss|less|html?|pyi?|rb|php|rs|go|swift|java|kts?|scala|cs|fsx?|vb|[ch](?:pp|xx)?|cc|hh|m|mm|sql|sh|ps1|lua|dart|exs?|erl|clj|r|pl|zig|hs|jl|tf|proto|graphql|sol)$/i.test(path);
const EDIT_WINDOW = 15 * MIN;

function sameFile(live, now) {
  const files = new Map(); // key -> { path, last: Map(sessionId -> ms) }
  for (const s of live) {
    if (s.state !== "working") continue;
    for (const { path, at } of s.edits ?? []) {
      const ms = Date.parse(at);
      if (typeof path !== "string" || !/^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path) || generated(path) || !code(path)
        || !(ms <= now && now - ms <= EDIT_WINDOW)) continue;
      const key = pathKey(path);
      if (!files.has(key)) files.set(key, { path, last: new Map() });
      const { last } = files.get(key);
      last.set(s.id, Math.max(ms, last.get(s.id) ?? 0));
    }
  }
  return [...files].filter(([, f]) => f.last.size > 1).map(([key, f]) => {
    const ids = [...f.last.keys()].sort();
    // A mute follows this file across reads and participants. No path in browser storage.
    const file = createHash("sha256").update(key).digest("base64url").slice(0, 22);
    return advice(`same_file:${file}`, "same_file", "act", ids, { path: f.path, at: ids.map((id) => new Date(f.last.get(id)).toISOString()) });
  });
}

function waitingLong(live, now) {
  const waiting = live
    .filter((s) => now - Date.parse(s.since) > 5 * MIN && readUrgency(s, now).level >= 2)
    .sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
  if (!waiting.length) return [];
  const [first] = waiting;
  const minutes = Math.floor((now - Date.parse(first.since)) / MIN);
  return [advice(`waiting_long:${first.id}`, "waiting_long", "act", [first.id], { minutes, others: waiting.length - 1 })];
}

function quota(live, now) {
  // A full account elsewhere is not evidence that this thread was interrupted.
  return live.filter(s => s.state === "error" && s.stateReason === "quota"
    && (!s.quota?.resetsAt || Date.parse(s.quota.resetsAt) > now))
    .map(s => advice(`quota_out:${s.id}`, "quota_out", "act", [s.id],
      { usedPercent: s.quota?.usedPercent ?? null, resetsAt: s.quota?.resetsAt ?? null }));
}

/** A later child or sibling in the same folder whose title or first request says it reviews. */
const reviewed = (s, all) => all.some((r) =>
  r.id !== s.id
  && (r.parentId === s.id || (r.parentId ?? null) === (s.parentId ?? null))
  // Two sessions without a folder may be from anywhere: only a common thread ties them.
  && (r.cwd || s.cwd ? pathKey(r.cwd ?? "") === pathKey(s.cwd ?? "") : r.parentId != null)
  && Date.parse(r.createdAt) > Date.parse(s.createdAt)
  && REVIEW.test(`${r.title ?? ""} ${r.turns?.[0]?.asked ?? ""}`));

function noReview(live, all) {
  return live.flatMap((s) => {
    if (s.state !== "done") return [];
    const edits = (s.edits ?? []).filter(e => !generated(e.path));
    const lines = edits.reduce((sum, e) => sum + (e.added ?? 0) + (e.removed ?? 0), 0);
    // A closed reviewer still reviewed, so look for it among all sessions.
    if (lines <= 50 || reviewed(s, all)) return [];
    return [advice(`no_review:${s.id}`, "no_review", "watch", [s.id], { lines, files: new Set(edits.map((e) => pathKey(e.path ?? ""))).size })];
  });
}

export function readAdvice(sessions, now = Date.now()) {
  const live = sessions.filter((s) => !s.closed);
  const actionable = live.filter((s) => !s.queued && !s.stopped && !s.pendingSteer);
  return [
    ...sameFile(live, now),
    ...waitingLong(actionable, now),
    ...quota(actionable, now),
    ...noReview(live, sessions),
    ...live.filter((s) => s.compactions >= 2 && now - Date.parse(s.lastActivityAt) < 86_400_000)
      .sort((a, b) => b.compactions - a.compactions).slice(0, 3).map((s) => advice(`compacted:${s.id}`, "compacted", "watch", [s.id], { times: s.compactions })),
  ];
}
