// Evidence from the same bounded history as the inbox. Never open a working
// tree. The reference identifies recorded edits, not the contents of HEAD.
import { createHash } from "node:crypto";
import "./coach.js";

const key = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("base64url").slice(0, 20);
const ident = x => typeof x === "string" && x.trim().length > 0;
const model = modelId => globalThis.WaitdeckCoach.reviewId({ modelId });
const validTime = t => ident(t) && Number.isFinite(Date.parse(t));

// Discard patch text and raw run IDs at the adapter boundary. A line count,
// file name or choice for the next turn cannot stand in for a patch.
export function change(run, modelId, path, body, at, number) {
  return {
    turn: ident(run) ? key("turn", run) : null, model: model(modelId), at: validTime(at) ? at : null,
    patch: ident(path) && ident(body) ? key(path, body) : null, number,
  };
}

// A *reported* result only. The request names one reference on its own
// line. The answer must lead with it. No free text crosses this boundary.
export function report(run, modelId, asked, answer, start, end, number) {
  if (!ident(run) || !validTime(start) || !validTime(end) || Date.parse(start) > Date.parse(end)) return null;
  const tag = globalThis.WaitdeckCoach.reference(asked);
  if (!tag || typeof answer !== "string" || !answer.startsWith(tag + " ")) return null;
  const result = /^(OK|CHANGES)\r?\n([^\r\n]+)/.exec(answer.slice(tag.length + 1));
  if (!result || result[2].trim().length < 8) return null;
  const [task, version] = tag.slice(4).split(".");
  return { task, version, turn: key("turn", run), model: model(modelId),
    result: result[1].toLowerCase(), start, end, number };
}

function scope(s) {
  if (s.harness === "t3") {
    const p = s.place;
    return ident(p?.projectId) ? key(s.harness, p.environmentId, p.projectId) : null;
  }
  return ident(s.cwd) ? key(s.harness, s.cwd) : null;
}

const wrote = s => s.hasEdits || s.edits?.length || s.editLog?.length;
const settled = s => s.state === "done" && !s.queued && !s.stopped && !s.pendingSteer;

// A parent link alone may be broken, cross projects or form a cycle. Resolve
// the family once, independent of the order the readers found its members.
function family(root, helpers, project) {
  const members = new Map([[root.id, root], ...helpers.map(h => [h.id, h])]);
  if (members.size !== helpers.length + 1 || root.parentId || !project) return null;
  const checked = new Set([root.id]);
  for (let h of helpers) {
    const seen = new Set();
    while (!checked.has(h.id)) {
      if (seen.has(h.id) || scope(h) !== project || !members.has(h.parentId)) return null;
      seen.add(h.id);
      h = members.get(h.parentId);
    }
    for (const id of seen) checked.add(id);
  }
  return members;
}

export function trace(root, helpers = []) {
  if (!wrote(root) && !helpers.length && !(root.tasks?.length > 1)) return null;
  const project = scope(root), members = family(root, helpers, project);
  const task = members ? key("WD1", project, root.id) : null;
  const authors = [...(members?.values() ?? [root])].filter(wrote);
  const writers = [], patches = [], involved = new Set();
  let complete = !!task, lastEdit = 0;
  for (const s of authors) {
    // A leader cannot provide a separate review of its own edit team.
    for (let worker = s; worker && !involved.has(worker.id); worker = members?.get(worker.parentId)) {
      involved.add(worker.id);
    }
    const log = s.editLog ?? [], turns = new Map();
    if (!log.length || log.length < s.edits?.length) complete = false;
    for (const edit of log) {
      const { turn, number, model, at, patch } = edit;
      if (!turn || !at || !patch) complete = false;
      if (at) lastEdit = Math.max(lastEdit, Date.parse(at));
      const id = key(s.id, turn, model);
      if (!turns.has(id)) turns.set(id, { id: s.id, turn, number, model, at });
      // Use event order instead of wall time. The demo shifts its clock on
      // every read, and a timestamp alone is never a new change.
      patches.push([at, id, patch]);
    }
    writers.push(...(log.length ? turns.values() : [{ id: s.id, turn: null, model: null, at: null }]));
  }
  writers.sort((a,b) => (a.at ?? "").localeCompare(b.at ?? ""));
  const version = complete && patches.length ? key(task, patches
    .sort(([a,x],[b,y]) => Date.parse(a) - Date.parse(b) || (x < y ? -1 : x > y ? 1 : 0))
    .map(([,id,patch]) => [id,patch])) : null;
  const reviews = [];
  if (members) for (const child of helpers) {
    if (!settled(child) || involved.has(child.id)) continue;
    for (const r of child.reports ?? []) {
      if (r.task !== task || (r.version === version && Date.parse(r.start) < lastEdit)) continue;
      reviews.push({ id: child.id, turn: r.turn, number: r.number, model: r.model, at: r.end, version: r.version, result: r.result });
    }
  }
  reviews.sort((a,b) => b.at.localeCompare(a.at));
  const results = new Set(reviews.filter(r => r.version === version).map(r => r.result));
  const status = !version ? "unknown" : results.size > 1 ? "mixed" : results.size ? [...results][0] :
    reviews.length ? "previous" : helpers.some(c => !wrote(c)) ? "unknown" : "pending";
  const steps = root.tasks ?? [];
  const deliveries = task && steps.length > 1 ? steps.map(({text}, i) =>
    key(task, root.place?.lastRun, i, text)) : [];
  // The coordinator's reply revision deliberately ignores helpers. Bind a
  // copy-only brief separately so that changing a child can invalidate it.
  const stamp = key(task, version, status, deliveries, writers.map(w => [w.id, w.turn, w.model]),
    reviews.map(r => [r.id, r.turn, r.version, r.result]));
  return { task, version, status, writers, reviews, deliveries, stamp };
}

// A frame embedded in T3 only gets a summary. No helper IDs, messages,
// workspaces, model selections, paths or opaque task references.
export function summary(t) {
  return { status: t.status, version: t.version, writers: new Set(t.writers.map(w => w.id)).size,
    reviewed: (t.reviews.find(r => r.version === t.version) ?? t.reviews[0])?.version ?? null };
}
