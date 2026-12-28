import test from "node:test";
import assert from "node:assert/strict";
import { readAdvice } from "../src/core/advice.js";
import { demoSessions } from "../src/demo.js";

const NOW = Date.UTC(2026, 11, 23, 12);
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const session = (id, o = {}) => ({
  id, harness: "claude", title: id, cwd: "/work/app", state: "working", lastText: "", turns: [], edits: [], compactions: 0,
  quota: null, closed: false, parentId: null, createdAt: ago(100), lastActivityAt: ago(1), since: ago(1), ...o,
});
const edit = (path, min, added = 1, removed = 0) => ({ path, at: ago(min), added, removed });
const codes = (list, now = NOW) => readAdvice(list, now).map((a) => a.code);
const one = (list, code) => readAdvice(list, NOW).filter((a) => a.code === code);

test("same file: Windows paths ignore case and slashes, id is stable", () => {
  const pair = [
    session("a", { edits: [edit("C:\\Work\\App\\src\\main.js", 10)] }),
    session("b", { edits: [edit("c:/work/app/src/Main.js", 9)] }),
  ];
  const [found] = one(pair, "same_file");
  assert.deepEqual(found.sessionIds, ["a", "b"]);
  assert.deepEqual(found.evidence.at, [ago(10), ago(9)]);
  assert.equal(readAdvice([...pair].reverse(), NOW + 5 * 60_000)[0].id, found.id);
});

test("same file: outside Windows a backslash is part of the name", () => {
  assert.deepEqual(codes([session("a", { edits: [edit("/repo/Foo\\Bar.js", 10)] }), session("b", { edits: [edit("/repo/foo/bar.js", 10)] })]), []);
});

test("same file: not for other worktrees, old edits, closed sessions or one session", () => {
  const a = session("a", { edits: [edit("/work/app/x.js", 10), edit("/work/app/x.js", 5)] });
  assert.deepEqual(codes([a, session("b", { edits: [edit("/work/app-wt/x.js", 10)] })]), []);
  assert.deepEqual(codes([a, session("b", { edits: [edit("/work/app/x.js", 61)] })]), []);
  assert.deepEqual(codes([a, session("b", { closed: true, edits: [edit("/work/app/x.js", 10)] })]), []);
  assert.deepEqual(codes([a, session("b", { edits: [edit("/work/app/X.js", 10)] })]), []);
});

test("waiting long: only the longest, with the number of others", () => {
  const list = [
    session("short", { state: "waiting_input", since: ago(3) }),
    session("mid", { state: "waiting_input", since: ago(20) }),
    session("long", { state: "waiting_permission", since: ago(90) }),
    session("busy", { since: ago(500) }),
    session("closed", { state: "waiting_input", since: ago(500), closed: true }),
  ];
  const [found, ...rest] = one(list, "waiting_long");
  assert.equal(rest.length, 0);
  assert.deepEqual([found.sessionIds, found.evidence], [["long"], { minutes: 90, others: 1 }]);
});

test("quota: only the interrupted session, no near or expired windows", () => {
  const resetsAt = new Date(NOW + 3_600_000).toISOString();
  const cut = session("cut", { harness: "codex", state: "error", stateReason: "quota", quota: { usedPercent: 100, resetsAt } });
  const near = session("near", { harness: "codex", quota: { usedPercent: 85, resetsAt } });
  const claude = session("c", { quota: { usedPercent: 80, resetsAt: null } });
  const found = readAdvice([cut, near, claude], NOW).filter((a) => a.code.startsWith("quota"));
  assert.deepEqual(found.map((a) => [a.id, a.code, a.sessionIds]), [["quota_out:cut", "quota_out", ["cut"]]]);
  assert.deepEqual(found[0].evidence, { usedPercent: 100, resetsAt });
  assert.deepEqual(codes([session("old", { quota: { usedPercent: 95, resetsAt: ago(1) } }), session("low", { quota: { usedPercent: 79, resetsAt: null } })]), []);
});

test("no review: needs more than 50 known lines and no later review in the same folder", () => {
  const work = (o) => session("w", { state: "done", edits: [edit("/work/app/a.js", 200, 40, 11)], ...o });
  const [found] = one([work()], "no_review");
  assert.deepEqual(found.evidence, { lines: 51, files: 1 });
  assert.deepEqual(codes([work({ edits: [edit("/work/app/a.js", 200, 50, 0)] })]), []);
  assert.deepEqual(codes([work({ edits: [edit("/work/app/a.js", 200, null, null)] })]), []);
  assert.deepEqual(codes([work(), session("r", { title: "Review the change", createdAt: ago(50) })]), []);
  assert.deepEqual(codes([work(), session("r", { title: "Revisión del cambio", parentId: "w", createdAt: ago(50), closed: true })]), []);
  assert.deepEqual(codes([work(), session("r", { title: "Review", cwd: "/work/other", createdAt: ago(50) })]), ["no_review"]);
  assert.deepEqual(codes([work(), session("r", { title: "Review", createdAt: ago(500) })]), ["no_review"]);
  assert.deepEqual(codes([work(), session("r", { title: "Add a preview page", createdAt: ago(50) })]), ["no_review"]);
});

test("compacted at two, not at one", () => {
  assert.deepEqual(one([session("a", { compactions: 2 }), session("b", { compactions: 1 })], "compacted").map((a) => [a.id, a.evidence]), [["compacted:a", { times: 2 }]]);
});

test("demo sessions", () => {
  const now = Date.now();
  const advice = readAdvice(demoSessions(now), now);
  const by = (code) => advice.filter((a) => a.code === code);
  assert.deepEqual(by("same_file").map((a) => a.sessionIds), [["codex:zoom", "t3:gallery-keys"]]);
  // Once one writer finishes, the remaining writer and the permission request do not collide.
  const oneWriter = demoSessions(now).map((s) => s.nativeId === "gallery-keys" ? { ...s, state: "done" } : s);
  assert.deepEqual(readAdvice(oneWriter, now).filter((a) => a.code === "same_file"), []);
  assert.equal(by("waiting_long").length, 1);
  assert.ok(advice.some((a) => a.code.startsWith("quota_") && a.sessionIds.includes("codex:node26")));
  assert.deepEqual(by("no_review").map((a) => a.sessionIds[0]), ["claude:importer"]);
  assert.deepEqual(by("compacted").map((a) => a.sessionIds[0]), ["t3:sessions"]);
  assert.deepEqual(readAdvice(demoSessions(now), now + 3 * 60_000).map((a) => a.id), advice.map((a) => a.id));
});

test("no review: without a folder, only a session of the same thread counts as the review", () => {
  const big = (o) => session("a", { state: "done", cwd: null, edits: [edit("x.js", 10, 99)], ...o }), review = (o) => session("b", { title: "Review", cwd: null, createdAt: ago(50), ...o });
  assert.equal(one([big(), review()], "no_review").length, 1);
  assert.equal(one([big(), review({ parentId: "a" })], "no_review").length, 0);
  assert.equal(one([big({ parentId: "p" }), review({ parentId: "p" })], "no_review").length, 0);
});
