// Only compact, closed fields enter the map. A display name is never a model id.
import "./catalog.js";
const { validModel, validEffort } = globalThis.WaitdeckCatalog;

export function observed(s, advice, now, helpers = []) {
  const current = !s.quota?.resetsAt || Date.parse(s.quota.resetsAt) > now;
  const mine = advice.filter(a => a.sessionIds.includes(s.id));
  return {
    harness: ["claude", "codex", "t3"].includes(s.harness) ? s.harness : null,
    modelId: validModel(s.modelId) ? s.modelId : null,
    effort: validEffort(s.effort) ? s.effort : null,
    collisions: mine.filter(a => a.code === "same_file").map(a => a.id),
    review: mine.find(a => a.code === "no_review")?.evidence.lines ?? 0,
    compacted: mine.find(a => a.code === "compacted")?.evidence.times ?? 0,
    permission: s.state === "waiting_permission" || helpers.some(c => !c.closed && c.state === "waiting_permission"),
    blocked: current && s.state === "error" && s.stateReason === "quota",
    near: current && Number.isFinite(s.quota?.usedPercent) && s.quota.usedPercent >= 80,
  };
}
