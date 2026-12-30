import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { exercises } from "../src/map/practice.js";
import { mapPage } from "../src/map/mcp.js";
import { createWaitdeck } from "../src/server.js";
import { buildState } from "../src/state.js";
import { demoSessions } from "../src/demo.js";
import { openPage, settle } from "./helpers/page.js";
import "../src/core/coach.js";
import "../src/core/practice.js";
import "../ui/i18n.js";

const { begin, suggestion } = globalThis.WaitdeckPractice;
const sets = exercises(Date.parse("2026-02-25T10:00:00Z"));
const actions = ["contract", "parallel", "review", "solo"];

test("the round links to practice only when its demo includes a map", async () => {
  const state = buildState({ sessions: demoSessions(), adapters: [], demo: true, repliesEnabled: false, now: Date.now() });
  const standalone = openPage({ demo: state });
  assert.equal(standalone.find(".demo a"), null, "the offline pilot has no map");
  const preview = openPage({ demo: { ...state, practice: true } });
  assert.equal(preview.find(".demo a").getAttribute("href"), "map.html");
  const cli = openPage({ server: () => ({ json: state }) });
  const live = openPage({ server: () => ({ json: { ...state, demo: false } }) });
  await settle();
  assert.equal(cli.find(".demo a").getAttribute("href"), "map.html");
  assert.ok(live.find("h1"));
  assert.equal(live.find(".demo a"), null);
});

test("each pass has a different case for each decision, graded against a key independent of the guide", () => {
  assert.equal(sets.length, 2);
  assert.equal(new Set(sets.flat().map(s => s.code)).size, 8);
  for (const scenes of sets) {
    assert.deepEqual(scenes.map(s => s.expected).sort(), actions);
    for (const scene of scenes) {
      const advice = suggestion(scene);
      assert.equal(advice.action, scene.expected);
      assert.equal(advice.model, scene.expected === "solo" ? scene.facts.modelId : null);
      if (scene.expected === "solo") assert.ok(advice.model);
      if (scene.expected === "review") assert.ok(scene.facts.review > 50);
    }
  }
  const trial = begin(sets);
  const scene = trial.current();
  const wrong = actions.find(a => a !== scene.expected);
  trial.pick(wrong);
  assert.equal(trial.reveal(), false);
  assert.equal(trial.commit(), true);
  assert.equal(trial.commit(), false);
  assert.equal(trial.results(), null);
});

test("paths, not filenames, feed the real conflict signal and a conflict takes precedence over delegation", () => {
  for (const list of sets) {
    const separate = list.find(s => s.expected === "parallel");
    const shared = list.find(s => s.expected === "contract");
    const [a, b] = separate.files;
    assert.notEqual(a, b);
    assert.equal(a.split("/").at(-1), b.split("/").at(-1));
    assert.deepEqual(separate.facts.collisions, []);
    assert.deepEqual(shared.files, [shared.files[0], shared.files[0]]);
    assert.equal(shared.facts.collisions.length, 1);
    assert.equal(suggestion({ ...separate, facts: shared.facts }).action, "contract");
    assert.equal(suggestion({ ...shared, facts: separate.facts }).action, "parallel");
  }
  const solo = sets[0].find(x => x.expected === "solo");
  assert.equal(suggestion({ ...solo, expected: "parallel" }).action, "solo");
  assert.equal(suggestion({ ...solo, facts: { ...solo.facts, modelId: null } }).model, null);
  assert.equal(suggestion({ ...solo, facts: { ...solo.facts, modelId: "sales claim" } }).model, null);
});

test("after a review exercise the two authors get opposite model examples, never proof", () => {
  const reviews = sets.flat().filter(s => s.expected === "review");
  assert.equal(reviews.length, 2);
  for (const s of reviews) {
    const plan = globalThis.WaitdeckCoach.plan(s.facts, suggestion(s).action);
    assert.equal(plan.independence, "unverified");
    assert.deepEqual(plan.examples.map(m => m.name), [s.code === "csv" ? "GPT-6.3 Astra" : "Claude Sonnet 5.6"]);
  }
});

test("the public task and checklist never expose the key, model or review flag before confirmation", () => {
  const first = begin(sets, () => 1, false, () => 0);
  const other = begin(sets, () => 1, false, () => .999);
  assert.notDeepEqual(first.order, other.order);
  assert.notEqual(first.current().code, other.current().code);
  for (const trial of [first, other]) {
    for (let pass = 0; pass <= 1; pass++) {
      if (pass) assert.ok(trial.next());
      const seen = new Set();
      while (trial.current()) {
        const order = trial.order, scene = trial.current();
        seen.add(scene.code);
        assert.deepEqual([...order].sort(), actions);
        assert.equal(trial.feedback, null);
        assert.equal(trial.advance(), false);
        assert.equal(trial.reveal(), Boolean(pass));
        assert.deepEqual(Object.keys(trial.task).sort(), ["code", "files", "lines", "project", "tools"]);
        assert.deepEqual(trial.order, order);
        const wrong = actions.find(a => a !== scene.expected);
        trial.pick(wrong);
        assert.ok(trial.commit());
        assert.equal(trial.task, null);
        assert.equal(trial.feedback.scene.expected, scene.expected);
        assert.equal(trial.feedback.correct, false);
        assert.equal(trial.commit(), false);
        assert.equal(trial.pick(scene.expected), false);
        assert.equal(trial.next(), false);
        assert.equal(trial.reveal(), false);
        assert.equal(trial.advance(), true);
        assert.equal(trial.advance(), false);
      }
      assert.equal(seen.size, 4);
    }
    assert.deepEqual(trial.results().map(s => s.correct), [0, 0]);
  }
});

test("only deliberate choices, changes, hint openings and confirmation count, hidden tabs and breaks do not", () => {
  let ms = 100;
  const trial = begin(sets, () => ms);
  assert.equal(trial.pick("made-up"), false);
  assert.equal(trial.commit(), false);
  assert.equal(trial.next(), false);
  for (let i = 0; i < 4; i++) {
    const { expected } = trial.current();
    ms += 250;
    trial.pause();
    trial.pause();
    ms += 50_000;
    assert.equal(trial.pick(expected), false);
    assert.equal(trial.commit(), false);
    trial.resume();
    ms += 250;
    trial.resume();
    const pick = i === 1 ? actions.find(a => a !== expected) : expected;
    trial.pick(pick);
    trial.pick(pick);
    assert.equal(trial.commit(), true);
    ms += 80_000;
    trial.resume();
    assert.equal(trial.advance(), true);
  }
  assert.equal(trial.current(), null);
  assert.equal(trial.results(), null);
  ms += 120_000;
  assert.equal(trial.next(), true);
  assert.equal(trial.next(), false);
  for (let i = 0; i < 4; i++) {
    const { expected } = trial.current();
    if (i === 0) {
      assert.equal(trial.reveal(), true);
      assert.equal(trial.reveal(), false);
      trial.pick(actions.find(a => a !== expected));
    }
    trial.pick(expected);
    ms += 350;
    trial.commit();
    ms += 30_000;
    trial.resume();
    assert.equal(trial.advance(), true);
  }
  assert.equal(trial.current(), null);
  assert.equal(trial.commit(), false);
  assert.equal(trial.next(), false);
  ms += 999_999;
  const result = trial.results();
  assert.deepEqual(result.map(({ correct, steps, activeMs, hints }) => [correct, steps, activeMs, hints]),
    [[3, 8, 2000, 0], [4, 10, 1400, 1]]);
  assert.equal(result[0].answers[1].correct, false);
  assert.equal(result[1].answers[0].correct, true);
  assert.equal(begin(sets, () => ms, true, () => .999).current().code, sets[1][0].code);
});

test("practice is confined to the fictional map, served with the regular script policy and without a page key", async t => {
  const fixtures = new URL("../docs/preview/map.html", import.meta.url);
  const preview = readFileSync(fixtures, "utf8");
  assert.match(preview, /id="practice"/);
  for (const file of ["ui/practice.js", "ui/practice.css", "src/core/practice.js"]) {
    assert.ok(preview.includes(readFileSync(new URL("../" + file, import.meta.url), "utf8")), file);
  }
  assert.match(readFileSync(new URL("demo-state.js", fixtures), "utf8"), /"practice\\"\s*:\s*true/);
  assert.doesNotMatch(mapPage({ port: 1, token: "fictional" }), /WaitdeckPractice|id="practice"/);
  for (const demo of [null, { sessions: () => assert.fail("no adapter or session reads"), adapters: [] }]) {
    const deck = createWaitdeck({ adapters: [], env: { now: Date.now }, demo });
    t.after(() => deck.server.close());
    const base = await deck.listen(0);
    const page = await fetch(base + "map.html");
    assert.equal(page.status, demo ? 200 : 404);
    if (!demo) {
      assert.equal((await fetch(base + "demo-map-0.css")).status, 404);
      assert.equal((await fetch(base + "demo-map-1.js")).status, 404);
      continue;
    }
    const html = await page.text();
    assert.match(page.headers.get("content-security-policy"), /script-src 'self';/);
    assert.match(html, /id="practice"/);
    assert.doesNotMatch(html, /<script>|<style>|#t=/);
    const assets = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]);
    assert.ok(assets.length >= 3);
    const parts = [];
    for (const asset of assets) {
      assert.doesNotMatch(asset, /:|^\//);
      const response = await fetch(base + asset);
      assert.equal(response.status, 200);
      parts.push(await response.text());
    }
    assert.ok(parts.some(text => text.includes("WaitdeckPractice")));
    assert.ok(parts.every(text => !text.includes(deck.token) && !text.includes("await call(FEED")));
  }
});
