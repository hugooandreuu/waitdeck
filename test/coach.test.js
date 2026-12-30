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
test("model examples are dated conditional references, never attached to a blocked or shared job", () => {
  const { plan, checked } = globalThis.WaitdeckCoach;
  assert.equal(checked, "2026-12-29");
  for (const facts of [{ blocked: true }, { permission: true }, { near: true }, { collisions: ["a"] }])
    assert.equal(plan(facts, assess(facts, big)), null);
  assert.equal(plan({}, "clarify"), null);
  for (const [mode, effort] of [["review", "high"], ["solo", "low"], ["parallel", "medium"], ["isolate", "medium"]]) {
    const r = plan({ harness: "t3", modelId: mode === "review" ? "gpt-6.3-astra" : "model-1" }, mode);
    assert.equal(r.effort, effort);
    assert.equal(r.examples.length, mode === "solo" ? 0 : mode === "review" ? 1 : 2);
    assert.doesNotMatch(JSON.stringify(r), /model-1|rank|latencyMs/);
    for (const entry of r.examples) {
      assert.match(entry.url, /^https:\/\/(?:developers\.openai\.com|platform\.claude\.com)\//);
      assert.ok(entry.input > 0 && entry.output > 0);
    }
  }
  assert.equal(plan({ harness: "claude" }, "parallel").examples[0].name, "Claude Sonnet 5.6");
  assert.deepEqual(plan({ harness: "codex" }, "review").examples, [], "the client alone is not the author");
  for (const [harness, modelId] of [["t3", "gpt-5.4"], ["codex", "model-1"], ["claude", "model-2"]]) {
    const solo = plan({ harness, modelId }, "solo");
    assert.deepEqual(solo.examples, [], "keep the current model even when a family is identifiable");
    assert.equal(solo.effort, "low");
  }
  assert.equal(assess({ review: 92 }, {}), "review");
});

test("review follows the implementation model across apps and excludes its whole family", () => {
  const { plan } = globalThis.WaitdeckCoach;
  for (const harness of ["t3", "codex", "claude"]) {
    for (const [ids, expected] of [
      [["gpt-6.3-astra", "gpt-6.2-sol", "gpt-5.4-mini", "gpt-5.3-codex", "gpt-4o", "codex-1", "o4-mini"], "Claude Sonnet 5.6"],
      [["claude-sonnet-5-6", "claude-opus-5-6", "claude-3-5-sonnet-20241022"], "GPT-6.3 Astra"],
    ]) {
      for (const modelId of ids) {
        const r = plan({harness, modelId}, "review");
        assert.deepEqual(r.examples.map(m => m.name), [expected], harness + " " + modelId);
        assert.equal(r.authorFamily, modelId.startsWith("claude-") ? "Anthropic" : "OpenAI");
        assert.equal(r.independence, "unverified", "another family is not proof of an independent review");
      }
    }
  }
});

test("unknown, ambiguous and conflicting identities never nominate a reviewer", () => {
  const { plan } = globalThis.WaitdeckCoach;
  for (const modelId of [undefined, null, 1, [], {}, "gpt", "claude", "codex", "model-1", "gemini-3-pro",
    "gpt-4-sonnet", "claude-gpt-5", "claude-5-customer-name", "gpt-5-notes", "openai/gpt-6.3-astra", "GPT-6.3 Astra"]) {
    for (const harness of ["t3", "codex", "claude"]) {
      const r = plan({harness, modelId, model:"Opus 5.6", providerInstanceId:"codex"}, "review");
      assert.deepEqual(r.examples, [], harness + " " + String(modelId));
      assert.equal(r.independence, "unverified");
    }
  }
  for (const facts of [
    {provider:"anthropic",modelId:"gpt-6.3-astra"}, {provider:"openai",modelId:"claude-sonnet-5-6"},
    {provider:"proxy",modelId:"gpt-5.4"}, {provider:["openai"],modelId:"gpt-5.4"},
    {providerId:"anthropic",modelId:"gpt-6.3-astra"}, {modelId:"gpt-6.3-astra",reviewModelId:null},
  ]) {
    const raw = { harness: "t3", ...facts };
    for (const input of [raw, observed(raw, [], now)]) {
      assert.deepEqual(plan(input, "review").examples, []);
    }
    assert.doesNotMatch(JSON.stringify(observed(raw, [], now)), /proxy|provider|anthropic|openai/);
  }
  for (const provider of ["openai", "codex"]) {
    const r = plan({harness:"t3", modelId:"gpt-6.3-astra", provider}, "review");
    assert.deepEqual(r.examples.map(m => m.name), ["Claude Sonnet 5.6"]);
  }
  for (const blocker of [{permission:true}, {input:true}, {blocked:true}, {collisions:["same"]}])
    assert.equal(plan({harness:"t3", modelId:"gpt-6.3-astra",...blocker}, "review"), null);
  const changed = { harness: "t3", modelId: "claude-sonnet-5-6", reviewModelId: "gpt-6.3-astra" };
  assert.deepEqual(plan(changed, "review").examples.map(x => x.name), ["Claude Sonnet 5.6"]);
  assert.deepEqual(plan(changed, "parallel").examples.map(x => x.name), ["Claude Sonnet 5.6"]);
});

test("a coordinator cannot nominate the helper that actually wrote the change", () => {
  const { plan } = globalThis.WaitdeckCoach;
  const root = { ...demoSessions(now)[0], edits: [], modelId: "gpt-6.3-astra" };
  const helper = { ...root, parentId: root.id, nativeId: "writer", id: "t3:writer", title: "edit",
    modelId: "claude-sonnet-5-6", edits: [{ path: "/work/private/a.ts", added: 62, at: new Date(now).toISOString() }] };
  const second = { ...helper, parentId: helper.id, id: "t3:second", nativeId: "second",
    edits: [{ ...helper.edits[0], path: "/work/private/b.ts" }] };
  function check(sessions, expected) {
    const card = buildState({ sessions, now }).sessions[0];
    const map = buildMap({ sessions, now }).projects[0].groups[0].threads[0];
    for (const { coach } of [map, card]) {
      assert.equal(coach.modelId, root.modelId, "catalog measurements stay with the coordinator");
      assert.equal(assess(coach, { ...small, risk: "critical" }), "review");
      const r = plan(coach, "review");
      assert.deepEqual(r.examples.map(m => m.name), expected);
      assert.equal(r.independence, "unverified");
      assert.doesNotMatch(JSON.stringify(coach), /private|writer|second/);
    }
  }
  check([root, helper], ["GPT-6.3 Astra"]);
  check([root, { ...helper, edits: [] }, second], ["GPT-6.3 Astra"]);
  check([root, helper, second], ["GPT-6.3 Astra"]);
  check([root, { ...helper, closed: true, state: "working" }], ["GPT-6.3 Astra"]);
  check([root, { ...helper, reviewModelId: "gpt-5.3-codex" }], ["Claude Sonnet 5.6"]);
  check([root, { ...helper, reviewModelId: null }], []);
  check([root, helper, { ...second, provider: "openai" }], []);
  check([root, helper, { ...second, modelId: null }], []);
  check([root, helper, { ...second, modelId: root.modelId }], []);
  check([{ ...root, edits: second.edits }, helper], []);
  check([{ ...root, edits: second.edits }, { ...helper, edits: [] }], ["Claude Sonnet 5.6"]);
});

test("the synthetic demo exercises both changes of family and the unknown-author fallback", () => {
  const sessions = demoSessions(now);
  const state = buildState({ sessions, now, demo:true });
  const map = buildMap({ sessions, now }).projects.flatMap(p => p.groups.flatMap(g => g.threads));
  for (const [id, expected] of [["codex:report", ["Claude Sonnet 5.6"]], ["claude:importer", ["GPT-6.3 Astra"]], ["claude:limits", []]]) {
    const s = state.sessions.find(s => s.id === id);
    const thread = map.find(t => t.id === id);
    for (const facts of [s.coach, thread.coach]) {
      const mode = assess(facts, { ...small, risk:"critical" });
      assert.equal(mode, "review");
      assert.deepEqual(globalThis.WaitdeckCoach.plan(facts, mode).examples.map(m => m.name), expected, id);
    }
  }
});

test("only other affected thread titles explain the conflict, without any path lookup", () => {
  const { peers } = globalThis.WaitdeckCoach;
  const thread = (title, ...collisions) => ({ id: title, title, coach: { collisions } });
  const a = thread("A", "1", "2");
  assert.deepEqual(peers(a, [a, thread("B", "1", "2"), thread("C", "3"), thread("D", "2")]), ["B", "D"]);
});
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

test("shared edits show the other thread even when it has a held queue and cannot take a draft", () => {
  const map = buildMap({ sessions: demoSessions(now), now });
  const threads = map.projects.flatMap(p => p.groups).flatMap(g => g.threads);
  const zoom = threads.find(t => t.title.includes("double tap"));
  const peer = threads.find(t => t.title.includes("keyboard navigation"));
  assert.ok(zoom.coach.collisions.length);
  assert.equal(peer.coach, undefined);
  assert.deepEqual(globalThis.WaitdeckCoach.peers(zoom, threads), [peer.title]);
});

test("the parent sees collisions between helpers, also across projects, without exposing their paths on the map", () => {
  const [a, b] = demoSessions(now).filter(s => !s.parentId).slice(0, 2).map((s, i) => ({
    ...s, project: "project-" + i, state: "working", title: "owner-" + i, edits: [],
  }));
  const helper = (owner, id) => ({ ...a, id, parentId: owner.id, title: "private-helper",
    edits: [{ path: "/hidden/shared.ts", at: new Date(now).toISOString() }] });
  const first = helper(a, "first");
  for (const owner of [a, b, first]) {
    const second = helper(owner, "second");
    const sessions = [a, b, first, second, { ...helper(b, "third"), closed: true }];
    const map = buildMap({ sessions, now });
    assert.doesNotMatch(JSON.stringify(map), /private-helper|hidden|shared\.ts/);
    for (const rows of [buildState({ sessions, now }).sessions, map.projects.flatMap(p => p.groups.flatMap(g => g.threads))]) {
      const [x, y] = [a, b].map(s => rows.find(r => r.title === s.title));
      assert.equal(x.coach.collisions.length, 1, "one file, regardless of the number of helpers");
      assert.equal(assess(x.coach, big), "contract");
      assert.equal(globalThis.WaitdeckCoach.plan(x.coach, "parallel"), null);
      assert.equal(assess(y.coach, big), owner === b ? "contract" : "parallel");
      assert.deepEqual(globalThis.WaitdeckCoach.peers(x, rows), owner === b ? [b.title] : []);
    }
    for (const c of [{ ...second, closed: true }, { ...second, state: "done" },
      { ...second, edits: [{ ...second.edits[0], at: new Date(now - 16 * 60_000).toISOString() }] }]) {
      const rows = buildState({ sessions: [a, b, first, c], now }).sessions;
      assert.ok(rows.every(r => !r.coach.collisions.length));
    }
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
    assert.equal(map.state, closed ? "input" : "permission");
    assert.equal(card.urgency.childId, closed ? "first" : "second");
    for (const { coach } of [map, card]) {
      assert.equal(coach.permission, !closed);
      assert.equal(coach.input, true);
      assert.equal(assess(coach, big), "clarify");
      assert.equal(globalThis.WaitdeckCoach.plan(coach, "parallel"), null);
    }
  }
});
