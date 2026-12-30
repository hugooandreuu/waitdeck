// The invitation says where the pending questions wait: per tool and per thread, only what the filters leave.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, settle } from "./helpers/page.js";
import { buildState } from "../src/state.js";
import { demoSessions } from "../src/demo.js";

const now = Date.now(), since = new Date(now - 10 * 60_000).toISOString();
const base = demoSessions(now).find((s) => s.harness === "t3");
const make = (id, harness, project, lastText) => ({
  ...base, id: `${harness}:${id}`, nativeId: id, harness, project, title: id, branch: "main", state: "done", stateReason: null, closed: false, queued: false,
  parentId: null, reply: "now", since, lastActivityAt: since, turns: [{ asked: id, startedAt: since, endedAt: since, state: "done", answer: lastText }],
  tasks: [], edits: [], children: [], lastText,
});
const adapters = [{ id: "t3", name: "T3 Code", found: true }, { id: "claude", name: "Claude Code", found: true }];
const sessions = [
  make("one", "t3", "alpha", "Two questions:\n1. Should I deploy?\n2. Should I clear the cache?"),
  make("two", "claude", "beta", "Which one?\n1. SQLite (recommended)\n2. Postgres"),
  make("three", "t3", "beta", "Ready. Should I push?"),
];

async function open() {
  const state = buildState({ sessions, adapters, version: "0", demo: false, repliesEnabled: true, now });
  const p = openPage({ server: () => ({ json: state }) });
  await settle();
  return p;
}
const texts = (p, sel) => p.doc.body.querySelectorAll(sel).map((el) => el.textContent);

test("counts questions per tool and destinations, and follows the filters", async () => {
  const p = await open();
  assert.equal(p.find(".lead h2").textContent, "4 questions · 3 threads");
  assert.deepEqual(texts(p, ".lead .tools li").sort(), ["Claude Code 1 question", "T3 Code 3 questions"]);
  assert.deepEqual(texts(p, ".asks .where").sort(), ["Claude Code, beta, branch main", "T3 Code, alpha, branch main", "T3 Code, beta, branch main"]);
  p.type("[data-act=project]", "beta");
  assert.equal(p.find(".lead h2").textContent, "2 questions · 2 threads");
  assert.deepEqual(texts(p, ".lead .tools li").sort(), ["Claude Code 1 question", "T3 Code 1 question"]);
});

test("the agent's recommendation is labelled as its own and nothing comes selected", async () => {
  const p = await open();
  p.press("round", "claude:two");
  await settle();
  const picks = p.doc.body.querySelectorAll(".picks button");
  assert.deepEqual(picks.map((b) => b.getAttribute("aria-pressed")), ["false", "false"]);
  assert.match(picks[0].querySelector("em").textContent, /agent/i);
  assert.equal(picks[1].querySelector("em"), null);
});

test("read-only is visible in the inbox and round, and never claimed in writable mode", async () => {
  const state = buildState({ sessions, adapters, version: "0", demo: false, repliesEnabled: false, now });
  const p = openPage({ server: () => ({ json: state }) });
  await settle();
  assert.equal(p.find(".top .mode")?.textContent, "Read-only");
  assert.deepEqual(texts(p, ".asks .qty").sort(), ["1", "1", "2"]);
  p.press("round", "claude:two");
  assert.equal(p.find(".rtop .mode")?.textContent, "Read-only");
  assert.deepEqual(p.sent(), []);
  assert.ok(!(await open()).find(".mode"));
});

test("long inboxes can expand and collapse without changing the round or the active filters", async () => {
  const many = Array.from({ length: 11 }, (_, i) => make("thread-" + i, "t3", i < 8 ? "alpha" : "beta", "Should I deploy?"));
  const state = buildState({ sessions: many, adapters, version: "0", demo: false, repliesEnabled: false, now });
  const p = openPage({ server: () => ({ json: state }) });
  await settle();
  assert.ok(p.press("layout", "list"));
  p.type("[data-act=project]", "alpha");
  assert.equal(texts(p, ".destination").length, 5);
  assert.equal(p.act("expandQueue")?.textContent, "+3 threads");
  p.press("expandQueue");
  assert.equal(texts(p, ".destination").length, 8);
  assert.equal(p.act("expandQueue").getAttribute("aria-expanded"), "true");
  p.press("expandQueue");
  assert.equal(texts(p, ".destination").length, 5);
  p.press("round");
  assert.match(p.find(".rtop").textContent, /8 threads/);
  assert.deepEqual(p.sent(), []);
});
