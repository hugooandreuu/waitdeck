// Filters (project, agent, search) scope the invitation, the round, the "a" shortcut, reopening from a card,
// and the top/bottom indicators, while status tabs keep pending work of the chosen scope within reach.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, settle } from "./helpers/page.js";
import { buildState } from "../src/state.js";
import { demoSessions } from "../src/demo.js";

const now = Date.now(), iso = (min) => new Date(now - min * 60_000).toISOString();
const base = demoSessions(now).find((s) => s.harness === "t3");

const make = (id, { harness = "t3", project = "alpha", title = id, state = "done", lastText = "Done.", since = iso(10), ...more } = {}) => ({
  ...base,
  id: `${harness}:${id}`,
  nativeId: id,
  harness,
  project,
  title,
  state,
  stateReason: null,
  closed: false,
  queued: false,
  parentId: null,
  reply: "now",
  since,
  lastActivityAt: since,
  compactions: 0,
  turns: [{ asked: `work on ${title}`, startedAt: iso(15), endedAt: state === "working" ? null : since, state: state === "working" ? "open" : "done", answer: state === "working" ? "" : lastText }],
  tasks: [],
  edits: [],
  children: [],
  lastText,
  ...more,
});

const adapters = [
  { id: "t3", name: "T3 Code", found: true, detail: null, error: null },
  { id: "claude", name: "Claude Code", found: true, detail: null, error: null },
];

const stateOf = (sessions, more = {}) =>
  buildState({ sessions, adapters, version: "0", demo: false, repliesEnabled: true, now, ...more });

function world(sessions, more = {}) {
  const w = { sessions, onSend: async () => ({ json: { result: "delivered", detail: null } }) };
  w.server = (path, body) => (path === "api/state" ? { json: stateOf(w.sessions, more) } : w.onSend(body));
  w.open = async (opts = {}) => { const p = openPage({ server: w.server, ...opts }); await settle(); return p; };
  return w;
}

const trackTitles = (p) => p.doc.body.querySelectorAll(".rtop .track span").map((el) => el.textContent);
const cardIds = (p) => p.doc.body.querySelectorAll(".card").map((el) => el.dataset.id);

test("the inbox switches between threads and activity without losing a draft or changing its scope", async () => {
  const p = await world([
    make("build", { project: "alpha", lastText: "Should I deploy alpha?" }),
    make("worker", { project: "beta", state: "working" }),
  ]).open();
  p.type("[data-act=project]", "alpha");
  assert.ok(p.act("layout", "list"));
  assert.equal(p.act("layout", "list").getAttribute("aria-pressed"), "true");
  assert.ok(!p.find(".ruler") && !p.find(".card .time"));
  p.press("toggle", "t3:build");
  p.type(".reply textarea", "Keep this in alpha");
  const area = p.find(".reply textarea");
  p.press("layout", "activity");
  assert.ok(p.find(".ruler") && p.find(".card .time"));
  await p.poll();
  p.press("layout", "list");
  assert.ok(p.find(".reply textarea") === area);
  assert.equal(area.value, "Keep this in alpha");
  assert.deepEqual(cardIds(p), ["t3:build"]);
  assert.deepEqual(p.sent(), []);
});

test("folding a project keeps pending questions reachable and unfolds for search and direct links", async () => {
  const p = await world([
    make("build", { project: "alpha", lastText: "Should I deploy alpha?" }),
    make("worker", { project: "alpha", state: "working" }),
    make("docs", { project: "beta", lastText: "Should I update the docs?" }),
  ]).open();
  p.press("toggle", "t3:build");
  p.type(".reply textarea", "Check first");
  assert.ok(p.press("foldProject", "alpha"));
  assert.equal(p.act("foldProject", "alpha").getAttribute("aria-expanded"), "false");
  assert.deepEqual(cardIds(p), ["t3:docs"]);
  assert.ok(p.find(".destination"));
  p.press("round");
  assert.deepEqual(trackTitles(p).sort(), ["build", "docs"]);
  p.press("leave");
  assert.ok(p.press("reveal", "t3:worker"));
  assert.equal(p.act("foldProject", "alpha").getAttribute("aria-expanded"), "true");
  assert.equal(p.find('.card[data-id="t3:build"] .reply textarea').value, "Check first");
  p.press("foldProject", "alpha");
  p.type("#q", "build");
  assert.deepEqual(cardIds(p), ["t3:build"]);
  assert.deepEqual(p.sent(), []);
});

test("project filter scopes invitation, besides list, round queue, roundEnd, bottom bar, advice and title", async () => {
  const sessions = [
    make("a-ask", { project: "alpha", title: "Alpha Ask", since: iso(2), lastText: "Ready. Should I deploy alpha?" }),
    make("a-perm", { project: "alpha", title: "Alpha Perm", state: "waiting_permission", since: iso(2), lastText: "Need permission." }),
    make("a-input", { project: "alpha", title: "Alpha Details", state: "waiting_input", since: iso(1), lastText: "Waiting for input." }),
    make("a-work", { project: "alpha", title: "Alpha Work", state: "working", since: iso(2), lastText: "" }),
    make("b-ask", { harness: "claude", project: "beta", title: "Beta Ask", compactions: 3, since: iso(30), lastText: "Two questions:\n1. Should I deploy beta?\n2. Should I clear cache?" }),
    make("b-perm", { harness: "claude", project: "beta", title: "Beta Perm", state: "waiting_permission", since: iso(30), lastText: "Need permission." }),
    make("b-work", { harness: "claude", project: "beta", title: "Beta Work", state: "working", since: iso(2), lastText: "" }),
  ];
  const p = await world(sessions).open();
  assert.ok(p.press("layout", "list"));
  p.type("[data-act=project]", "alpha");

  const sign = p.find(".sign");
  assert.ok(sign, "invitation is shown for alpha");
  assert.match(sign.textContent, /1 question · 1 thread/);
  assert.match(sign.textContent, /Alpha Ask/);
  assert.doesNotMatch(sign.textContent, /Beta Ask/);
  assert.match(sign.querySelector(".priority")?.textContent ?? "", /Alpha Perm/);
  assert.doesNotMatch(sign.querySelector(".priority").textContent, /Beta/);
  assert.match(sign.querySelector(".then")?.textContent ?? "", /Alpha Details/);
  assert.doesNotMatch(sign.querySelector(".then").textContent, /Beta|Alpha Perm/);

  const bar = p.find("nav.bar");
  assert.ok(bar, "bottom bar shows alpha's working session");
  assert.match(bar.textContent, /Alpha Work/);
  assert.doesNotMatch(bar.textContent, /Beta Work/);

  assert.equal(p.find(".advice")?.textContent ?? null, null, "beta advice is hidden when filtered to alpha");
  assert.equal(p.doc.title, "(3) Waitdeck");

  assert.ok(p.press("round"));
  assert.deepEqual(trackTitles(p), ["Alpha Ask"]);

  p.press("pick", "yes");
  p.wait(1000);
  p.press("deliver");
  await settle();

  assert.ok(p.find(".over"), "round finishes after alpha's only ask");
  assert.equal(p.act("round"), undefined, "roundEnd does not offer beta's leftover asks");

  p.press("leave");
  assert.doesNotMatch(p.find(".sign")?.textContent ?? "", /Beta/);
});

test("agent filter scopes calm sign, working bar, shortcut hint and the 'a' key", async () => {
  const sessions = [
    make("t3-ask", { harness: "t3", project: "alpha", title: "T3 Ask", lastText: "Ready. Should I merge?" }),
    make("t3-work", { harness: "t3", project: "alpha", title: "T3 Work", state: "working", lastText: "" }),
    make("cl-done", { harness: "claude", project: "alpha", title: "Claude Done", lastText: "All tests pass." }),
  ];
  const p = await world(sessions).open();
  p.type("[data-act=agent]", "claude");

  assert.ok(p.find(".sign.calm"), "claude has nothing waiting");
  assert.match(p.find(".sign.calm").textContent, /No agent is working either/);
  assert.equal(p.find("nav.bar")?.textContent ?? null, null);
  assert.equal(p.doc.title, "Waitdeck");
  assert.doesNotMatch(p.find(".foot .shortcuts").textContent, /answer the questions/);

  p.doc.body.focus();
  p.key("a");
  assert.equal(p.find(".round")?.textContent ?? null, null, "'a' does not start a round when no matching session has asks");

  p.type("[data-act=agent]", "t3");
  p.doc.body.focus();
  p.key("a");
  assert.ok(p.find(".round"), "'a' starts the round for the filtered agent");
  assert.deepEqual(trackTitles(p), ["T3 Ask"]);
});

test("search includes the message you can see, and an active scope can be cleared even with matches", async () => {
  const p = await world([
    make("x", { project: "shop", title: "Gallery", lastText: "La galería necesita más imágenes. Should we continue?" }),
    make("y", { project: "docs", title: "Guide", lastText: "Can I update it?" }),
  ]).open();
  p.type("[data-act=project]", "shop");
  p.type("#q", "GALERIA imagenes");
  assert.deepEqual(cardIds(p), ["t3:x"]);
  assert.equal(p.find("#q").value, "GALERIA imagenes");
  assert.ok(p.press("clear"));
  assert.equal(p.find("#q").value, "");
  assert.equal(p.find("[data-act=project]").value, "");
  assert.deepEqual(cardIds(p).sort(), ["t3:x", "t3:y"]);
  assert.deepEqual(p.sent(), []);
});

test("search filter scopes invitation, 'a' key, round queue and zero-match view", async () => {
  const sessions = [
    make("billing", { project: "shop", title: "Billing checkout", lastText: "Ready. Should I charge the card?" }),
    make("emails", { project: "shop", title: "Welcome emails", lastText: "Ready. Should I send the digest?" }),
    make("worker", { project: "shop", title: "Index worker", state: "working", lastText: "" }),
  ];
  const p = await world(sessions).open();
  p.type("#q", "billing");

  assert.match(p.find(".sign")?.textContent ?? "", /1 question · 1 thread/);
  assert.match(p.find(".sign")?.textContent ?? "", /Billing checkout/);
  assert.doesNotMatch(p.find(".sign")?.textContent ?? "", /Welcome emails/);
  assert.equal(p.find("nav.bar")?.textContent ?? null, null);
  assert.equal(p.doc.title, "(1) Waitdeck");

  p.doc.body.focus();
  p.key("a");
  assert.deepEqual(trackTitles(p), ["Billing checkout"]);
  p.press("leave");

  p.type("#q", "send digest");
  assert.match(p.find(".sign")?.textContent ?? "", /Welcome emails/);
  assert.doesNotMatch(p.find(".sign")?.textContent ?? "", /Billing checkout/);
  p.type("#q", "zzznomatch");
  assert.ok(p.find(".nomatch"));
  assert.equal(p.find(".sign")?.textContent ?? null, null, "no misleading sign when search matches nothing");
  assert.equal(p.find("nav.bar")?.textContent ?? null, null);
  assert.equal(p.doc.title, "Waitdeck");
  assert.doesNotMatch(p.find(".foot .shortcuts").textContent, /answer the questions/);

  p.doc.body.focus();
  p.key("a");
  assert.equal(p.find(".round")?.textContent ?? null, null);
});

test("starting and reopening a round from a card respects project, agent and search filters", async () => {
  const sessions = [
    make("a1", { harness: "t3", project: "alpha", title: "Alpha One", lastText: "Ready. Should I ship alpha one?" }),
    make("a2", { harness: "t3", project: "alpha", title: "Alpha Two", lastText: "Ready. Should I ship alpha two?" }),
    make("b1", { harness: "claude", project: "beta", title: "Beta One", lastText: "Ready. Should I ship beta one?" }),
  ];
  const p = await world(sessions, { demo: true, repliesEnabled: false }).open();
  p.type("[data-act=project]", "alpha");

  p.press("toggle", "t3:a1");
  assert.ok(p.press("round", "t3:a1"));
  assert.deepEqual(trackTitles(p), ["Alpha One", "Alpha Two"]);

  // Finish both alpha asks in demo mode so they become reopenable ("Answer it again") on their cards.
  for (let i = 0; i < 2; i++) {
    p.press("pick", "yes");
    p.wait(1000);
    p.press("deliver");
  }
  assert.ok(p.find(".over"));
  assert.equal(p.act("round"), undefined, "beta's ask is not counted as still open");
  p.press("leave");

  assert.equal(p.find(".sign.asks")?.textContent ?? null, null, "no invitation left for alpha");
  p.doc.body.focus();
  p.key("a");
  assert.equal(p.find(".round")?.textContent ?? null, null, "'a' does not pull beta once alpha is done");

  // Reopen from Alpha One's card: must include only Alpha One, never Beta One.
  assert.ok(p.press("round", "t3:a1"));
  assert.deepEqual(trackTitles(p), ["Alpha One"]);
  p.press("leave");

  // With search narrowed to "Alpha One" while Alpha Two is still unanswered, starting from card keeps search scope.
  const p2 = await world(sessions, { demo: true, repliesEnabled: false }).open();
  p2.type("#q", "Alpha One");
  p2.press("toggle", "t3:a1");
  assert.ok(p2.press("round", "t3:a1"));
  assert.deepEqual(trackTitles(p2), ["Alpha One"]);
});

test("a session moved to another project at preflight cannot receive a filtered reply", async () => {
  const w = world([make("one", { lastText: "Should I deploy the app?" }), make("two", { project: "beta" })]);
  const p = await w.open();
  p.type("[data-act=project]", "alpha");
  p.press("round", "t3:one"); p.press("pick", "yes"); p.wait(1000);
  w.sessions[0].project = "beta";
  p.press("deliver"); await settle();
  assert.deepEqual(p.sent(), []);
  assert.equal(p.find(".reply2 textarea").value, "Yes");
  assert.ok(!p.act("deliver"));
});

test("the next question cannot escape the current search during a refresh", async () => {
  const w = world([make("one", { lastText: "Should I deploy the app?" }), make("two", { lastText: "Should I deploy the server?" })]);
  const p = await w.open();
  p.type("#q", "deploy");
  p.press("round", "t3:one");
  w.sessions[1] = make("two", { lastText: "Should I remove the cache?" });
  await p.poll();
  p.press("skip");
  assert.ok(p.find(".over"));
  assert.doesNotMatch(p.text(), /remove the cache/);
  assert.deepEqual(p.sent(), []);
});

test("the round identifies the target branch when two sessions have the same title", async () => {
  const title = "Release";
  const p = await world([
    make("first", { title, branch: "feature/billing", lastText: "1. Ready. Should I ship?\n2. Should I tag?" }),
    make("second", { title, branch: "hotfix/billing", lastText: "1. Ready. Should I ship?\n2. Should I tag?" }),
  ]).open();
  p.press("round", "t3:second");
  assert.match(p.find(".who2").textContent, /hotfix\/billing/);
  p.press("pick", "yes"); p.press("confirm");
  p.press("pick", "no"); p.press("confirm");
  assert.match(p.find(".reply2 .who2").textContent, /hotfix\/billing/);
  assert.doesNotMatch(p.find(".reply2 .who2").textContent, /feature\/billing/);
});

test("status tabs keep pending asks of the chosen project reachable, and reveal keeps the project filter", async () => {
  const sessions = [
    make("a-ask", { project: "alpha", title: "Alpha Ask", lastText: "Ready. Should I deploy alpha?" }),
    make("a-done", { project: "alpha", title: "Alpha Done", lastText: "Everything finished cleanly." }),
    make("a-work", { project: "alpha", title: "Alpha Work", state: "working", lastText: "" }),
    make("b-ask", { harness: "claude", project: "beta", title: "Beta Ask", lastText: "Ready. Should I deploy beta?" }),
  ];
  const p = await world(sessions).open();
  p.type("[data-act=project]", "alpha");
  p.press("filter", "done");

  assert.deepEqual(cardIds(p), ["t3:a-done"], "deck shows only finished alpha cards");
  assert.match(p.find(".sign.asks")?.textContent ?? "", /Alpha Ask/, "alpha's pending ask stays accessible from done tab");
  assert.doesNotMatch(p.find(".sign.asks")?.textContent ?? "", /Beta Ask/, "beta stays excluded");
  assert.match(p.find("nav.bar")?.textContent ?? "", /Alpha Work/);

  p.doc.body.focus();
  p.key("a");
  assert.deepEqual(trackTitles(p), ["Alpha Ask"]);
  p.press("leave");

  // Revealing alpha's working session from the bottom bar switches status tab to "all" without clearing the project filter.
  assert.ok(p.press("reveal", "t3:a-work"));
  assert.equal(p.find("[data-act=project]").value, "alpha");
  assert.ok(cardIds(p).includes("t3:a-work"));
  assert.ok(!cardIds(p).includes("claude:b-ask"));
});

test("advice respects project and agent filters without hiding same_file collisions affecting the filtered agent", async () => {
  const edit = { path: "/repo/shared.js", at: iso(2), added: 10, removed: 2 };
  const sessions = [
    make("a-t3", { harness: "t3", project: "alpha", title: "Alpha T3", state: "working", edits: [edit], lastText: "" }),
    make("a-cl", { harness: "claude", project: "alpha", title: "Alpha Claude", state: "working", edits: [edit], lastText: "" }),
    make("b-cl", { harness: "claude", project: "beta", title: "Beta Compacted", compactions: 3, lastText: "Finished." }),
  ];
  const p = await world(sessions).open();

  p.type("[data-act=project]", "alpha");
  assert.match(p.find(".advice")?.textContent ?? "", /shared\.js/);
  assert.doesNotMatch(p.find(".advice")?.textContent ?? "", /Beta Compacted/);

  p.type("[data-act=agent]", "t3");
  assert.match(p.find(".advice")?.textContent ?? "", /shared\.js/, "collision involving the filtered agent stays visible");
  assert.doesNotMatch(p.find(".advice")?.textContent ?? "", /Beta Compacted/);

  p.type("[data-act=project]", "beta");
  p.type("[data-act=agent]", "");
  assert.match(p.find(".advice")?.textContent ?? "", /Beta Compacted/);
  assert.doesNotMatch(p.find(".advice")?.textContent ?? "", /shared\.js/);
  assert.ok(p.press("mute"));
  p.type("[data-act=project]", "alpha");
  assert.ok(p.press("mute"));
  assert.ok(p.press("unmute"));
  assert.match(p.find(".advice").textContent, /shared\.js/);
  p.type("[data-act=project]", "beta");
  assert.doesNotMatch(p.find(".advice").textContent, /Beta Compacted/);
  assert.ok(p.act("unmute"));
});
