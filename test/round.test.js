// The round and the reply box of a card, on the real page scripts. What matters here: nothing goes out twice, nor to
// another agent, nor on top of something the agent has just said, and what the person wrote is not lost.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createWaitdeck } from "../src/server.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, settle, storage } from "./helpers/page.js";
import { buildState } from "../src/state.js";
import { demoSessions } from "../src/demo.js";

const now = Date.now(), iso = (min) => new Date(now - min * 60_000).toISOString();
const base = demoSessions(now).find((s) => s.harness === "t3");
const make = (id, lastText, more = {}) => ({
  ...base, id: `t3:${id}`, nativeId: id, title: id, state: "done", stateReason: null, closed: false, queued: false, parentId: null, reply: "now", since: iso(5), lastActivityAt: iso(5),
  turns: [{ asked: "go", startedAt: iso(9), endedAt: iso(5), state: "done", answer: lastText }], tasks: [], edits: [], lastText, ...more,
});
const stateOf = (sessions, more = {}) => buildState({ sessions, adapters: [{ id: "t3", name: "T3 Code", found: true, detail: null, error: null }], version: "0", demo: false, repliesEnabled: true, now, ...more });

/** A server whose sessions and way of answering a send can be changed halfway. */
function world(...sessions) {
  const w = { sessions, onSend: async () => ({ json: { result: "delivered", detail: null } }) };
  w.server = (path, body) => (path === "api/state" ? { json: stateOf(w.sessions) } : w.onSend(body));
  w.open = async (more) => { const p = openPage({ server: w.server, ...more }); await settle(); return p; };
  return w;
}
/** Answers the yes/no question on screen so it is ready to send (direct for 1-question sessions, or .reply2 for multi-question). */
async function toReply(p, id, yes = "yes") {
  assert.ok(p.press("round", id));
  p.press("pick", yes);
  if (p.act("confirm")) { p.press("confirm"); assert.ok(p.find(".reply2"), "the reply is on screen"); }
  else assert.ok(p.act("deliver"), "direct send is ready");
  p.wait(1000);
}
const gate = () => { let free; const wait = new Promise((ok) => { free = ok; }); return { wait, free }; };
const A = () => make("alpha", "Ready. Should I deploy alpha?"), B = () => make("beta", "Ready. Should I deploy beta?");

test("the round explains why a native project is copy-only instead of offering a dead send", async () => {
  for (const [resumeBlock, expected] of [["folder", /--resume-tree/], ["active", /cierra/i], ["tool", /CLI/i]]) {
    const id = "claude:alpha", p = await world({ ...A(), id, harness: "claude", reply: "none", resumeBlock }).open();
    p.elsewhere("es");
    p.press("round", id); p.press("pick", "yes");
    assert.match(p.find(".hint").textContent, expected);
    assert.equal(p.act("terminal"), undefined);
    assert.deepEqual(p.sent(), []);
  }
});

// The inbox can send exactly what a single visible button says. The round stays editable.
function quickPage(s = A(), more = {}, overrides = {}) {
  const state = stateOf([s], { run: "inbox", ...more });
  const page = openPage({ server: path => path === "api/state" ? { json: state } : { json: { result: "delivered" } }, ...overrides });
  return { page, state };
}
test("T3 inbox shows the message and sends the chosen word once to the open parent", async () => {
  for (const [v, text] of [["yes", "Sí"], ["no", "No"]]) {
    const { page: p, state } = quickPage(make("alpha", "El taller es el viernes. ¿Incluyo la hora en el cartel?"));
    await settle();
    const { id, rev } = state.sessions[0];
    assert.ok(!p.act("inboxAnswer"));
    p.press("toggle", id);
    assert.match(p.find(".asklist").textContent, /El taller es el viernes/);
    assert.ok(p.act("inboxAnswer", v).textContent.includes(text));
    p.press("inboxAnswer", v);
    assert.equal(p.sent().length, 0, "a touch during a change of layout");
    p.wait(600);
    p.press("inboxAnswer", v);
    p.press("inboxAnswer", v, 2);
    await settle();
    assert.equal(p.sent().length, 1);
    assert.deepEqual({ ...p.sent()[0], attempt: "" }, { id, rev, run: "inbox", text, attempt: "" });
    assert.ok(!p.act("inboxAnswer"));
  }
});
test("T3 inbox keeps quick replies away from blocked, busy, subagent, multi-question, stale and read-only turns", async () => {
  for (const flags of [{ closed: true }, { state: "working" }, { reply: "queued" }, { parentId: "t3:other" },
    { state: "waiting_permission" }, { queued: true }, { pendingSteer: true }, { stopped: true }, { queueHeld: true },
    { reply: "none" }, { lastText: "Should I deploy? Should I notify the team?" }, { lastText: "What do I put here?" }, { harness: "claude" },
    { harness: "codex" }, { state: "unknown" }, { readOnly: true }]) {
    const { page: p } = quickPage({ ...A(), ...flags }, { repliesEnabled: !flags.readOnly });
    await settle();
    p.press("toggle", "t3:alpha");
    p.wait(600);
    assert.ok(!p.act("inboxAnswer"), JSON.stringify(flags));
    assert.equal(p.sent().length, 0);
  }
  const { page: p, state } = quickPage();
  await settle();
  p.press("toggle", "t3:alpha");
  p.wait(600);
  state.sessions = stateOf([make("alpha", "Should I delete all slides?")]).sessions;
  await p.poll();
  p.press("inboxAnswer", "yes");
  assert.equal(p.sent().length, 0);
  p.type(".reply textarea", "Don't lose me");
  p.wait(600);
  assert.ok(!p.act("inboxAnswer"));
  assert.equal(p.find(".reply textarea").value, "Don't lose me");
});
test("an answer rejected as stale never becomes a draft for the next question", async () => {
  const session = storage();
  let state = stateOf([make("alpha", "Should I change the date?")], { run: "inbox" });
  const server = path => {
    if (path === "api/state") return { json: state };
    state = stateOf([make("alpha", "Should I publish now?")], { run: "inbox" });
    return { status: 409, json: { error: "changed", detail: "not_sent" } };
  };
  const p = openPage({ server, session });
  await settle();
  p.press("toggle", "t3:alpha");
  p.wait(600);
  assert.ok(p.press("inboxAnswer", "yes"));
  await settle();
  assert.equal(p.sent().length, 1);
  assert.match(p.find(".asklist").textContent, /publish now/);
  assert.equal(p.find(".reply textarea").value, "");
  const q = openPage({ server, session });
  await settle();
  q.press("toggle", "t3:alpha");
  assert.equal(q.find(".reply textarea").value, "");
  assert.equal(q.sent().length, 0);
});
test("a parent with a busy or blocked child never offers shortcuts, even at level 3", async () => {
  for (const state of ["working", "waiting_permission", "waiting_input"]) {
    const parent = make("alpha", "¿Incluyo la fecha hoy?");
    const child = make("helper", "Help", { parentId: parent.id, state, reply: "none" });
    const snapshot = stateOf([parent, child], { run: "inbox" });
    const p = openPage({ server: () => ({ json: snapshot }) });
    await settle();
    p.press("toggle", parent.id);
    p.wait(600);
    assert.ok(p.find(".inner"));
    assert.ok(!p.act("inboxAnswer"), state);
    assert.ok(!p.act("reviewDraft"), state);
  }
});
test("the T3 editor follows the full question, keeps focus and comes before technical details", async () => {
  const { page: p } = quickPage(make("alpha", "Read the brief. Should I change the date?", { cwd: "C:/test" }));
  await settle();
  p.press("toggle", "t3:alpha");
  p.wait(600);
  const editor = p.find(".reply textarea"), article = p.find(".inner");
  assert.ok(article.textContent.indexOf(p.act("reviewDraft").textContent) < article.textContent.indexOf("C:/test"));
  assert.ok(p.press("customReply"));
  assert.equal(p.doc.activeElement, editor);
  p.type(".reply textarea", "Not yet");
  await p.poll();
  assert.equal(p.find(".reply textarea"), editor);
  assert.equal(p.doc.activeElement, editor);
  assert.match(p.find(".asklist").textContent, /Read the brief/);
  assert.ok(!p.act("inboxAnswer"));
  assert.equal(p.sent().length, 0);
});
test("read-only onboarding labels a draft up front and gives Windows users the mode number", async () => {
  const { page: p } = quickPage(A(), { repliesEnabled: false });
  await settle();
  p.elsewhere("es");
  p.press("toggle", "t3:alpha");
  assert.match(p.find(".go-round").textContent, /Preparar/);
  assert.match(p.find(".inner").textContent, /Start-Waitdeck\.cmd.*3/);
  assert.ok(!p.act("inboxAnswer") && !p.act("reviewDraft"));
  assert.equal(p.sent().length, 0);
});
test("one confirmed T3 reply clears that turn from the waiting count, never a new request", async () => {
  const { page: p, state } = quickPage();
  await settle();
  const count = () => p.act("filter", "waiting").textContent.trim()[0];
  assert.equal(count(), "1");
  p.press("toggle", "t3:alpha");
  p.wait(600);
  p.press("inboxAnswer", "yes");
  await settle();
  assert.equal(count(), "0");
  assert.ok(!p.find(".sign"));
  assert.equal(p.act("filter", "done").textContent.trim()[0], "0", "handoff is not completion");
  state.sessions = stateOf([make("alpha", "Can I use a different picture?")]).sessions;
  await p.poll();
  assert.equal(count(), "1");
  state.sessions[0].turnReceipt = "delivered";
  await p.poll();
  assert.equal(count(), "0");
  state.sessions[0].state = "waiting_permission";
  await p.poll();
  assert.equal(count(), "1");
});
test("the next question needs a fresh click and cannot reuse a doubtful delivery", async () => {
  const { page: p, state } = quickPage();
  await settle();
  p.press("toggle", "t3:alpha");
  p.wait(600);
  assert.ok(p.press("inboxAnswer", "yes"));
  await settle();
  state.sessions = stateOf([make("alpha", "Should I change the date?")]).sessions;
  await p.poll();
  p.press("inboxAnswer", "yes");
  assert.equal(p.sent().length, 1);
  p.wait(600);
  assert.ok(p.press("inboxAnswer", "no"));
  await settle();
  assert.deepEqual(p.sent().map(x => x.text), ["Yes", "No"]);
  const saved = storage();
  let count = 0;
  const server = path => {
    if (path === "api/state") return { json: state };
    count++;
    throw new Error("lost receipt");
  };
  for (const reload of [false, true]) {
    const q = openPage({ server, session: saved });
    await settle();
    q.press("toggle", "t3:alpha");
    q.wait(600);
    if (!reload) q.press("inboxAnswer", "no");
    await settle();
    assert.ok(!q.act("inboxAnswer") && !q.act("reviewDraft"));
  }
  assert.equal(count, 1);
});
test("a review request stays an editable draft until confirmed in the same T3 thread", async () => {
  const prompts = [];
  const { page: p } = quickPage(A(), {}, { confirm: prompt => prompts.push(prompt) > 1 });
  await settle();
  p.press("toggle", "t3:alpha");
  p.wait(600);
  assert.ok(p.press("reviewDraft", "t3:alpha"));
  assert.equal(p.sent().length, 0);
  assert.ok(!p.act("inboxAnswer"));
  const text = p.find(".reply textarea").value;
  assert.match(text, /helper/);
  assert.ok(!p.act("reviewDraft"));
  p.type(".reply textarea", text + " Check the date.");
  p.submit(".reply");
  assert.equal(p.sent().length, 0);
  p.submit(".reply");
  await settle();
  assert.equal(p.sent().length, 1);
  assert.equal(p.sent()[0].text, text + " Check the date.");
  assert.equal(p.sent()[0].id, "t3:alpha");
  assert.ok(prompts.every(x => /alpha/.test(x)));
});

test("one explicit Yes starts the selected chat without confirmation, copy or a normal send", async () => {
  const id = "claude:alpha", w = world({ ...A(), id, harness: "claude" });
  const state = { ...stateOf(w.sessions, { run: "one" }), terminalEnabled: true, startOnYes: true };
  const copies = [], prompts = [];
  w.server = path => {
    if (path === "api/state") return { json: state };
    state.terminalId = id; state.terminalKey = "mine"; state.terminalStarted = true;
    return { json: { opened: true, terminalKey: "mine" } };
  };
  const p = await w.open({ confirm: x => prompts.push(x), clipboard: async x => copies.push(x) });
  p.elsewhere("es"); p.press("round", id); p.wait(1000);
  assert.match(p.act("startYes").textContent, /Sí, empezar/);
  assert.match(p.find("#rq").textContent, /Ready\./);
  p.press("startYes"); p.press("startYes", undefined, 2); await settle();
  assert.deepEqual(p.calls.filter(([path]) => path !== "api/state"), [["api/terminal", { id, rev: state.sessions[0].rev, run: "one", startYes: true }]]);
  assert.deepEqual(copies, []); assert.deepEqual(prompts, []);
  assert.doesNotMatch(p.find(".changed").textContent, /pega/i);
  assert.equal(p.act("startYes"), undefined);
  assert.equal(p.act("pick"), undefined);
});

test("a second question hidden in Markdown or a clipped condition disables immediate work", async () => {
  for (const lastText of ["Should I deploy?\n\n## Should I delete the old site?", "Should I run " + "old tests ".repeat(55) + "and delete all files?"]) {
    const id = "claude:alpha", w = world({ ...A(), id, harness: "claude", lastText });
    const state = { ...stateOf(w.sessions, { run: "one" }), terminalEnabled: true, startOnYes: true };
    const p = await w.open({ server: () => ({ json: state }) });
    p.press("round", id); p.wait(1000);
    assert.ok(p.act("pick", "yes"));
    assert.equal(p.act("startYes"), undefined);
  }
});

test("the Yes shortcut focuses the explicit start button and only Enter submits it", async () => {
  const id = "codex:alpha", w = world({ ...A(), id, harness: "codex" });
  const state = { ...stateOf(w.sessions, { run: "one" }), terminalEnabled: true, startOnYes: true };
  const p = await w.open({ server: path => path === "api/state" ? { json: state } : { status: 409, json: { error: "changed" } } });
  p.press("round", id); p.wait(1000); p.key("y"); p.key("y", { repeat: true });
  const posts = () => p.calls.filter(([path]) => path !== "api/state");
  assert.deepEqual(posts(), []);
  p.key("Enter"); await settle();
  assert.deepEqual(posts(), [["api/terminal", { id, rev: state.sessions[0].rev, run: "one", startYes: true }]]);
  assert.match(p.find(".hint").textContent, /check/i);
});

test("a note, an occupied terminal or a changed turn never gets a one-click Yes", async () => {
  const id = "codex:alpha", w = world({ ...A(), id, harness: "codex" });
  const state = { ...stateOf(w.sessions, { run: "one" }), terminalEnabled: true, startOnYes: true };
  w.server = () => ({ json: state });
  const p = await w.open();
  p.press("round", id); p.wait(1000);
  assert.ok(p.act("startYes"));
  p.type("#ra", "only in staging"); assert.equal(p.act("startYes"), undefined);
  p.press("pick", "yes"); assert.match(p.find(".preview-out").textContent, /only in staging/);
  p.type("#ra", ""); state.terminalId = "claude:other"; await p.poll();
  assert.equal(p.act("startYes"), undefined);
  state.terminalId = null; state.sessions[0].rev = "later"; await p.poll();
  assert.equal(p.act("startYes"), undefined);
  assert.deepEqual(p.calls.filter(([path]) => path !== "api/state"), []);
});

test("opening a native terminal copies the exact reply but never posts its text or marks it sent", async () => {
  for (const round of [true, false]) {
    const id = "claude:alpha", w = world({ ...A(), id, harness: "claude", cwd: "/work/trusted" });
    const state = { ...stateOf(w.sessions, { run: "one" }), terminalEnabled: true };
    const prompts = [], copies = [];
    const p = await w.open({ server: path => {
      if (path === "api/state") return { json: state };
      assert.equal(path, "api/terminal");
      state.terminalId = id;
      state.terminalKey = "opening";
      return { json: { opened: true, terminalKey: state.terminalKey } };
    }, confirm: q => { prompts.push(q); return prompts.length > 1; }, clipboard: async text => copies.push(text) });
    if (round) { await toReply(p, id); p.type("#ra", "only in staging"); }
    else { p.press("toggle", id); p.type(".reply textarea", "Yes. only in staging"); }
    assert.ok(p.press("terminal")); await settle();
    assert.deepEqual(copies, []);
    assert.match(prompts[0], /\/work\/trusted/);
    assert.ok(p.press("terminal")); await settle();
    assert.deepEqual(copies, ["Yes. only in staging"]);
    assert.deepEqual(p.calls.filter(([path]) => path === "api/terminal"), [["api/terminal", { id, rev: state.sessions[0].rev, run: "one" }]]);
    assert.equal(p.act("terminal"), undefined);
    assert.match(p.text(), /paste/i);
    assert.deepEqual(p.sent(), []);
  }
});

test("clipboard denial shows the full manual reply only on the tab that opened the terminal", async () => {
  const id = "codex:alpha", w = world({ ...A(), id, harness: "codex" });
  const state = { ...stateOf(w.sessions, { run: "one" }), terminalEnabled: true };
  w.server = path => {
    if (path === "api/state") return { json: state };
    state.terminalId = id;
    state.terminalKey = "mine";
    return { json: { opened: true, terminalKey: "mine" } };
  };
  const p = await w.open({ confirm: () => true, clipboard: async () => { throw Error("blocked"); } });
  const q = await w.open();
  await toReply(p, id); await toReply(q, id);
  p.type("#ra", "only in staging"); p.press("terminal"); await settle(); await q.poll();
  assert.equal(p.find(".changed textarea").value, "Yes. only in staging");
  assert.equal(q.find(".changed textarea"), null);
  assert.doesNotMatch(q.find(".changed").textContent, /paste/i);
  assert.deepEqual(p.sent(), []);
});

test("a second tab denied the terminal cannot overwrite the first project's clipboard", async () => {
  const id = "claude:alpha", w = world({ ...A(), id, harness: "claude" });
  let clipboard = "First project";
  const state = { ...stateOf(w.sessions, { run: "one" }), terminalEnabled: true };
  const p = await w.open({ confirm: () => true, clipboard: async t => { clipboard = t; },
    server: path => path === "api/state" ? { json: state } : { status: 409, json: { error: "changed" } } });
  await toReply(p, id);
  p.press("terminal"); await settle();
  assert.equal(clipboard, "First project");
  assert.deepEqual(p.sent(), []);
});

test("an old card draft can be reviewed and opened on a second explicit click", async () => {
  const id = "claude:alpha", w = world({ ...A(), id, harness: "claude" });
  const p = await w.open({ confirm: () => true, server: path => path === "api/state" ?
    { json: { ...stateOf(w.sessions, { run: "one" }), terminalEnabled: true } } : { json: { opened: true } } });
  p.press("toggle", id); p.type(".reply textarea", "Old draft");
  w.sessions[0].lastText = "Are you sure?";
  await p.poll();
  p.press("terminal"); await settle();
  assert.equal(p.calls.filter(([path]) => path === "api/terminal").length, 0);
  p.wait(1200); p.press("terminal"); await settle();
  assert.equal(p.calls.filter(([path]) => path === "api/terminal").length, 1);
});

test("resuming a CLI chat requires a separate confirmation from a card and from a round", async () => {
  for (const harness of ["claude", "codex"]) for (const round of [false, true]) {
    const id = harness + ":alpha", s = { ...A(), id, harness, cwd: "/work/trusted" };
    const w = world(s), prompts = [];
    const p = await w.open({ confirm: message => { prompts.push(message); return prompts.length > 1; } });
    if (round) await toReply(p, id);
    else { p.press("toggle", id); p.type(".reply textarea", "Yes"); }
    const send = () => round ? p.press("deliver") : p.submit(".reply");
    send(); await settle();
    assert.equal(p.sent().length, 0);
    assert.match(prompts[0], /quota.*\n[\s\S]*\/work\/trusted\nalpha/);
    p.wait(1000);
    send(); await settle();
    assert.equal(p.sent().length, 1);
    assert.equal(p.sent()[0].id, id);
    assert.equal(p.sent()[0].text, "Yes");
  }
});

for (const harness of ["claude", "codex"]) {
  test(harness + " waits for its own receipt while the next question stays usable", async () => {
    const id = harness + ":alpha", w = world({ ...A(), harness, id }, B()), g = gate();
    const p = await w.open({ confirm: () => true });
    w.onSend = async () => { await g.wait; return { json: { result: "delivered" } }; };
    await toReply(p, id);
    p.press("deliver"); await settle();
    assert.match(p.find(".q").textContent, /deploy beta/);
    assert.match(p.text(), /Sending/);
    assert.equal(p.press("back"), false);
    assert.ok(p.press("leave"));
    assert.equal(p.act("round", id), undefined);
    assert.match(p.find('.card[data-id="' + id + '"]').textContent, /Sending/);
    assert.ok(p.press("round", B().id));
    p.type(".q textarea", "Keep this");
    g.free(); await settle();
    assert.equal(p.find(".q textarea").value, "Keep this");
    assert.equal(JSON.parse(p.session.getItem("waitdeck.round"))[id].how, "sent");
    assert.equal(p.sent().length, 1);
  });
}

test("a CLI that becomes read-only at the last look receives nothing", async () => {
  const s = { ...A(), harness: "claude", id: "claude:alpha" }, w = world(s);
  const p = await w.open({ confirm: () => true });
  await toReply(p, s.id);
  w.sessions = [{ ...s, reply: "none" }];
  p.press("deliver"); await settle();
  assert.equal(p.sent().length, 0);
  assert.match(p.find(".preview-out").textContent, /Yes/);
});

test("a different reply from the card leaves the unsent round draft accessible after reload", async () => {
  const w = world(make("alpha", "1. Should I deploy alpha?\n2. Should I clear cache?")), p = await w.open();
  p.press("round", "t3:alpha");
  p.press("pick", "yes"); p.press("confirm");
  p.press("skip");
  assert.ok(p.find(".reply2"));
  p.type(".reply2 textarea", "Keep this private draft");
  p.press("leave"); p.press("toggle", "t3:alpha");
  p.type(".reply textarea", "Just check the build");
  p.submit(".reply"); await settle();
  assert.deepEqual(p.sent().map(x => x.text), ["Just check the build"]);
  const q = await w.open({ session: p.session });
  q.press("toggle", "t3:alpha");
  assert.match(q.find(".lost")?.textContent ?? "", /Keep this private draft/);
  assert.ok(q.press("dropLost"));
  assert.ok(!q.find(".lost"));
  assert.ok(!q.find(".go-round"));
  assert.match(q.text(), /Sent/);
  assert.deepEqual(q.sent(), []);
});

test("several pending receipts keep a card locked until completion without resubmitting", async () => {
  const id = "codex:alpha", w = world({ ...A(), harness: "codex", id }), ticks = [];
  let checks = 0;
  const p = await w.open({ confirm: () => true,
    timer: (fn, ms) => ms === 2500 ? ticks.push(fn) : setTimeout(fn, ms),
    server: path => {
      if (path === "api/state") return { json: stateOf(w.sessions, { run: "one" }) };
      if (path === "api/receipt" && ++checks > 2) return { json: { result: "delivered" } };
      return { status: 202, json: { result: "pending", canStop: false } };
    },
  });
  p.press("toggle", id);
  p.type(".reply textarea", "Keep this until delivered");
  p.submit(".reply"); await settle();
  for (let n = 1; n <= 2; n++) {
    assert.equal(checks, n);
    assert.ok(!p.act("stopClient", id), "a waiting tab cannot stop another tab's client");
    assert.ok(p.find(".reply textarea").hasAttribute("readonly"));
    assert.equal(p.find(".reply textarea").value, "Keep this until delivered");
    p.submit(".reply"); ticks.shift()(); await settle();
  }
  assert.equal(p.sent().length, 1);
  assert.equal(p.find(".reply textarea").value, "");
  assert.equal(ticks.length, 0);
});

test("stopping an owned CLI client asks first, sends only its receipt key and never resends", async () => {
  const id = "claude:alpha", w = world({ ...A(), harness: "claude", id }), ticks = [];
  let accept = false, finish = false;
  const p = await w.open({ confirm: msg => !/stop/i.test(msg) || accept,
    timer: (fn, ms) => ms === 2500 ? ticks.push(fn) : setTimeout(fn, ms),
    server: path => {
      if (path === "api/state") return { json: stateOf(w.sessions, { run: "one" }) };
      if (path === "api/receipt" && finish) return { json: { result: "failed", detail: "check_thread_before_retry" } };
      return { status: 202, json: { result: "pending", canStop: true } };
    },
  });
  p.press("toggle", id);
  p.type(".reply textarea", "Private draft"); p.submit(".reply"); await settle();
  assert.equal(p.sent().length, 1);
  const stops = () => p.calls.filter(([url]) => url === "api/cancel");
  assert.ok(p.press("stopClient", id)); assert.equal(stops().length, 0);
  accept = true;
  assert.ok(p.press("stopClient", id)); await settle();
  p.press("stopClient", id);
  const [{ attempt, rev, run }] = p.sent();
  assert.deepEqual(stops(), [["api/cancel", { id, attempt, rev, run }]]);
  finish = true; ticks.shift()(); await settle();
  assert.equal(p.sent().length, 1);
  assert.ok(!p.act("stopClient", id));
  assert.ok(p.act("cardArrived", id));
});

test("a single dropped receipt keeps the stop control and only retries the receipt", async () => {
  const id = "codex:alpha", w = world({ ...A(), harness: "codex", id }), ticks = [];
  let checks = 0;
  const p = await w.open({ confirm: () => true,
    timer: (fn, ms) => ms === 2500 ? ticks.push(fn) : setTimeout(fn, ms),
    server: path => {
      if (path === "api/state") return { json: stateOf(w.sessions, { run: "one" }) };
      if (path === "api/receipt") {
        if (++checks === 2) throw Error("socket reset");
        if (checks > 2) return { json: { result: "delivered" } };
      }
      return { status: 202, json: { result: "pending", canStop: true } };
    },
  });
  p.press("toggle", id);
  p.type(".reply textarea", "One draft"); p.submit(".reply"); await settle();
  assert.ok(p.act("stopClient", id));
  ticks.shift()(); await settle();
  assert.ok(p.act("stopClient", id));
  ticks.shift()(); await settle();
  assert.equal(checks, 3);
  assert.equal(p.sent().length, 1);
  assert.ok(!p.act("stopClient", id));
  assert.equal(p.find(".reply textarea").value, "");
});

test("a pending CLI response is checked without resending the text, even after reload", async () => {
  const id = "claude:alpha", w = world({ ...A(), harness: "claude", id }), g = gate();
  let checks = 0;
  const server = async path => {
    if (path === "api/state") return { json: stateOf(w.sessions, { run: "one" }) };
    if (path === "api/send") return { status: 202, json: { result: "pending" } };
    if (++checks === 1) { await g.wait; throw new Error("old page closed"); }
    return { json: { result: "delivered" } };
  };
  const p = await w.open({ server, confirm: () => true });
  await toReply(p, id);
  p.press("deliver"); await settle();
  assert.equal(checks, 1);
  assert.match(p.find(".over").textContent, /Sending/);
  const q = await w.open({ server, session: p.session });
  assert.equal(checks, 2);
  assert.deepEqual(q.sent(), []);
  assert.ok(!("text" in q.calls.find(([key]) => key === "api/receipt")[1]));
  assert.equal(JSON.parse(q.session.getItem("waitdeck.round"))[id].how, "sent");
  g.free(); await settle();
});

test("a CLI confirmed before a server restart is not sent on the replacement run", async () => {
  const id = "claude:alpha", w = world({ ...A(), harness: "claude", id });
  let run = "first";
  const p = await w.open({ confirm: () => true, server: path => path === "api/state"
    ? { json: stateOf(w.sessions, { run }) } : w.onSend() });
  await toReply(p, id);
  run = "replacement";
  p.press("deliver"); await settle();
  assert.equal(p.sent().length, 0);
  assert.match(p.find(".preview-out").textContent, /Yes/);
});

test("after a stop the card and the round offer the exact local copy, never another CLI launch", async () => {
  const s = { ...A(), harness: "claude", id: "claude:alpha" }, w = world(s), copied = [];
  const state = stateOf([s]);
  const p = await w.open({ confirm: () => true, clipboard: async txt => copied.push(txt),
    server: (path, body) => path === "api/state" ? { json: state } : w.onSend(body) });
  w.onSend = async () => ({ json: { result: "failed", detail: "check_thread_before_retry" } });
  await toReply(p, s.id);
  p.press("deliver"); await settle();
  p.press("leave"); p.wait(1000);
  assert.match(p.find(".card .head").textContent, /Check delivery/);
  assert.match(p.find(".sign").textContent, /Check delivery/);
  p.press("toggle", s.id);
  assert.ok(!p.act("cardAbsent"));
  assert.ok(!p.find(".reply .send"));
  assert.ok(p.press("copyHeld", s.id)); await settle();
  assert.deepEqual(copied, ["Yes"]);
  Object.assign(state.sessions[0], { resumeBlock: "check", reply: "none" });
  await p.poll();
  assert.ok(p.act("cardArrived", s.id));
  assert.ok(!p.act("cardAbsent"));
  assert.ok(p.press("round", s.id)); p.wait(1000);
  assert.match(p.find("#rq").textContent, /Check delivery/);
  assert.ok(p.act("arrived"));
  assert.ok(!p.act("absent"));
  assert.ok(p.press("copyHeld", s.id)); await settle();
  assert.deepEqual(copied, ["Yes", "Yes"]);
  assert.equal(p.find(".q textarea").value, "Yes");
  assert.ok(!p.act("deliver") && !p.act("startYes") && !p.act("terminal"));
  p.key("Enter", { ctrlKey: true }); await settle();
  assert.equal(p.sent().length, 1);
  state.sessions[0].rev = "different-held-turn";
  await p.poll();
  assert.ok(!p.act("arrived"));
  assert.ok(!p.act("copyHeld"), "do not offer the previous text alongside a different held turn");
  assert.deepEqual(copied, ["Yes", "Yes"]);
});

test("a dropped CLI request never offers to start another turn automatically", async () => {
  const id = "codex:alpha", w = world({ ...A(), harness: "codex", id });
  const p = await w.open({ confirm: () => true });
  w.onSend = async () => { throw new Error("offline"); };
  await toReply(p, id);
  p.press("deliver"); await settle();
  p.press("leave"); p.press("round", id); p.wait(1000);
  p.key("Enter", { ctrlKey: true }); await settle();
  assert.equal(p.sent().length, 1);
  assert.equal(p.act("deliver"), undefined);
});

test("a slow CLI failure keeps the reply and never auto-retries", async () => {
  const id = "claude:alpha", w = world({ ...A(), harness: "claude", id }), g = gate();
  const p = await w.open({ confirm: () => true });
  w.onSend = async () => { await g.wait; return { json: { result: "failed", detail: "check_thread_before_retry" } }; };
  await toReply(p, id);
  p.press("deliver"); await settle();
  assert.match(p.find(".over").textContent, /Sending/);
  assert.doesNotMatch(p.text(), /1 reply sent/i);
  g.free(); await settle();
  assert.match(p.text(), /original conversation|original chat/i);
  assert.doesNotMatch(p.find(".over").textContent, /left for later|Not sent/i);
  p.press("leave"); p.press("round", id);
  assert.equal(p.find(".q textarea").value, "Yes");
  assert.equal(p.act("deliver"), undefined);
  assert.equal(p.sent().length, 1);
});

test("reloading during a CLI turn asks for a receipt without sending the reply again", async () => {
  const id = "codex:alpha", w = world({ ...A(), harness: "codex", id }), g = gate();
  const server = async (path, body) => {
    if (path === "api/state") return { json: stateOf(w.sessions, { run: "one" }) };
    if (path === "api/send") { await g.wait; throw new Error("old page closed"); }
    return { json: { result: "delivered" } };
  };
  const p = await w.open({ server, confirm: () => true });
  await toReply(p, id);
  p.press("deliver"); await settle();
  const q = await w.open({ server, session: p.session });
  assert.deepEqual(q.sent(), []);
  assert.deepEqual(q.calls.filter(([path]) => path === "api/receipt"), [["api/receipt", {
    id, rev: p.sent()[0].rev, run: "one", attempt: p.sent()[0].attempt,
  }]]);
  assert.equal(JSON.parse(q.session.getItem("waitdeck.round"))[id].how, "sent");
  g.free(); await settle();
});

test("two long CLI turns can finish out of order without spending a newer question", async () => {
  const a = { ...A(), harness: "claude", id: "claude:alpha" }, b = { ...B(), harness: "codex", id: "codex:beta" };
  const w = world(a, b), first = gate(), second = gate();
  const p = await w.open({ confirm: () => true });
  w.onSend = async ({ id }) => { await (id === a.id ? first : second).wait; return { json: { result: "delivered" } }; };
  await toReply(p, a.id);
  p.press("deliver"); await settle();
  p.press("pick", "no"); p.wait(1000);
  p.press("deliver"); await settle();
  assert.deepEqual(p.sent().map(t => t.id), [a.id, b.id]);
  second.free(); await settle();
  assert.match(p.find(".over").textContent, /Sending/);
  assert.match(p.find(".over").textContent, /1 reply sent/);
  w.sessions = [{ ...a, lastText: "Ready. Should I send invoices?" }, b];
  await p.poll();
  first.free(); await settle();
  p.press("leave");
  assert.match(p.find(".sign")?.textContent ?? "", /send invoices/);
  assert.equal(p.sent().length, 2);
});

test("a negative receipt keeps this tab's draft without asking whether it arrived", async () => {
  const s = { ...A(), harness: "claude", id: "claude:alpha" };
  const w = world(s), state = stateOf([s], { run: "one" });
  for (const fail of [{ status: 404, json: { error: "unknown_session" } },
    { status: 409, json: { error: "changed", detail: "not_sent" } },
    { json: { result: "failed", detail: "send_failed" } }]) {
    const session = storage(), rev = state.sessions[0].rev;
    session.setItem("waitdeck.drafts", JSON.stringify({ [s.id]: { text: "Other tab", rev } }));
    session.setItem("waitdeck.attempts", JSON.stringify({ [s.id]: { n: "other", text: "Other tab", cli: true, run: "one", rev, doubt: "retry" } }));
    const p = await w.open({ session, server: path => path === "api/state" ? { json: state } : fail });
    p.press("toggle", s.id);
    assert.equal(p.find(".reply textarea").value, "Other tab");
    assert.ok(!p.act("cardArrived"));
    assert.ok(!p.find(".reply textarea").hasAttribute("readonly"));
    assert.deepEqual(p.sent(), []);
  }
});

test("a draft stays visible when a CLI chat opens elsewhere and is no longer writable", async () => {
  const s = { ...A(), id: "claude:alpha", harness: "claude" }, w = world(s), p = await w.open();
  p.press("toggle", s.id);
  p.type(".reply textarea", "Keep this");
  w.sessions = [{ ...s, reply: "none", state: "working" }];
  await p.poll();
  assert.equal(p.find(".reply textarea").value, "Keep this");
  assert.equal(p.find(".reply .send"), null);
  p.submit(".reply"); await settle();
  assert.deepEqual(p.sent(), []);
});

test("copying and sending never overlap", async () => {
  const w = world(A(), B()), g = gate(), p = await w.open({ clipboard: () => g.wait });
  await toReply(p, "t3:alpha");
  p.press("copy");
  assert.equal(p.press("deliver"), false);
  p.key("Enter", { ctrlKey: true });
  g.free(); await settle();
  assert.equal(p.sent().length, 0);
  assert.equal(JSON.parse(p.session.getItem("waitdeck.round"))["t3:beta"]?.how, undefined);
  assert.equal(JSON.parse(p.session.getItem("waitdeck.round"))["t3:alpha"].how, "copied");
});

test("the reply carries the moment it answers, and a refusal is not a send", async () => {
  const w = world(A()), p = await w.open();
  await toReply(p, "t3:alpha");
  w.onSend = async () => { w.sessions = [{ ...A(), state: "working" }]; return { status: 409, json: { error: "changed" } }; };
  p.press("deliver"); await settle();
  assert.equal(p.sent()[0].rev, stateOf([A()]).sessions[0].rev);
  assert.match(p.text(), /Not sent: the session has just changed/);
  assert.match(p.text(), /working again/);
  assert.equal(p.act("deliver"), undefined);
});

test("an answer lost on the way is asked again with the same number and the same text", async () => {
  for (const lost of [() => ({ status: 200 }), () => { throw new Error("dropped"); }]) {
    const w = world(A()), p = await w.open();
    await toReply(p, "t3:alpha");
    w.onSend = async () => lost();
    p.press("deliver"); await settle();
    assert.equal(p.type(".q textarea", "something else"), false, "the text is frozen while in doubt");
    w.onSend = async () => ({ json: { result: "delivered", detail: null } });
    w.sessions = [{ ...A(), state: "working" }]; await p.poll(); // it did arrive, and the agent is on it
    p.press("deliver"); await settle();
    const [one, two] = p.sent();
    assert.deepEqual(two, one);
    assert.match(p.text(), /Sent to “alpha”/);
  }
});

test("a reload in the middle of a send leaves it in doubt, not forgotten", async () => {
  const w = world(A()), session = storage(), p = await w.open({ session });
  await toReply(p, "t3:alpha");
  w.onSend = () => new Promise(() => {});
  p.press("deliver"); await settle();
  const again = await w.open({ session });
  w.onSend = async () => ({ json: { result: "delivered", detail: null } });
  again.press("round", "t3:alpha"); again.wait(1000);
  again.press("deliver"); await settle();
  assert.equal(again.sent()[0].attempt, p.sent()[0].attempt);
});

test("when only the person can tell, nothing goes out again until they say it did not arrive", async () => {
  for (const answer of [{ json: { result: "failed", detail: "check_thread_before_retry" } }, { status: 409, json: { error: "attempt_reused" } }]) {
    const w = world(A()), p = await w.open();
    await toReply(p, "t3:alpha");
    w.onSend = async () => answer;
    p.press("deliver"); await settle();
    assert.match(p.text(), /may or may not have arrived/);
    assert.equal(p.press("deliver"), false);
    p.key("Enter", { ctrlKey: true }); await settle();
    assert.equal(p.sent().length, 1);
    p.press("absent"); p.wait(1000);
    p.press("deliver"); await settle();
    assert.equal(p.sent().length, 2);
    assert.notEqual(p.sent()[1].attempt, p.sent()[0].attempt);
  }
});

test("the box of a card keeps the same promise", async () => {
  const w = world(A()), p = await w.open();
  p.press("toggle", "t3:alpha");
  p.type(".reply textarea", "yes");
  w.onSend = async () => { throw new Error("dropped"); };
  p.submit(".reply"); await settle();
  assert.equal(p.type(".reply textarea", "yes!"), false);
  p.submit(".reply"); await settle();
  assert.equal(p.sent().length, 2);
  assert.deepEqual(p.sent()[1], p.sent()[0]);
  assert.ok(p.sent()[0].rev);
  p.press("cardAbsent");
  assert.ok(p.type(".reply textarea", "yes!"));
  p.submit(".reply"); await settle();
  assert.notEqual(p.sent()[2].attempt, p.sent()[0].attempt);
});

test("a double click, or a double tap, sends one reply and not the next one too", async () => {
  const w = world(A(), B()), p = await w.open();
  p.press("round", "t3:beta");
  p.press("pick", "yes");
  p.press("jump", "1");
  p.press("pick", "yes");
  p.press("leave"); // both agents have a reply ready
  p.press("round", "t3:alpha"); p.wait(1000);
  assert.ok(p.press("deliver")); await settle();
  assert.match(p.find(".q").textContent, /beta/);
  p.press("deliver", undefined, 2); await settle();
  p.press("deliver", undefined, 1); await settle(); // a touch screen may count each tap as the first
  assert.deepEqual(p.sent().map((s) => s.id), ["t3:alpha"]);
  p.wait(1000);
  p.press("deliver"); await settle();
  assert.deepEqual(p.sent().map((s) => s.id), ["t3:alpha", "t3:beta"]);
});

test("what is written survives a reload, in the demo too", async () => {
  const s = make("alpha", "Ready. What name do you want?");
  for (const demo of [undefined, stateOf([s], { demo: true, repliesEnabled: false })]) {
    const w = world(s), session = storage(), p = await w.open({ session, demo });
    p.press("round", "t3:alpha"); p.type(".q textarea", "call it Lumen");
    const again = await w.open({ session, demo });
    again.press("round", "t3:alpha");
    assert.equal(again.find(".q textarea").value, "call it Lumen");
  }
});

test("if the browser will not keep it, the page says so", async () => {
  const w = world(make("alpha", "Ready. What name do you want?")), p = await w.open({ session: storage(60) });
  p.press("round", "t3:alpha");
  assert.doesNotMatch(p.text(), /will not keep/);
  p.type(".q textarea", "x".repeat(80));
  assert.match(p.text(), /will not keep what you write/);
});

test("broken storage does not blank the page", async () => {
  const session = storage();
  for (const k of ["drafts", "round", "attempts"]) session.setItem(`waitdeck.${k}`, "{oops");
  assert.match((await world(A()).open({ session })).text(), /alpha/);
});

test("a reply edited by hand survives a change of language, of answer and of question", async () => {
  const mine = "Yes, only to staging";
  const w = world(make("alpha", "1. Should I deploy?\n2. Should I notify?")), p = await w.open();
  p.press("round", "t3:alpha");
  p.press("pick", "yes"); p.press("confirm");
  p.press("pick", "no"); p.press("confirm");
  assert.ok(p.find(".reply2"));
  p.type(".q textarea", mine); p.press("leave");
  p.type("[data-act=lang]", "es"); p.press("round", "t3:alpha");
  assert.equal(p.find(".q textarea").value, mine);
  p.press("back"); p.press("back"); p.press("pick", "no"); p.press("confirm"); p.press("confirm"); p.wait(1000);
  assert.equal(p.find(".q textarea").value, "1. Should I deploy: No\n2. Should I notify: No");
  assert.ok(p.press("mine"));
  assert.equal(p.find(".q textarea").value, mine);

  w.sessions = [make("alpha", "Fixed a typo.\n\n1. Should I deploy?\n2. Should I notify?", { turns: [{ asked: "x", startedAt: iso(3), endedAt: iso(2), state: "done", answer: "" }] })]; await p.poll();
  assert.ok(p.press("resync"));
  assert.ok(p.find(".q") && !p.find(".reply2"), "the question has to be confirmed again");
  p.wait(1000); p.press("confirm"); p.press("confirm"); p.wait(1000);
  assert.ok(p.press("mine"));
  assert.equal(p.find(".q textarea").value, mine);
});

test("the box always shows exactly what would go out", async () => {
  const w = world(A()), p = await w.open();
  await toReply(p, "t3:alpha");
  const shown = () => p.find(".reply2 textarea")?.value ?? p.find(".preview-out")?.textContent.replace(/^→\s*/, "");
  assert.equal(shown(), "Yes");
  w.onSend = async () => ({ json: { result: "failed", detail: "check_thread_before_retry" } });
  p.press("deliver"); await settle();
  p.press("back"); p.press("pick", "no"); p.press("confirm"); p.wait(1000);
  assert.equal(shown(), "Yes", "frozen while in doubt");
  p.press("absent"); p.wait(1000);
  const last = shown();
  p.press("deliver"); await settle();
  assert.equal(last, "No");
  assert.equal(p.sent().at(-1).text, last);
});

test("Enter that belongs to an input method, or is held down, sends nothing", async () => {
  const w = world(A()), p = await w.open();
  await toReply(p, "t3:alpha");
  p.find(".q textarea").focus();
  p.key("Enter", { ctrlKey: true, isComposing: true });
  p.key("Enter", { ctrlKey: true, keyCode: 229 }); await settle();
  assert.equal(p.sent().length, 0);
  assert.equal(p.key("Enter", { repeat: true }).prevented, false); // it still writes new lines

  w.onSend = async () => { throw new Error("dropped"); };
  p.act("deliver").focus();
  p.key("Enter"); await settle();
  assert.equal(p.sent().length, 1);
  p.key("Enter", { repeat: true }); await settle();
  p.act("deliver").focus();
  p.key("Enter", { repeat: true }); await settle();
  assert.equal(p.sent().length, 1);
});

const answers = (json) => async () => ({ json: { detail: null, ...json } });

test("a draft written to an answer that has changed waits for the person to look", async () => {
  const w = world(A()), session = storage(), p = await w.open({ session });
  p.press("toggle", "t3:alpha");
  p.type(".reply textarea", "yes");
  w.sessions = [make("alpha", "Should I delete production?")]; await p.poll();
  const again = await w.open({ session }); // nor does a reload forget it
  for (const page of [p, again]) {
    if (!page.find(".reply")) page.press("toggle", "t3:alpha");
    page.submit(".reply"); page.submit(".reply"); await settle();
    assert.equal(page.sent().length, 0);
    assert.match(page.text(), /has just changed/);
    assert.equal(page.find(".reply textarea").value, "yes");
  }
  p.wait(1500);
  p.submit(".reply"); await settle();
  assert.equal(p.sent()[0].rev, stateOf(w.sessions).sessions[0].rev);
});

test("reviewing an old draft cannot authorise it after reload, timeout or a change of action", async () => {
  for (const [action, lapse] of [["send", "reload"], ["send", "timeout"], ["terminal", "reload"], ["terminal", "send"], ["send", "terminal"]]) {
    const cli = action === "terminal" || lapse === "terminal";
    const s = cli ? { ...A(), harness: "claude", id: "claude:alpha" } : A();
    const w = world(s), session = storage();
    const open = async () => {
      const p = await w.open({ session, confirm: () => true, server: path => path === "api/state" ?
        { json: { ...stateOf(w.sessions, { run: "fixed" }), terminalEnabled: cli } } : { json: { result: "delivered" } } });
      p.press("toggle", s.id);
      return p;
    };
    const click = async (p, what) => {
      if (what === "terminal") p.press("terminal"); else p.submit(".reply");
      await settle();
    };
    const count = p => p.calls.filter(([path]) => path !== "api/state").length;
    let p = await open();
    p.type(".reply textarea", "Keep the old time");
    const original = session.getItem("waitdeck.drafts");
    w.sessions = [{ ...s, lastText: "Should I change the date too?" }];
    await p.poll();
    await click(p, action);
    assert.equal(count(p), 0);
    if (lapse === "reload") p = await open();
    p.wait(lapse === "timeout" ? 300_000 : 1500);
    const next = ["send", "terminal"].includes(lapse) ? lapse : action;
    await click(p, next);
    assert.equal(count(p), 0, action + " / " + lapse);
    assert.equal(session.getItem("waitdeck.drafts"), original);
    assert.equal(p.find(".reply textarea").value, "Keep the old time");
    p.wait(1200);
    await click(p, next);
    assert.equal(count(p), 1);
  }
});

test("a draft stays readable on a T3 card if its reply permission is withdrawn", async () => {
  const w = world(A()), p = await w.open();
  p.press("toggle", "t3:alpha"); p.type(".reply textarea", "Only my draft");
  w.sessions = [{ ...A(), reply: "none" }];
  await p.poll();
  assert.equal(p.find(".where textarea")?.value, "Only my draft");
  assert.equal(p.find(".where textarea").hasAttribute("readonly"), true);
  assert.equal(p.find(".send"), null);
  assert.deepEqual(p.sent(), []);
});

test("asking again about a try keeps the moment it was written for", async () => {
  const w = world(A()), p = await w.open();
  p.press("toggle", "t3:alpha");
  p.type(".reply textarea", "yes");
  w.onSend = async () => { throw new Error("dropped"); };
  p.submit(".reply"); await settle();
  w.sessions = [make("alpha", "Should I delete production?")]; await p.poll();
  p.submit(".reply"); await settle();
  assert.equal(p.sent().length, 2);
  assert.deepEqual(p.sent()[1], p.sent()[0]);
});

test("a server that has started again cannot settle a try of the one before", async () => {
  const w = world(A()), p = await openPage({ server: (path, body) => (path === "api/state" ? { json: stateOf(w.sessions, { run: w.run }) } : w.onSend(body)) });
  w.run = "one"; await settle(); await p.poll();
  p.press("toggle", "t3:alpha");
  p.type(".reply textarea", "yes");
  w.onSend = async () => { throw new Error("dropped"); };
  p.submit(".reply"); await settle();
  w.run = "two"; w.onSend = answers({ result: "delivered" }); await p.poll();
  p.submit(".reply"); await settle();
  assert.equal(p.sent().length, 1);
  p.press("cardAbsent"); p.submit(".reply"); await settle();
  assert.equal(p.sent().length, 2);
});

test("a try that cannot be noted down does not go out", async () => {
  const w = world(A()), p = await w.open({ session: storage(60) });
  p.press("toggle", "t3:alpha");
  p.type(".reply textarea", "yes");
  p.submit(".reply"); await settle();
  assert.equal(p.sent().length, 0);
  assert.equal(p.find(".reply textarea").value, "yes");
  assert.ok(p.find("[role=alert]"));
});

test("an answer whose question is gone is still there to read", async () => {
  const w = world(make("alpha", "Which city?")), session = storage(), p = await w.open({ session });
  p.press("round", "t3:alpha");
  p.type(".q textarea", "Valencia");
  w.sessions = [make("alpha", "Which city should I pick?")]; await p.poll();
  p.press("resync");
  assert.match(p.find(".lost").textContent, /Which city\?.*Valencia/);
  const again = await w.open({ session });
  again.press("round", "t3:alpha");
  assert.match(again.find(".lost").textContent, /Valencia/);
  again.press("dropLost");
  assert.equal(again.find(".lost"), null);
});

test("a try in doubt is settled before anything else goes to the same agent, even if it asks something new", async () => {
  for (const how of ["resync", "round"]) {
    const w = world(A()), session = storage(), p = await w.open({ session });
    await toReply(p, "t3:alpha");
    w.onSend = async () => { throw new Error("dropped"); };
    p.press("deliver"); await settle();
    w.sessions = [make("alpha", "Deployed. Should I delete the old alpha?")]; await p.poll();
    assert.ok(!p.act("resync"), "first, what became of the one before");
    const q = how === "resync" ? p : await w.open({ session });
    if (how === "round") { q.press("round", "t3:alpha"); q.wait(1000); }
    assert.match(q.text(), /may or may not have arrived/);
    assert.equal(q.find(".reply2 textarea").value, "Yes");
    w.onSend = answers({ result: "delivered" });
    q.press("deliver"); await settle();
    assert.deepEqual(q.sent().at(-1), p.sent()[0], "the same try, not a second message");
    if (how === "resync") continue;
    assert.match(q.find(".q").textContent, /delete the old alpha/, "and only then, what it asks now");
    q.press("pick", "no"); q.wait(1000);
    q.press("deliver"); await settle();
    assert.notEqual(q.sent().at(-1).attempt, p.sent()[0].attempt);
    assert.equal(q.sent().at(-1).rev, stateOf(w.sessions).sessions[0].rev);
  }
});

test("the card and the round share one try: what is in doubt in one is in doubt in the other", async () => {
  const drop = async () => { throw new Error("dropped"); };
  { // round first, then the card
    const w = world(A()), session = storage(), p = await w.open({ session });
    await toReply(p, "t3:alpha");
    w.onSend = drop;
    p.press("deliver"); await settle();
    const q = await w.open({ session });
    q.press("toggle", "t3:alpha");
    assert.equal(q.find(".reply textarea").value, "Yes");
    assert.equal(q.type(".reply textarea", "Yes, do it"), false);
    w.onSend = answers({ result: "delivered" });
    q.submit(".reply"); await settle();
    assert.deepEqual(q.sent()[0], p.sent()[0]);
    assert.equal(q.find(".reply textarea").value, "");
    assert.equal(JSON.parse(session.getItem("waitdeck.round"))["t3:alpha"].how, "sent");
  }
  { // card first, then the round, which had an answer of its own
    const w = world(A()), session = storage(), p = await w.open({ session });
    await toReply(p, "t3:alpha", "no");
    p.press("leave");
    p.press("toggle", "t3:alpha"); p.type(".reply textarea", "maybe");
    w.onSend = drop;
    p.submit(".reply"); await settle();
    p.press("round", "t3:alpha"); p.wait(1000);
    assert.equal(p.find(".reply2 textarea").value, "maybe");
    w.onSend = answers({ result: "delivered" });
    p.press("deliver"); await settle();
    assert.equal(p.sent().length, 2);
    assert.deepEqual(p.sent()[1], p.sent()[0]);
    assert.match(p.find(".preview-out").textContent, /No/, "what the round had is still there");
    assert.equal(JSON.parse(session.getItem("waitdeck.drafts"))["t3:alpha"], undefined);
  }
});

test("a server that starts again between the press and the last look settles nothing", async () => {
  let run = "one";
  const w = world(A()), p = openPage({ server: (path, body) => (path === "api/state" ? { json: stateOf(w.sessions, { run }) } : w.onSend(body)) });
  await settle();
  await toReply(p, "t3:alpha");
  w.onSend = async () => { throw new Error("dropped"); };
  p.press("deliver"); await settle();
  assert.equal(p.sent()[0].run, "one", "the server can tell too");
  run = "two"; w.onSend = answers({ result: "delivered" });
  p.press("deliver"); await settle();
  assert.equal(p.sent().length, 1);
  assert.ok(p.act("absent")); assert.ok(!p.act("deliver"));
});

test("a draft never loses the moment it was written for", async () => {
  for (const limit of [24, 60, Infinity]) {
    const w = world(A()), small = storage(limit), p = await w.open({ session: small });
    p.press("toggle", "t3:alpha"); p.type(".reply textarea", "Yes");
    w.sessions = [make("alpha", "Should I delete production?")];
    const session = storage(); for (const [k, v] of small.map) session.setItem(k, v);
    const q = await w.open({ session });
    q.press("toggle", "t3:alpha"); q.submit(".reply"); await settle();
    assert.equal(q.sent().length, 0);
  }
});

test("answers without a question stay until the person discards them, whatever happens next", async () => {
  const w = world(make("alpha", "Which city?")), session = storage(), p = await w.open({ session });
  p.press("round", "t3:alpha"); p.type(".q textarea", "Valencia");
  w.sessions = [A()]; await p.poll(); p.press("resync");
  p.press("pick", "yes"); p.wait(1000);
  p.press("deliver"); await settle();
  w.sessions = [make("alpha", "Which country?")]; await p.poll(); p.press("leave");
  p.press("round", "t3:alpha"); p.type(".q textarea", "Spain");
  assert.match(p.find(".lost").textContent, /Valencia/);
  p.press("leave");
  w.sessions = [make("alpha", "All done.")]; await p.poll();
  if (!p.find(".reply")) p.press("toggle", "t3:alpha");
  assert.match(p.find(".lost").textContent, /Valencia.*Spain/);
  p.press("dropLost", "t3:alpha");
  assert.ok(!p.find(".lost"));
  assert.ok(!session.getItem("waitdeck.round").includes("Valencia"));
});

test("in German the round speaks German, J answers yes, and the reply still speaks the agent's language", async () => {
  const w = world(A()), p = await w.open({ lang: "de" });
  assert.match(p.text(), /1 Frage · 1 Thread/);
  p.press("round", "t3:alpha"); p.key("j"); p.wait(1000);
  assert.match(p.find(".preview-out").textContent, /Yes/);
});

test("of two languages chosen in a row the last one stays, whatever order their words arrive in", async () => {
  const p = await world(A()).open(), said = () => p.doc.documentElement.getAttribute("lang") ?? p.doc.documentElement.lang;
  p.type("[data-act=lang]", "de"); p.type("[data-act=lang]", "es"); p.arrive("de");
  assert.equal(said(), "es");
  p.type("[data-act=lang]", "fr"); p.type("[data-act=lang]", "pl"); p.arrive("pl"); p.arrive("fr", false);
  assert.equal(said(), "pl");
});

test("a language chosen in another tab changes the words and nothing of what was written", async () => {
  const p = await world(make("alpha", "What name do you want?")).open();
  p.press("round", "t3:alpha"); p.type(".q textarea", "Valencia");
  p.elsewhere("de"); p.arrive("de");
  assert.equal(p.doc.documentElement.lang, "de");
  assert.equal(p.find(".q textarea").value, "Valencia");
});

test("with no sessions yet the language can still be chosen", async () => {
  const w = world(A()); w.sessions = [];
  const p = await w.open();
  p.type("[data-act=lang]", "es");
  assert.match(p.text(), /Aún no hay sesiones|sesiones/);
});

test("when the agent has moved on, Ctrl+Enter copies, as the button and the hint say", async () => {
  const copied = [], w = world(A()), p = await w.open({ clipboard: async (t) => { copied.push(t); } });
  await toReply(p, "t3:alpha");
  assert.match(p.find(".shortcuts").textContent, /Ctrl Enter Send/);
  w.sessions = [make("alpha", "Should I delete production?")]; await p.poll(); p.wait(1000);
  assert.doesNotMatch(p.find(".shortcuts").textContent, /Send/);
  p.key("Enter", { ctrlKey: true }); await settle();
  assert.deepEqual(copied, ["Yes"]);
  assert.equal(p.sent().length, 0);
});

test("the chosen project keeps its place in the list when its last session goes", async () => {
  const w = world({ ...A(), project: "one" }, { ...B(), project: "two" }), p = await w.open();
  p.type("[data-act=project]", "one");
  w.sessions = [{ ...B(), project: "two" }]; await p.poll();
  assert.ok(p.find("[data-act=project]"), "there is a way back");
});

test("a send in doubt that can no longer be asked about is not copied and passed over by Ctrl+Enter", async () => {
  for (const answer of [async () => ({ json: { result: "failed", detail: "check_thread_before_retry" } }), async () => { throw new Error("dropped"); }]) for (const after of [[], [{ ...A(), closed: true, reply: "none" }, B()]]) {
    const copied = [], w = world(A()), p = await w.open({ clipboard: async (t) => { copied.push(t); } });
    await toReply(p, "t3:alpha");
    w.onSend = answer;
    p.press("deliver"); await settle();
    w.sessions = after;
    await p.poll(); p.wait(1000);
    p.key("Enter", { ctrlKey: true }); await settle();
    assert.deepEqual(copied, []);
    assert.equal(p.sent().length, 1);
    assert.match(p.text(), /may or may not have arrived/);
  }
});

test("a try that never got to the server stops being in doubt when that server says so", async () => {
  const w = world(A()), p = await w.open();
  await toReply(p, "t3:alpha");
  w.onSend = async () => { throw new Error("dropped"); };
  p.press("deliver"); await settle();
  assert.match(p.text(), /may or may not have arrived/);
  w.sessions = [make("alpha", "Wait. Should I delete production?")]; await p.poll();
  w.onSend = async () => ({ status: 409, json: { error: "changed" } }); // another server, which knows nothing of that try
  p.press("deliver"); await settle();
  assert.match(p.text(), /may or may not have arrived/);
  assert.ok(!p.act("resync"));
});

test("the same server turning a try away settles that it was not sent", async () => {
  const w = world(A()), open = w.server;
  w.server = (path, body) => (path === "api/state" ? { json: { ...stateOf(w.sessions), run: "one" } } : open(path, body));
  const p = openPage({ server: (path, body) => w.server(path, body) }); await settle();
  await toReply(p, "t3:alpha");
  w.onSend = async () => { throw new Error("dropped"); };
  p.press("deliver"); await settle();
  w.sessions = [make("alpha", "Wait. Should I delete production?")]; await p.poll();
  w.onSend = async () => ({ status: 409, json: { error: "changed", detail: "not_sent" } });
  p.press("deliver"); await settle();
  assert.match(p.text(), /Not sent: the session has just changed/);
  assert.equal(p.act("deliver"), undefined, "the old answer does not go to the new question");
  assert.ok(p.press("resync"));
  assert.match(p.find(".q").textContent, /delete production/);
});

test("what was written in a skipped question outlives the reply to the others", async () => {
  for (const next of ["Which country?", "All done."]) {
    const w = world(make("alpha", "Which city?\n\nShould I deploy?")), p = await w.open();
    p.press("round", "t3:alpha");
    p.type(".q textarea", "Valencia"); p.press("skip");
    p.press("pick", "yes"); p.press("confirm"); p.wait(1000);
    p.press("deliver"); await settle();
    assert.doesNotMatch(p.sent()[0].text, /Valencia/);
    p.press("leave");
    w.sessions = [make("alpha", next)]; await p.poll();
    if (next === "All done.") { if (!p.find(".reply")) p.press("toggle", "t3:alpha"); } else p.press("round", "t3:alpha");
    assert.match(p.find(".lost").textContent, /Valencia/);
    assert.doesNotMatch(p.find(".lost").textContent, /deploy/, "what was sent is not brought back");
  }
});

test("the person who says it did not arrive tells the server which try it was", async () => {
  const w = world(A()), p = await w.open();
  await toReply(p, "t3:alpha");
  w.onSend = async () => ({ json: { result: "failed", detail: "check_thread_before_retry" } });
  p.press("deliver"); await settle();
  p.press("absent"); p.wait(1000);
  p.press("deliver"); await settle();
  assert.equal(p.sent()[1].over, p.sent()[0].attempt);
});

// The real server: the page reloads while the first send is still going out, and its answer is lost with the old page.
test("absence declared while the first try is still going out does not let it be sent twice", async (t) => {
  for (const from of ["round", "card"]) {
    const home = mkdtempSync(join(tmpdir(), "wd-lost-")), sent = [], held = gate(), session = storage();
    const s = { ...A(), reply: "now" };
    const adapter = { id: s.harness, name: "T3 Code", detect: async () => ({ found: true }), list: async () => [s],
      send: async (_, id, text) => { sent.push(text); if (sent.length > 1) return { result: "delivered" }; await held.wait; return { result: "failed", detail: "check_thread_before_retry" }; } };
    const deck = createWaitdeck({ adapters: [adapter], env: { home, now: Date.now }, allowReplies: true }), url = await deck.listen(0);
    t.after(() => { held.free(); deck.server.close(); deck.server.closeAllConnections(); rmSync(home, { recursive: true, force: true }); });
    let posts = 0, answered = 0;
    const server = async (path, data) => {
      const first = data && !posts++;
      const r = await fetch(url + path, { method: data ? "POST" : "GET", headers: { Origin: url.slice(0, -1), Authorization: `Bearer ${deck.token}`, "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const json = await r.json();
      if (data) answered++;
      return first ? new Promise(() => {}) : { status: r.status, json };
    };
    const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await delay(5); assert.ok(ok(), from); };
    const open = async () => { const p = openPage({ server, session }); await until(() => p.act("toggle", s.id)); return p; };
    const [absent, send] = from === "round" ? ["absent", (p) => p.press("deliver")] : ["cardAbsent", (p) => p.submit("form.reply")];
    const start = async (p) => {
      if (from === "round") await toReply(p, s.id);
      else { if (!p.find("form.reply")) p.press("toggle", s.id); p.type("form.reply textarea", "Yes"); }
    };
    const p = await open(); await start(p); send(p); await until(() => sent.length === 1);
    const q = await open();
    if (from === "round") { q.press("round", s.id); q.wait(1000); } else if (!q.find("form.reply")) q.press("toggle", s.id);
    assert.ok(q.press(absent, from === "round" ? undefined : s.id), from);
    q.wait(1000);
    if (from === "round" && !q.act("deliver")) { q.press("pick", "yes"); q.wait(1000); }
    else if (from === "round" && q.act("deliver").hasAttribute("disabled")) { q.press("pick", "yes"); q.wait(1000); }
    if (from === "card") q.type("form.reply textarea", "Yes");
    send(q); await until(() => q.sent().length === 1);
    held.free(); await until(() => answered === 2 && q.act(absent, from === "round" ? undefined : s.id));
    assert.equal(sent.length, 1, from);
    assert.equal(q.sent()[0].over, undefined);
    // Looked again, now that the doubt is the server's last word: this one goes out.
    q.press(absent, from === "round" ? undefined : s.id); q.wait(1000);
    send(q); await until(() => sent.length === 2);
    await until(() => answered === 3);
    assert.equal(q.sent()[1].over, q.sent()[0].attempt);
  }
});

test("saying that the reply of another tab arrived does not spend what was written in this one", async () => {
  const w = world(A()), p = await w.open();
  await toReply(p, "t3:alpha");
  const mine = "Yes";
  w.onSend = async () => ({ json: { result: "failed", detail: "check_thread_before_retry", text: "Something else" } });
  p.press("deliver"); await settle();
  assert.equal(p.find(".q textarea").value, "Something else");
  p.press("arrived"); await settle(); p.wait(1000);
  assert.match(p.text(), /alpha/);
  w.onSend = async () => ({ json: { result: "delivered", detail: null } });
  p.press("deliver"); await settle();
  assert.equal(p.sent().at(-1).text, mine);
});

test("what is added after a try in doubt is kept when the card says that one arrived", async () => {
  const w = world(make("alpha", "Which city?")), p = await w.open();
  p.press("round", "t3:alpha");
  p.type(".q textarea", "Valencia"); p.wait(1000);
  w.onSend = async () => ({ json: { result: "failed", detail: "check_thread_before_retry" } });
  p.press("deliver"); await settle();
  p.press("back"); p.type(".q textarea", "Valencia, only for tests"); p.press("leave");
  if (!p.find(".reply")) p.press("toggle", "t3:alpha");
  p.press("cardArrived", "t3:alpha"); await settle();
  w.sessions = [make("alpha", "All done.")]; await p.poll();
  if (!p.find(".reply")) p.press("toggle", "t3:alpha");
  assert.match(p.find(".lost").textContent, /only for tests/);
});

// The state keeps the start of a long answer: here that is all code, which says no language.
test("a question after a long block of code is answered in its own language, not in the page's", async () => {
  const w = world(make("alpha", "```\n" + "Build succeeded.\n".repeat(1200) + "```\n\nEl cambio elimina todos los datos. ¿Lo aplico?")), p = await w.open();
  await toReply(p, "t3:alpha");
  assert.match(p.find(".preview-out").textContent, /Sí/);
  p.press("deliver"); await settle();
  assert.equal(p.sent()[0].text, "Sí");
});

test("a suggestion opens next to the original message and preserves the pick, note and focus on close", async () => {
  const p = await world(A(), B()).open();
  p.elsewhere("es");
  p.press("round", "t3:alpha");
  p.press("pick", "no");
  p.type("#ra", "Espera al lunes");
  const area = p.find("#ra");
  assert.ok(p.press("guide"));
  assert.equal(p.act("guide").getAttribute("aria-expanded"), "true");
  assert.equal(p.act("full").getAttribute("aria-expanded"), "true");
  assert.match(p.find(".whole .answer").textContent, /Ready\. Should I deploy alpha/);
  assert.match(p.find(".whole mark")?.textContent ?? "", /Should I deploy alpha/);
  assert.match(p.find(".guide textarea").value, /si digo que sí/i);
  assert.ok(p.find(".guide details .guide-fields"));
  const edit = p.find(".guide textarea");
  edit.value = "Antes comprueba los logs";
  edit.listeners.input();
  await p.poll();
  p.act("pick", "no").focus();
  p.key("Escape");
  assert.ok(!p.find(".guide") && !p.find(".whole"));
  assert.ok(p.doc.activeElement === p.act("guide"));
  assert.equal(p.act("pick", "no").getAttribute("aria-pressed"), "true");
  assert.ok(p.find("#ra") === area);
  assert.equal(area.value, "Espera al lunes");
  p.press("full");
  p.press("guide");
  assert.equal(p.find(".guide textarea").value, "Antes comprueba los logs");
  p.press("guide");
  assert.ok(p.find(".whole"), "the person had already opened the message");
  assert.deepEqual(p.sent(), []);
});

test("changing language updates an open suggestion but preserves custom wording and a stale lock", async () => {
  const s = A(), w = world(s), p = await w.open();
  p.press("round", s.id);
  p.press("guide");
  p.elsewhere("es");
  assert.match(p.find(".guide h2").textContent, /Borrador/);
  assert.match(p.find(".guide textarea").value, /si digo que sí/);
  const editor = p.find(".guide textarea");
  editor.value = "Lo reviso mañana";
  editor.listeners.input();
  editor.focus();
  p.elsewhere("en");
  assert.ok(p.doc.activeElement === p.find(".guide textarea"));
  assert.equal(p.find(".guide textarea").value, "Lo reviso mañana");
  assert.equal(p.find(".guide-actions button").textContent, "Use in reply");
  w.sessions = [{ ...s, moment: "moved" }];
  await p.poll();
  p.elsewhere("es");
  assert.equal(p.find(".guide-actions button").disabled, true);
  assert.match(p.find(".guide-warning").textContent, /hilo/);
  assert.equal(p.find(".guide textarea").value, "Lo reviso mañana");
  assert.deepEqual(p.sent(), []);
});

test("the editable guide attributes effort and reference prices without putting them in a reply", async () => {
  const p = await world({ ...A(), modelId: "gpt-5.4-mini" }).open();
  p.press("round", "t3:alpha");
  p.press("guide");
  assert.equal(p.find(".guide-plan"), null);
  const fields = p.doc.body.querySelectorAll(".guide-fields select");
  for (const [i, v] of ["large", "separate", "routine"].entries()) { fields[i].value = v; fields[i].listeners.change(); }
  const plan = () => p.find(".guide-plan").textContent;
  assert.match(plan(), /medium/);
  assert.match(plan(), /GPT-5.4 mini/);
  assert.match(plan(), /0.75 \/ 4.5/);
  assert.match(plan(), /2026-12-29/);
  assert.match(plan(), /Latency unmeasured/);
  assert.equal(p.find(".guide-plan a").referrerPolicy, "no-referrer");
  fields[2].value = "critical";
  fields[2].listeners.change();
  assert.match(plan(), /Independent reviewer/);
  assert.match(plan(), /Claude Sonnet 5.6/);
  assert.doesNotMatch(plan(), /GPT-/);
  assert.match(plan(), /Independence unverified/);
  assert.match(plan(), /high/);
  assert.doesNotMatch(p.find(".guide textarea").value, /GPT-|Claude|USD|https:|quota/);
  assert.deepEqual(p.sent(), []);
});

test("the guide refreshes author attribution without carrying a stale model into the draft", async () => {
  const session = { ...A(), modelId: "claude-sonnet-5-6", reviewModelId: "gpt-6.3-astra" };
  const w = world(session), p = await w.open();
  p.press("round", session.id);
  p.press("guide");
  const fields = p.doc.body.querySelectorAll(".guide-fields select");
  for (const [i, v] of ["small", "separate", "critical"].entries()) { fields[i].value = v; fields[i].listeners.change(); }
  const plan = () => p.find(".guide-plan").textContent;
  assert.match(plan(), /Observed family · OpenAI/);
  assert.match(plan(), /Claude Sonnet 5.6/);
  const draft = p.find(".guide textarea");
  draft.value = "Check the empty form.";
  draft.listeners.input();
  session.reviewModelId = null;
  await p.poll();
  assert.match(plan(), /Independence unverified/);
  assert.doesNotMatch(plan(), /Observed family|Astra|Sonnet|USD/);
  session.reviewModelId = "claude-sonnet-5-6";
  await p.poll();
  assert.match(plan(), /Observed family · Anthropic/);
  assert.match(plan(), /GPT-6.3 Astra/);
  assert.doesNotMatch(plan(), /Sonnet/);
  assert.equal(p.find(".guide textarea").value, "Check the empty form.");
  assert.deepEqual(p.sent(), []);
});

test("a local catalog can refresh measurements, never nominate or certify the reviewer", async () => {
  for (const modelId of ["gpt-6.3-astra", "claude-sonnet-5-6", "model-1"]) {
    const p = await world({ ...A(), modelId, effort:"high" }).open();
    p.elsewhere("es");
    p.press("round", "t3:alpha");
    p.press("guide");
    const fields = p.doc.body.querySelectorAll(".guide-fields select");
    for (const [i, v] of ["small", "separate", "critical"].entries()) { fields[i].value = v; fields[i].listeners.change(); }
    const plan = () => p.find(".guide-plan").textContent;
    const before = plan();
    assert.match(before, /Independencia no verificada/);
    if (modelId === "model-1") {
      assert.doesNotMatch(before, /Astra|Sonnet|USD|Mantén/);
      assert.equal(p.find(".guide-plan a"), null);
    } else {
      assert.match(before, modelId.startsWith("gpt") ? /Claude Sonnet 5.6/ : /GPT-6.3 Astra/);
      assert.doesNotMatch(before, modelId.startsWith("gpt") ? /Astra/ : /Claude/);
    }
    const file = p.find(".guide input");
    const load = async (version, tokens, extra = {}) => {
      const row = { modelId, harness:"t3", effort:"high", sampleSize:8, quotaImpact:null, outputTokens:tokens };
      const catalog = { schema:2, version, evaluations:[{date:version,origin:"local",
        variants:[row, {...row,modelId:"gpt-5.4-mini",outputTokens:1,...extra}]}] };
      file.files = [{size:500,text:async () => JSON.stringify(catalog)}];
      await file.listeners.change();
    };
    await load("2026-12-30", 1234);
    assert.match(p.find(".guide-proof").textContent, /1234/);
    assert.ok(p.find(".guide-proof").textContent.includes(modelId + " · high"));
    await load("2026-12-31", 2222);
    await load("2026-12-30", 9999);
    await load("2027-01-01", 9999, {independent:true});
    assert.match(p.find(".guide-proof").textContent, /2222/);
    assert.equal(plan(), before);
    assert.doesNotMatch(p.find(".guide textarea").value, /Astra|Claude|USD|1234|2222|https:/);
    assert.deepEqual(p.sent(), []);
  }
});

test("a muted conflict stays in the recommendation even when the user requests independent work", async () => {
  const live = { state: "working", edits: [{ path: "/demo/app.ts", at: iso(2) }] };
  const p = await world(make("writer", "", live), make("peer", "", live)).open();
  p.press("reveal", "t3:writer");
  p.press("guide", "t3:writer");
  assert.ok(p.find(".guide"));
  const fields = p.doc.body.querySelectorAll(".guide-fields select");
  for (const [i, v] of ["large", "separate", "routine"].entries()) { fields[i].value = v; fields[i].listeners.change(); }
  const mute = p.doc.body.querySelectorAll(".guide button").find(b => b.textContent.includes("Mute"));
  assert.ok(mute);
  mute.focus();
  mute.click();
  assert.ok(p.doc.activeElement.isConnected, "mute keeps focus on its replacement");
  assert.equal(p.find(".guide-fields").hidden, true, "scope choices cannot override an observed conflict");
  assert.match(p.find(".guide textarea").value, /Pause parallel edits/);
  assert.match(p.find(".guide").textContent, /peer/);
  assert.doesNotMatch(p.find(".guide textarea").value, /peer|app.ts/);
  assert.equal(p.find(".guide-plan"), null);
  assert.deepEqual(p.sent(), []);
});

test("the guide grounds a collision in recent edits, never a path or a filtered author's name in the draft", async () => {
  const editor = (id, mins) => make(id, "", { state: "working", edits: [{ path: "/demo/private/app.ts", at: iso(mins) }] });
  const w = world(editor("writer", 2), editor("peer", 7)), p = await w.open();
  p.press("reveal", "t3:writer"); p.press("guide", "t3:writer");
  const warning = () => p.find(".guide").textContent;
  assert.match(warning(), /app\.ts/);
  assert.match(warning(), /writer.{0,6}2 min ago/);
  assert.match(warning(), /peer.{0,6}7 min ago/);
  assert.doesNotMatch(warning(), /private|t3:peer/);
  assert.doesNotMatch(p.find(".guide textarea").value, /peer|app\.ts|private|7 min/);
  p.type("#q", "writer");
  assert.match(warning(), /1 outside the filter/);
  assert.doesNotMatch(warning(), /peer|7 min/);
  assert.deepEqual(p.sent(), []);
});

test("a conflict that appears after editing preserves the suggestion but requires a fresh decision", async () => {
  const w = world(A(), B()), p = await w.open();
  p.press("round", "t3:alpha");
  p.press("guide");
  const fields = p.doc.body.querySelectorAll(".guide-fields select");
  for (const [i, v] of ["large", "separate", "routine"].entries()) { fields[i].value = v; fields[i].listeners.change(); }
  const edit = text => { const draft = p.find(".guide textarea"); draft.value = text; draft.listeners.input(); };
  edit("Both may write");
  const helper = owner => make("helper-" + owner, "", { parentId: "t3:" + owner, state: "working",
    edits: [{ path: "/demo/app.ts", at: iso(2) }] });
  w.sessions.push(helper("alpha"), helper("beta"));
  await p.poll();
  const check = () => {
    assert.equal(p.find(".guide textarea").value, "Both may write");
    assert.match(p.find(".guide").textContent, /beta/);
    assert.equal(p.find(".guide-plan"), null);
    assert.equal(p.find(".guide-actions button").disabled, true);
  };
  check();
  p.press("guide"); p.press("guide"); check();
  edit("Only one writer. Review without edits.");
  assert.equal(p.find(".guide-actions button").disabled, false);
  p.find(".guide-actions button").click();
  assert.equal(p.find("#ra").value, "Only one writer. Review without edits.");
  assert.deepEqual(p.sent(), []);
});

test("changing writers on the same file invalidates an edited brief even with identical titles", async () => {
  const helper = (owner, at) => make("helper-" + owner, "", { parentId: "t3:" + owner, state: "working",
    edits: [{ path: "/demo/app.ts", at: iso(at) }] });
  const w = world(A(), B(), make("gamma", "", { title: "beta" }), helper("alpha", 1), helper("beta", 2));
  const p = await w.open();
  p.press("round", "t3:alpha"); p.press("guide");
  const draft = p.find(".guide textarea");
  draft.value = "Only beta may write"; draft.listeners.input();
  w.sessions[4] = helper("beta", 0);
  await p.poll();
  assert.equal(p.find(".guide-actions button").disabled, false, "times and order do not change ownership");
  w.sessions[4] = helper("gamma", 0);
  await p.poll();
  assert.equal(p.find(".guide textarea").value, draft.value);
  assert.ok(p.doc.body.querySelectorAll(".guide-actions button").slice(0, 2).every(b => b.disabled));
  p.press("guide"); p.press("guide");
  assert.equal(p.find(".guide-actions button").disabled, true);
  assert.deepEqual(p.sent(), []);
});

test("a pending helper question cannot turn into a delegation brief", async () => {
  const p = await world(A(), make("question", "", { parentId: "t3:alpha", state: "waiting_input" })).open();
  p.press("reveal", "t3:alpha");
  p.press("guide", "t3:alpha");
  assert.match(p.find(".guide-result").textContent, /pending question/i);
  assert.equal(p.find(".guide-fields").hidden, true);
  assert.equal(p.find(".guide textarea").hidden, true);
  assert.equal(p.find(".guide-actions button").disabled, true);
  assert.deepEqual(p.sent(), []);
});

test("tailoring the suggestion survives closing this question without overwriting an edit", async () => {
  const p = await world(A(), B()).open();
  p.press("round", "t3:alpha");
  p.press("guide");
  const selects = () => p.doc.body.querySelectorAll(".guide-fields select");
  const choose = (field, value) => { field.value = value; field.listeners.change(); };
  choose(selects()[1], "shared");
  assert.match(p.find(".guide textarea").value, /Pause parallel edits/);
  p.press("guide");
  p.press("guide");
  assert.equal(selects()[1].value, "shared");
  assert.match(p.find(".guide textarea").value, /Pause parallel edits/);
  const draft = p.find(".guide textarea");
  draft.value = "Just read the diff";
  draft.listeners.input();
  p.press("guide");
  p.press("guide");
  assert.equal(p.doc.body.querySelectorAll(".guide-links a").length, 2);
  choose(selects()[1], "unknown");
  assert.equal(p.find(".guide textarea").value, draft.value);
  p.press("jump", "1");
  p.press("guide");
  assert.equal(selects()[1].value, "unknown");
  assert.deepEqual(p.sent(), []);
});

test("one navigation entry per thread, with separate suggestion drafts on either side of a jump", async () => {
  const p = await world(A(), B()).open();
  p.press("round", "t3:alpha");
  assert.equal(p.doc.body.querySelectorAll("[data-act=jump]").length, 2);
  assert.equal(p.act("jump", "0").getAttribute("aria-current"), "step");
  assert.match(p.act("jump", "1").textContent, /T3 Code/);
  assert.equal(p.act("threads").getAttribute("aria-expanded"), "false");
  p.press("guide");
  const draft = p.find(".guide textarea");
  draft.value = "Only for alpha";
  draft.listeners.input();
  p.press("threads");
  assert.equal(p.act("threads").getAttribute("aria-expanded"), "true");
  p.press("jump", "1");
  assert.equal(p.act("threads").getAttribute("aria-expanded"), "false");
  assert.equal(p.act("guide").getAttribute("aria-expanded"), "false");
  assert.ok(!p.find(".guide") && !p.find(".whole"));
  p.press("guide");
  assert.notEqual(p.find(".guide textarea").value, "Only for alpha");
  assert.match(p.find(".whole").textContent, /beta/);
  p.press("jump", "0");
  p.press("guide");
  assert.equal(p.find(".guide textarea").value, "Only for alpha");
  assert.deepEqual(p.sent(), []);
});

test("advancing within one thread resets the guide and keeps the new editor attached to its question", async () => {
  const p = await world(make("two", "1. Should I deploy?\n2. Should I clear cache?")).open();
  p.press("round");
  p.press("pick", "yes");
  p.press("guide");
  p.press("confirm");
  assert.match(p.find("#rq").textContent, /clear cache/);
  assert.equal(p.act("guide").getAttribute("aria-expanded"), "false");
  assert.ok(!p.find(".guide") && !p.find(".whole"));
  p.press("full");
  assert.equal(p.find(".whole mark")?.textContent, "Should I clear cache?");
  p.press("full");
  p.press("pick", "no");
  p.press("confirm");
  const reply = p.find(".reply2 textarea");
  const complete = reply.value;
  p.press("guide");
  assert.ok(p.find(".reply2 .whole"));
  p.press("guide");
  assert.equal(p.find(".reply2 textarea").value, complete);
  assert.deepEqual(p.sent(), []);
});

test("using a suggestion must not silently erase a pick, even with no note", async () => {
  for (const pick of ["yes", "no", "0"]) {
    const s = pick === "0" ? make("alpha", "Which cache?\n- Local\n- Shared") : A();
    const prompts = [];
    const p = await world(s).open({ confirm: text => { prompts.push(text); return false; } });
    p.elsewhere("es");
    p.press("round", s.id);
    assert.ok(p.press("pick", pick));
    p.press("guide");
    const proposal = p.find(".guide textarea");
    p.find(".guide-actions button").click();
    assert.match(prompts[0] ?? "", /opción/);
    assert.equal(p.act("pick", pick).getAttribute("aria-pressed"), "true");
    assert.ok(p.find(".guide textarea") === proposal);
    assert.equal(p.find("#ra").value, "");
    assert.deepEqual(p.sent(), []);
  }
});

test("guidance for a thread with several questions covers the whole message and avoids guessing an answer", async () => {
  const s = make("alpha", "Which cache?\n- Local\n- Shared\n\nShould I deploy now?");
  const p = await world(s).open();
  p.press("toggle", s.id);
  p.press("guide", s.id);
  assert.match(p.find(".guide textarea").value, /each question/i);
  assert.doesNotMatch(p.find(".guide textarea").value, /deploy|local|shared/i);
  p.press("round", s.id);
  p.press("guide", s.id);
  assert.match(p.find(".guide textarea").value, /options/i);
  assert.deepEqual(p.sent(), []);
});

test("guide edits cannot submit, inject a question or carry a previous Yes into the answer", async () => {
  const s = make("alpha", "Ready. Should I deploy alpha?"), w = world(s);
  const p = await w.open({ confirm: () => true });
  assert.ok(p.press("round", s.id));
  p.press("pick", "yes");
  assert.ok(p.press("guide"));
  const editor = p.find(".guide textarea");
  assert.doesNotMatch(editor.value, /deploy alpha/i);
  editor.value = "Check the logs";
  editor.listeners.input();
  editor.focus();
  p.key("Enter", { ctrlKey: true });
  await p.poll();
  assert.equal(p.doc.activeElement, editor);
  assert.equal(p.find(".guide textarea").value, "Check the logs");
  p.find(".guide-actions button").click();
  assert.equal(p.find("#ra").value, "Check the logs");
  assert.deepEqual(p.sent(), []);
  assert.equal(p.find(".preview-out"), null, "previous Yes is cleared when using a guide draft");
  p.wait(1000);
  p.press("deliver");
  await settle();
  assert.equal(p.sent().length, 1);
  assert.equal(p.sent()[0].text, "Check the logs");
  assert.equal(p.sent()[0].rev, stateOf([s]).sessions[0].rev);
});

test("the thread suggestion shares the action row with Send but its editor stays outside the form", async () => {
  const s = A(), p = await world(s).open();
  p.press("toggle", s.id);
  const trigger = p.act("guide", s.id);
  assert.ok(trigger?.closest("form") && trigger.parentNode.querySelector(".send"));
  assert.equal(trigger.getAttribute("type"), "button");
  p.press("guide", s.id);
  const area = p.find(".guide textarea");
  assert.ok(area && !area.closest("form"));
  area.focus();
  p.key("Enter");
  await p.poll();
  assert.ok(area === p.find(".guide textarea"));
  assert.deepEqual(p.sent(), []);
});

test("opening a suggestion in the inbox brings the latest message back into view without changing the draft", async () => {
  const s = A(), p = await world(s).open();
  p.press("toggle", s.id);
  p.type(".reply textarea", "Not yet");
  p.press("turn");
  assert.ok(!p.find(".convo .answer"));
  p.press("guide");
  assert.match(p.find(".convo .answer")?.textContent ?? "", /Should I deploy alpha/);
  assert.equal(p.find(".reply textarea").value, "Not yet");
  p.press("guide");
  assert.equal(p.find(".reply textarea").value, "Not yet");
  assert.deepEqual(p.sent(), []);
});

test("card guide preserves an existing draft on cancel and blocks reuse after revision", async () => {
  const s = A(), w = world(s), p = await w.open({ confirm: () => false });
  p.press("toggle", s.id);
  p.type(".reply textarea", "Mine");
  assert.ok(p.press("guide", s.id));
  p.find(".guide-actions button").click();
  assert.equal(p.find(".reply textarea").value, "Mine");
  w.sessions = [{ ...s, moment: "moved" }];
  await p.poll();
  assert.equal(p.find(".guide-actions button").disabled, true);
  assert.match(p.find(".guide-warning").textContent, /changed/);
  assert.equal(p.find(".reply textarea").value, "Mine");
  assert.deepEqual(p.sent(), []);
});

test("read-only card has a copy action only, never a hidden send", async () => {
  const s = A(), p = openPage({ server: () => ({ json: stateOf([s], { repliesEnabled: false }) }) });
  await settle();
  p.press("toggle", s.id);
  p.press("guide", s.id);
  assert.equal(p.find(".guide-actions").children.length, 1);
  assert.equal(p.find(".guide-actions button").textContent, "Copy draft");
  assert.equal(p.find(".reply"), null);
  assert.deepEqual(p.sent(), []);
});

test("a transferred card draft still needs explicit confirmation after reload", async () => {
  const s = A(), w = world(s), prompts = [], session = storage();
  const confirm = message => { prompts.push(message); return prompts.length > 1; };
  const page = await w.open({ session, confirm });
  page.press("toggle", s.id);
  page.press("guide", s.id);
  page.find(".guide textarea").value = "Check scope";
  page.find(".guide-actions button").click();
  assert.deepEqual(page.sent(), []);
  const p = await w.open({ session, confirm });
  p.press("toggle", s.id);
  p.submit(".reply"); await settle();
  assert.equal(p.sent().length, 0);
  assert.match(prompts[0], /alpha[\s\S]*Check scope/);
  p.submit(".reply"); await settle();
  assert.equal(p.sent().length, 1);
  assert.equal(p.sent()[0].text, "Check scope");
});

test("edited guide survives closing on the same question only", async () => {
  const s = A(), w = world(s), p = await w.open();
  p.press("toggle", s.id);
  p.press("guide", s.id);
  const edit = p.find(".guide textarea");
  edit.value = "Keep this only here";
  edit.listeners.input();
  p.find(".guide-top button").click();
  p.press("guide", s.id);
  assert.equal(p.find(".guide textarea").value, edit.value);
  p.find(".guide-top button").click();
  w.sessions = [{ ...s, moment: "moved" }];
  await p.poll();
  p.press("guide", s.id);
  assert.notEqual(p.find(".guide textarea").value, edit.value);
  assert.deepEqual(p.sent(), []);
});

test("todo requests show no fake Done option, focus the answer box, and send directly in one step", async () => {
  const prompt = "Cuando puedas, decide también si borro los 73 perfiles de Chrome y si apagamos Playwright.";
  const w = world(make("cpu", prompt), B()), p = await w.open();
  p.press("round", "t3:cpu");
  assert.equal(p.find(".picks"), null, "no fake Done button on decision/todo request");
  assert.equal(p.doc.activeElement, p.find("#ra"), "textarea is focused immediately");
  assert.doesNotMatch(p.find(".shortcuts").textContent, /1 Done/);
  assert.ok(p.act("deliver").hasAttribute("disabled"), "send CTA stays disabled while empty");
  assert.ok(p.find(".q-head [data-act=full]"), "full message toggle sits in the card header");
  assert.ok(!p.find(".q-head [data-act=guide]"));
  assert.ok(p.find(".ans [data-act=guide]"), "suggestion belongs to the reply editor");
  p.type("#ra", "Sí, borra los 73 perfiles y apaga Playwright");
  assert.ok(!p.act("deliver").hasAttribute("disabled"));
  p.wait(1000);
  p.press("deliver"); await settle();
  assert.equal(p.sent().length, 1);
  assert.equal(p.sent()[0].text, "Sí, borra los 73 perfiles y apaga Playwright");
  assert.match(p.find(".q").textContent, /deploy beta/, "advances straight to next agent");
});

test("a legacy Done draft can be overwritten without silently keeping Done", async () => {
  const w = world(make("alpha", "Send me the logo.")), p = await w.open();
  p.press("round", "t3:alpha"); p.type("#ra", "old note");
  const saved = JSON.parse(p.session.getItem("waitdeck.round")), rec = saved["t3:alpha"];
  assert.equal(rec.asks[0].kind, "todo");
  rec.a[rec.asks[0].id].done = true;
  p.session.setItem("waitdeck.round", JSON.stringify(saved));
  const q = await w.open({ session: p.session });
  q.press("round", "t3:alpha");
  assert.equal(q.find("#ra").value, "Done. old note");
  q.type("#ra", "No, blocked"); q.wait(1000); q.press("deliver"); await settle();
  assert.equal(q.sent()[0].text, "No, blocked");
});

test("when the question has no detectable language, preview and delivery use the page language", async () => {
  const p = await world(make("alpha", "Ready?")).open({ lang: "de" });
  await toReply(p, "t3:alpha");
  assert.equal(p.find(".preview-out").textContent, "→ Ja");
  p.press("deliver"); await settle();
  assert.equal(p.sent()[0].text, "Ja");
});

test("Enter on a direct choice or heading never sends the answer", async () => {
  const p = await world(A()).open();
  await toReply(p, "t3:alpha");
  p.act("pick", "yes").focus();
  p.key("Enter"); await settle();
  assert.deepEqual(p.sent(), []);
  p.key("Enter"); p.find("#rq").focus();
  p.key("Enter"); await settle();
  assert.deepEqual(p.sent(), []);
  p.key("Enter", { ctrlKey: true }); await settle();
  assert.equal(p.sent()[0].text, "Yes");
});

test("direct answers cannot change or advance by keyboard during a send", async () => {
  const w = world(A(), B()), g = gate(), p = await w.open();
  w.onSend = () => g.wait;
  await toReply(p, "t3:alpha");
  p.press("deliver"); await settle();
  const editable = p.type("#ra", "new note");
  p.find("#rq").focus(); p.key("n"); p.key("ArrowRight");
  const title = p.find(".who2 strong")?.textContent;
  const pick = p.act("pick", "yes")?.getAttribute("aria-pressed");
  g.free({ json: { result: "delivered" } }); await settle();
  assert.equal(editable, false);
  assert.equal(title, "alpha");
  assert.equal(pick, "true");
  assert.equal(p.find(".who2 strong").textContent, "beta");
});

test("clipboard fallback copies the full direct choice with its note", async () => {
  const p = await world(A()).open({ clipboard: async () => { throw Error("denied"); } });
  let copied;
  p.doc.execCommand = () => { copied = p.doc.activeElement.value; return true; };
  await toReply(p, "t3:alpha");
  p.type("#ra", "only in staging");
  p.press("copy"); await settle();
  assert.equal(copied, "Yes. only in staging");
  assert.deepEqual(p.sent(), []);
});

test("when both clipboard methods fail, manual copy and reload show exactly what will go out", async () => {
  const w = world(A()), p = await w.open({ clipboard: async () => { throw Error("denied"); } });
  await toReply(p, "t3:alpha");
  p.press("copy"); await settle();
  assert.equal(p.doc.activeElement, p.find(".reply2 textarea"));
  assert.equal(p.doc.activeElement.value, "Yes");
  assert.deepEqual(p.sent(), []);
  p.type(".reply2 textarea", "Not yet");
  const q = await w.open({ session: p.session });
  q.press("round", "t3:alpha");
  assert.equal(q.find(".reply2 textarea").value, "Not yet");
  q.press("back");
  assert.equal(q.press("deliver"), false);
  q.press("confirm"); q.wait(1000);
  assert.equal(q.find(".reply2 textarea").value, "Not yet");
  q.press("deliver"); await settle();
  assert.equal(q.sent()[0].text, "Not yet");
});

test("jumping ahead never finishes the round with untouched agents behind", async () => {
  const p = await world(A(), B()).open();
  p.press("round", "t3:alpha");
  p.type("#ra", "Not yet");
  const progress = p.find(".rtop .count").textContent;
  assert.match(p.act("jump", "1").getAttribute("aria-label"), /beta/);
  p.press("jump", "1");
  assert.equal(p.find(".rtop .count").textContent, progress);
  p.press("pick", "yes"); p.wait(1000); p.press("deliver"); await settle();
  assert.equal(p.find(".who2 strong")?.textContent, "alpha");
  assert.equal(p.find("#ra").value, "Not yet");
  p.press("skip");
  assert.ok(p.find(".over"));
});

test("the thread list jumps directly to another pending agent", async () => {
  const w = world(A(), B(), make("gamma", "Ready. Should I deploy gamma?")), p = await w.open();
  p.press("round", "t3:alpha");
  assert.match(p.find(".q .who2 strong").textContent, /^alpha$/);
  assert.ok(p.press("jump", "2"));
  assert.match(p.find(".q .who2 strong").textContent, /^gamma$/);
  assert.ok(p.press("jump", "1"));
  assert.match(p.find(".q .who2 strong").textContent, /^beta$/);
});

test("multi-question agents use Next then Review reply before showing the combined message", async () => {
  const w = world(make("multi", "1. Should I deploy?\n2. Should I clear cache?")), p = await w.open();
  p.press("round", "t3:multi");
  assert.equal(p.act("confirm").textContent, "Next");
  assert.ok(p.act("confirm").hasAttribute("disabled"));
  p.press("pick", "yes");
  p.press("confirm");
  assert.equal(p.act("confirm").textContent, "Review reply");
  p.press("pick", "no");
  p.press("confirm");
  assert.ok(p.find(".reply2"));
  assert.equal(p.find(".reply2 textarea").value, "1. Should I deploy: Yes\n2. Should I clear cache: No");
});
