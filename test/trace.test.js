import test from "node:test";
import assert from "node:assert/strict";
import { change, report, trace } from "../src/core/trace.js";
import { buildState } from "../src/state.js";
import { buildMap } from "../src/map/data.js";
import { demoSessions, demoWorkspace } from "../src/demo.js";

const now = Date.parse("2026-12-30T12:00:00Z");
const at = n => new Date(now + n * 1000).toISOString();
const edit = (body = "+yes", model = "gpt-6.3-astra", run = "private-writer-turn") =>
  change(run, model, "/private/path.ts", body, at(-60));
const thread = (name, more) => ({
  ...demoSessions(now)[0], id: "t3:" + name, nativeId: name, title: "Same title",
  tasks: [], turns: [], lastText: "", edits: [], place: { projectId: "private-p", environmentId: "private-e" },
  ...more,
});
const a = thread("a", { modelId: "claude-sonnet-5-6", editLog: [edit()], hasEdits: true });
function reviewer(forTask = a, verdict = "OK", options = {}) {
  const { task, version } = trace(forTask);
  const marker = "WD1-" + task + "." + version;
  const r = report("private-review-turn", "claude-sonnet-5-6", marker + "\nCheck.",
    marker + " " + verdict + "\nChecked private-evidence with a fixture.", at(-50), at(-20));
  return thread("private-helper", { title: "Private review", parentId: a.id, reports: [r], ...options });
}

test("the editing run, not the next composer, names the writer and binds the review", () => {
  const first = trace(a, [reviewer()]);
  assert.equal(first.status, "ok");
  assert.equal(first.writers[0].model, "gpt-6.3-astra");
  assert.equal(first.reviews[0].model, "claude-sonnet-5-6");
  assert.equal(first.reviews[0].version, first.version);
  assert.equal(first.reviews[0].id, "t3:private-helper");
  assert.equal(trace({ ...a, title: "Renamed", modelId: "other" }, [reviewer()]).status, "ok");
  assert.equal(trace(a, [reviewer(a, "CHANGES")]).status, "changes");
  assert.equal(trace(a, [reviewer(), reviewer(a, "CHANGES", { id: "t3:more" })]).status, "mixed");
});

test("same counts and times with a different patch, turn or writer leave the old result visible", () => {
  const old = trace(a);
  for (const e of [edit("+nay"), edit("+yes", undefined, "later"), edit("+yes", "claude-sonnet-5-6")]) {
    const next = trace({ ...a, editLog: [e] }, [reviewer()]);
    assert.equal(next.status, "previous");
    assert.notEqual(next.version, old.version);
    assert.deepEqual(next.reviews.map(r => [r.version, r.result]), [[old.version, "ok"]]);
  }
});

test("titles, same user on a new model, other tasks, missing content and unrelated roots do not attest", () => {
  assert.equal(trace(a).status, "pending");
  const hint = thread("review", { title: "Review", lastText: "OK", parentId: a.id });
  assert.equal(trace(a, [hint]).status, "unknown");
  assert.equal(trace({ ...a, reports: reviewer().reports, modelId: "claude-opus-5-6" }).reviews.length, 0);
  for (const extra of [{ place: { ...a.place, projectId: "other" } }, { place: { ...a.place, environmentId: "other" } },
    { id: a.id, parentId: null }, { parentId: "t3:not-here" }, { hasEdits: true },
    { editLog: [edit()] }, { queued: true }, { stopped: true }, { state: "working" }, { state: "error" }]) {
    const t = trace(a, [reviewer(a, "OK", extra)]);
    assert.equal(t.reviews.length, 0);
  }
  for (const altered of [{ ...a, id: "t3:b" }, { ...a, place: { ...a.place, projectId: "other" } }]) {
    assert.equal(trace(altered, [reviewer(a, "OK", { parentId: altered.id, place: altered.place })]).reviews.length, 0);
  }
  for (const editLog of [[], [edit(null)], [edit("   ")], [edit("+one"), edit(null)]]) {
    const t = trace({ ...a, editLog }, [reviewer()]);
    assert.equal(t.version, null);
    assert.equal(t.status, "unknown");
  }
});

test("a report needs an exact pair on one completed turn, with evidence, in chronological order", () => {
  const {task,version} = trace(a), tag = "WD1-" + task + "." + version;
  const answer = tag + " OK\nI ran the payment tests.";
  assert.equal(report("turn","x","Review this.\r\n"+tag+"\r\n",answer,at(-30),at(-20)).result,"ok");
  assert.equal(report("turn","x",tag+"\nUnrelated text\n"+tag,answer,at(-30),at(-20)),null);
  for (const [q,r] of [[tag,"OK"], ["",answer], ["Quote " + tag,answer], [tag,tag + " OK"], [tag,tag + " OK\nListo"],
    [tag,answer.slice(0,5) + "other" + answer.slice(10)], [tag,"Quoted\n" + answer], [tag,tag + " DONE\nI ran the payment tests."]]) {
    assert.equal(report("turn", "x", q, r, at(-30), at(-20)), null);
  }
  for (const t of [[at(-30),at(-40)], [null,at(-40)], [at(-10),null]]) {
    assert.equal(report("turn","x",tag,answer,...t), null);
  }
  const before = report("turn","x",tag,answer,at(-80),at(-70));
  assert.equal(trace(a,[reviewer(a, "OK", {reports:[before]})]).status,"unknown");
});

test("nested edits participate once and helper order never changes the version", () => {
  const child = thread("child", {parentId: a.id, editLog:[edit("patch A")]});
  const grand = thread("grand", {parentId: child.id, editLog:[edit("patch B","model-unlisted")]});
  const t = trace(a,[grand,child]);
  assert.equal(t.writers.length,3);
  assert.equal(t.writers.find(w=>w.id===grand.id).model,null);
  assert.equal(t.version,trace(a,[child,grand]).version);
  assert.notEqual(t.version,trace(a,[child]).version);
  assert.equal(trace(a,[{ ...child, parentId: grand.id },grand]).version,null);
});

test("a reviewer who delegated the implementation cannot review that subtree", () => {
  const parent = reviewer();
  const writer = thread("writer", { parentId: parent.id, editLog: [edit("B")] });
  const { task, version } = trace(a, [parent, writer]);
  const tag = "WD1-" + task + "." + version;
  parent.reports = [report("review", "gpt-6.2-sol", tag, tag + " OK\nI checked the fix.", at(-50), at(-20))];
  assert.equal(trace(a, [writer, parent]).reviews.length, 0);
  const external = { ...parent, id: "separate" };
  assert.deepEqual(trace(a, [parent, external, writer]).reviews.map(r => r.id), ["separate"]);
});

test("incomplete or ambiguous review instructions cannot confirm the current version", () => {
  const {task,version} = trace(a), tag = "WD1-" + task + "." + version;
  const response = tag + " OK\nI checked the fix.";
  for (const q of [tag + "\n" + "x".repeat(20000), tag + "\n\n> " + tag]) {
    assert.equal(report("look", "model", q, response, at(-40), at(-10)), null);
  }
  assert.equal(report("look", "model", tag, 25, at(-40), at(-10)), null);
  assert.equal(report("look", "model", tag, response, at(-40), at(-10), 3).number, 3);
});

test("map and inbox report the same outcome, raw adapter records stay private", () => {
  const sessions = [a,reviewer()];
  const state = buildState({sessions,now}), inbox = state.sessions[0];
  const map = buildMap({sessions,now}), t = map.projects[0].groups[0].threads[0];
  assert.equal(inbox.trace.status,"ok");
  assert.equal(t.trace.status,inbox.trace.status);
  assert.equal(t.trace.version,inbox.trace.version);
  for (const obj of [state,map]) assert.doesNotMatch(JSON.stringify(obj),/private-(writer|review)-turn|private-evidence|private\/path|editLog|"reports"|"\+yes"/);
  assert.doesNotMatch(JSON.stringify(t.trace),/private-|Private review|path|title|marker/);
  assert.equal(inbox.rev,buildState({sessions:[a],now}).sessions[0].rev);
});

test("the sample remains stable while the demo shifts its clock", () => {
  const sample = n => buildState({sessions:demoWorkspace(n),now:n,demo:true}).sessions;
  const old = sample(now).find(s=>s.id==="t3:checkout").trace;
  assert.equal(old.status,"previous");
  assert.deepEqual(old.writers.map(w=>w.number),[1,2]);
  const map = buildMap({sessions:demoWorkspace(now),now});
  const compact = map.projects.flatMap(p=>p.groups).flatMap(g=>g.threads).find(t=>t.trace?.version===old.version);
  assert.equal(compact.trace.writers,1);
  assert.equal(old.reviews[0].number,1);
  assert.notEqual(old.reviews[0].version,old.version);
  assert.equal(old.version,sample(now+15000).find(s=>s.id==="t3:checkout").trace.version);
  assert.ok(sample(now).find(s=>s.id==="t3:sessions").trace.deliveries.length>1);
});
