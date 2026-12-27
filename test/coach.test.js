import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../src/core/coach.js";
import "../ui/guide-words.js";
import { LANGS } from "../src/lang.js";
import { observed } from "../src/core/observed.js";
import { buildState } from "../src/state.js";
import { buildMap } from "../src/map/data.js";
import { demoSessions } from "../src/demo.js";
import { mapPage } from "../src/map/mcp.js";

const { assess, draft, sources } = globalThis.WaitdeckCoach;
const now = Date.UTC(2026, 11, 27);
const small = { size: "small", split: "separate", risk: "routine" };
const big = { ...small, size: "large" };
const golden = [
  ["missing", {}, {}, "clarify"],
  ["risk alone", {}, { risk: "critical" }, "clarify"],
  ["small patch", {}, small, "solo"],
  ["small but noisy", {}, { ...small, split: "explore" }, "isolate"],
  ["compacted", { compacted: 2 }, big, "isolate"],
  ["independent pieces", {}, big, "parallel"],
  ["common API", {}, { ...big, split: "shared" }, "contract"],
  ["recent collision overrides input", { collisions: ["a"] }, big, "contract"],
  ["sensitive", {}, { ...big, risk: "critical" }, "review"],
  ["missing review", { review: 51 }, big, "review"],
  ["quota cut", { blocked: true }, {}, "pause"],
  ["permission is never a prompt to start", { permission: true }, big, "clarify"],
  ["pressure on parallel", { near: true }, big, "limit"],
  ["pressure silent on small", { near: true }, small, "solo"],
  ["pressure silent on review", { near: true, review: 51 }, big, "review"],
  ["pressure silent when unknown", { near: true }, {}, "clarify"],
];

test("golden decisions and silences, with a counterexample and an unprivileged draft", () => {
  for (const [label, facts, choices, expected] of golden) {
    const mode = assess(facts, choices);
    assert.equal(mode, expected, label);
    for (const w of Object.values(globalThis.WaitdeckGuideWords)) {
      assert.equal(w[mode].length, 4);
      assert.ok(w[mode].every(s => s.trim()));
      assert.equal(draft(mode, w), [w[mode][2], w.finish, w.scope].join("\n\n"));
    }
  }
  assert.equal(new Set(sources.map(s => s[1])).size, 3);
  assert.ok(sources.every(([, url]) => url.startsWith("https://")));
});

test("only explicit, independent, low-risk work can be split", () => {
  for (const split of ["separate", "explore", "shared", "unknown"])
    for (const risk of ["routine", "critical", "unknown"])
      for (const size of ["small", "large", "unknown"])
        for (const near of [true, false]) {
          assert.equal(assess({ near }, { size, split, risk }) === "parallel",
            !near && split === "separate" && risk === "routine" && size === "large");
        }
});

test("quota belongs to the affected session and expires at the reset, with a strict 80% boundary", () => {
  const reading = (usedPercent, ms = 1, state = "working") => observed({
    state, stateReason: "quota", quota: { usedPercent, resetsAt: new Date(now + ms).toISOString() },
  }, [{ code: "quota_out", sessionIds: ["elsewhere"] }], now);
  assert.equal(reading(79.99).near, false);
  assert.equal(reading(80).near, true);
  assert.equal(reading(100).blocked, false);
  assert.equal(reading(100, 1, "error").blocked, true);
  assert.equal(reading(100, 0, "error").blocked, false);
  assert.equal(reading(100, 0).near, false);
});

test("a map collision carries no path, free text, model aliases or file contents", () => {
  const sessions = demoSessions(now).filter(s => !s.parentId).slice(0, 2).map(s => ({
    ...s, state: "working", effort: "private", modelId: "/private/1", lastText: "private", moment: "private",
    edits: [{ path: "/private/app.js", at: new Date(now).toISOString() }],
  }));
  const map = buildMap({ sessions, now });
  assert.doesNotMatch(JSON.stringify(map), /private|app\.js/);
  const threads = map.projects.flatMap(p => p.groups.flatMap(g => g.threads));
  assert.equal(threads.length, 2);
  assert.deepEqual(threads[0].coach.collisions, threads[1].coach.collisions);
  assert.equal(threads[0].coach.collisions.length, 1);
  assert.equal(threads[0].coach.modelId, null);
  const html = mapPage({ port: 39393, token: "fixture", lang: "es" });
  assert.doesNotMatch(html, /\/api\/send|\/map\/v1\/send|__GUIDE_/);
  assert.ok(html.indexOf('id="panel"') < html.indexOf('id="tree"'));
  const guide = readFileSync(new URL("../ui/guide.js", import.meta.url), "utf8");
  assert.doesNotMatch(guide, /\b(fetch|postMessage|resumeThread|XMLHttpRequest)\b/);
});

test("every supported language has all guide controls and a bounded localized map", () => {
  const words = globalThis.WaitdeckGuideWords;
  for (const lang of LANGS) {
    assert.deepEqual(Object.keys(words[lang]).sort(), Object.keys(words.en).sort(), lang);
    assert.ok(Object.values(words[lang]).flat().every(s => s.trim()), lang);
    const page = mapPage({ port: 39393, token: "k".repeat(43), lang });
    assert.ok(Buffer.byteLength(page) <= 60000, lang + " " + Buffer.byteLength(page));
  }
});

test("a second helper waiting on permission overrides an earlier input request", () => {
  const parent = demoSessions(now).find(s => !s.parentId && s.harness === "t3");
  const child = (id, state) => ({ ...parent, id, parentId: parent.id, state });
  const permission = child("second", "waiting_permission");
  for (const closed of [false, true]) {
    const sessions = [parent, child("first", "waiting_input"), { ...permission, closed }];
    const map = buildMap({ sessions, now }).projects[0].groups[0].threads[0];
    const card = buildState({ sessions, now }).sessions[0];
    for (const { coach } of [map, card]) assert.equal(coach.permission, !closed);
  }
});
