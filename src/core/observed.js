// Only compact, closed fields enter the map. A display name is never a model id.
import { createHash } from "node:crypto";
import "./catalog.js";
import "./coach.js";
const { validModel, validEffort } = globalThis.WaitdeckCatalog;
const { reviewId } = globalThis.WaitdeckCoach;

// Use the latest model only in the absence of edits. An unidentified or
// conflicting writer makes attribution uncertain, across turns and helpers.
export function reviewModel(ids, fallback) {
  if (!ids.length) return fallback ?? null;
  const [id] = ids;
  return typeof id === "string" && ids.every(value => value === id) ? id : null;
}

// A permission takes precedence over an ordinary question, regardless of the order of the readers.
export function waitingOn(s, helpers) {
  const team = [s, ...helpers.filter(c => !c.closed)];
  return team.find(c => c.state === "waiting_permission") ?? team.find(c => c.state === "waiting_input");
}

export function observed(s, advice, now, helpers = []) {
  const editors = [s, ...helpers].filter(c => c.hasEdits || c.edits?.length);
  const author = reviewModel(editors.map(reviewId), reviewId(s));
  const current = !s.quota?.resetsAt || Date.parse(s.quota.resetsAt) > now;
  const mine = advice.filter(a => a.sessionIds.includes(s.id));
  const team = new Set([s.id, ...helpers.filter(c => !c.closed).map(c => c.id)]);
  const shared = advice.filter(a => a.code === "same_file" && a.sessionIds.some(id => team.has(id)));
  // Keep file mutes stable. An edited brief also depends on who is writing each file.
  // Neither helper IDs nor file paths belong in the map.
  const writers = shared.map(a => JSON.stringify([a.id, ...[...a.sessionIds].sort()])).sort();
  return {
    harness: ["claude", "codex", "t3"].includes(s.harness) ? s.harness : null,
    modelId: validModel(s.modelId) ? s.modelId : null,
    reviewModelId: validModel(author) ? author : null,
    effort: validEffort(s.effort) ? s.effort : null,
    collisions: shared.map(a => a.id),
    ...(writers.length && { writers: createHash("sha256").update(JSON.stringify(writers)).digest("base64url").slice(0, 22) }),
    review: mine.find(a => a.code === "no_review")?.evidence.lines ?? 0,
    compacted: mine.find(a => a.code === "compacted")?.evidence.times ?? 0,
    permission: s.state === "waiting_permission" || helpers.some(c => !c.closed && c.state === "waiting_permission"),
    input: s.state === "waiting_input" || helpers.some(c => !c.closed && c.state === "waiting_input"),
    blocked: current && s.state === "error" && s.stateReason === "quota",
    near: current && Number.isFinite(s.quota?.usedPercent) && s.quota.usedPercent >= 80,
  };
}
