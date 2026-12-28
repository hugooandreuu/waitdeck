// What stays pending after a round: only what has not gone out or been copied, and nothing that was handled comes back to the front.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, settle, storage } from "./helpers/page.js";
import { buildState } from "../src/state.js";
import { demoSessions } from "../src/demo.js";

const now = Date.now(), iso = (min) => new Date(now - min * 60_000).toISOString();
const base = demoSessions(now).find((s) => s.harness === "t3");
const TWO = "Ready.\n\n1. Should I deploy alpha?\n2. Should I delete the old logs?";
const make = (id, lastText, more = {}) => ({
  ...base, id: `t3:${id}`, nativeId: id, title: id, state: "done", stateReason: null, closed: false, queued: false, parentId: null, reply: "now", since: iso(5), lastActivityAt: iso(5),
  turns: [{ asked: "go", startedAt: iso(9), endedAt: iso(5), state: "done", answer: lastText }], tasks: [], edits: [], children: [], lastText, ...more,
});
const stateOf = (sessions) => buildState({ sessions, adapters: [{ id: "t3", name: "T3 Code", found: true, detail: null, error: null }], version: "0", demo: false, repliesEnabled: true, now });

async function open(sessions, answer = "delivered") {
  const w = { sessions, copied: [] };
  const server = (path) => (path === "api/state" ? { json: stateOf(w.sessions) } : { json: { result: answer, detail: null } });
  w.p = openPage({ server, clipboard: async (t) => { w.copied.push(t); } });
  await settle();
  return w;
}
const card = (p) => p.find('article.card[data-id="t3:alpha"]');
/** Answers the first question, skips the second, and gets to the reply. */
function answerOne(p) {
  assert.ok(p.press("round", "t3:alpha"));
  p.press("pick", "yes"); p.press("confirm");
  p.type(".q textarea", "keep last week"); p.press("skip");
  assert.ok(p.find(".reply2"));
  p.wait(1000);
}

test("after copying one answer, the next round offers only the skipped question, with its draft", async () => {
  const w = await open([make("alpha", TWO)]), p = w.p;
  assert.equal(stateOf(w.sessions).sessions[0].asks.length, 2);
  answerOne(p);
  p.press("copy"); await settle();
  p.press("leave");
  assert.ok(p.find(".sign.asks"), "the skipped one is still pending");
  assert.doesNotMatch(p.find(".sign.asks").textContent, /deploy alpha/);
  assert.ok(p.press("round", "t3:alpha"));
  assert.match(p.find("#rq").textContent, /delete the old logs/);
  assert.equal(p.find(".q textarea").value, "keep last week");
  p.press("confirm");
  const text = p.find(".reply2 textarea").value;
  assert.match(text, /^2\. .*keep last week/);
  assert.doesNotMatch(text, /deploy/);
  p.wait(1000); p.press("copy"); await settle();
  p.press("leave");
  assert.ok(!p.find(".sign"), "copied in full: nothing to put first");
  assert.match(card(p).textContent, /Copied/);
  assert.equal(p.press("round"), false);
});

test("an edit by hand that was copied does not come back with the pending question", async () => {
  const w = await open([make("alpha", TWO)]), p = w.p;
  answerOne(p);
  p.type(".reply2 textarea", "Yes, deploy it"); p.press("copy"); await settle();
  p.press("leave"); p.press("round", "t3:alpha"); p.press("confirm");
  assert.doesNotMatch(p.find(".reply2 textarea").value, /deploy/);
  assert.ok(!p.act("mine"));
});

test("an edit after going back from a copy survives a change of question", async () => {
  for (const final of [true, false]) {
    const w = await open([make("alpha", "Ready. Should I deploy alpha?")]), p = w.p;
    p.press("round", "t3:alpha"); p.press("pick", "yes"); p.press("confirm"); p.wait(1000);
    p.press("copy"); await settle();
    p.key("ArrowLeft");
    if (!final) p.key("ArrowLeft");
    p.type(".q textarea", "Keep this correction"); p.press("leave");
    w.sessions = [make("alpha", "All done.")]; await p.poll();
    p.press("toggle", "t3:alpha");
    assert.match(p.find(".lost")?.textContent ?? "", /Keep this correction/);
  }
});

test("a sent or queued turn is not offered again, and a new revision is", async () => {
  for (const [result, word] of [["delivered", /Sent/], ["queued", /Queued/]]) {
    const w = await open([make("alpha", TWO)], result), p = w.p;
    answerOne(p);
    p.press("deliver"); await settle();
    if (result === "queued") {
      assert.doesNotMatch(p.find(".over").textContent, /reply sent|will read/i);
      assert.match(p.find(".over").textContent, /Queued/);
    }
    p.press("leave");
    assert.ok(!p.find(".sign"));
    assert.match(card(p).textContent, word);
    p.press("toggle", "t3:alpha");
    assert.equal(p.press("round", "t3:alpha"), false);
    w.sessions = [make("alpha", "Done. Should I publish it?", { since: iso(1), lastActivityAt: iso(1), turns: [{ asked: "more", startedAt: iso(2), endedAt: iso(1), state: "done", answer: "Done. Should I publish it?" }] })];
    await p.poll();
    assert.ok(p.find(".sign.asks"));
    assert.doesNotMatch(card(p).textContent, word);
  }
});

test("a direct card reply also clears the invitation only for that revision", async () => {
  for (const [result, word] of [["delivered", /Sent/], ["queued", /Queued/]]) {
    const w = await open([make("alpha", TWO)], result), p = w.p;
    p.press("toggle", "t3:alpha"); p.type(".reply textarea", "Yes");
    p.submit(".reply"); await settle();
    assert.ok(!p.find(".sign.asks"));
    assert.ok(!p.act("round"));
    p.press("toggle", "t3:alpha");
    assert.match(card(p).textContent, word);
    w.sessions = [make("alpha", "Ready. Should I publish it?")]; await p.poll();
    assert.ok(p.find(".sign.asks"));
  }
});

test("a handled turn that then needs a permission is put first again", async () => {
  const w = await open([make("alpha", TWO)]), p = w.p;
  answerOne(p);
  p.press("deliver"); await settle();
  p.press("leave");
  w.sessions = [make("alpha", TWO, { state: "waiting_permission" })];
  await p.poll();
  assert.ok(p.find(".sign"));
});

test("a false positive can be dismissed from the round without hiding the rest", async () => {
  const w = await open([make("alpha", TWO), make("beta", "Ready. Should I deploy beta?"), make("gamma", "Ready. Should I deploy gamma?", { state: "waiting_permission" })]), p = w.p;
  p.press("round", "t3:alpha");
  assert.ok(p.press("dismiss"));
  assert.equal(p.find(".q .who2 strong").textContent === "alpha", false);
  p.press("leave");
  assert.doesNotMatch(p.find(".sign").textContent, /alpha/);
  assert.match(p.find(".sign").textContent, /beta/);
  assert.match(p.find(".sign").textContent, /gamma/);
  p.press("round", "t3:gamma");
  assert.ok(!p.act("dismiss"), "a permission is not dismissed");
  p.press("leave");
  w.sessions = [make("alpha", "Ready. Should I review the next release?")];
  await p.poll();
  assert.match(p.find(".sign")?.textContent ?? "", /next release/);
});

test("a queue after restart offers neither continue nor a duplicate reply, also in read-only mode", async () => {
  for (const state of ["done", "error", "working"]) {
    const s = make("alpha", TWO, { queued: true, queueHeld: true, state, reply: "none" });
    for (const repliesEnabled of [false, true]) {
      const p = openPage({ server: () => ({ json: { ...stateOf([s]), repliesEnabled } }) });
      await settle();
      p.press("toggle", s.id);
      assert.ok(!p.act("round") && !p.act("continue") && !p.act("guide"));
      assert.match(p.text(), /queue.*paused/i);
      assert.doesNotMatch(p.text(), /never sent|will read it|try again/i);
      assert.deepEqual(p.sent(), []);
    }
  }
});

test("a round open in another tab stops offering the old reply on Stop or queue", async () => {
  for (const [extra, expected] of [[{ stopped: true }, /stopped/i], [{ queued: true }, /queued/i], [{ pendingSteer: true }, /pending/i]]) {
    const w = await open([make("alpha", TWO)]), p = w.p;
    answerOne(p);
    w.sessions = [make("alpha", TWO, { ...extra, reply: "none", moment: "moved" })];
    await p.poll();
    assert.match(p.find(".changed").textContent, expected);
    assert.ok(!p.act("deliver") && !p.act("guide") && !p.act("copy"));
    assert.ok(p.find(".reply2 textarea").value);
    p.key("Enter", { ctrlKey: true }); await settle();
    assert.deepEqual(p.sent(), []);
    assert.deepEqual(w.copied, []);
  }
});

test("reload after a lost response never offers retry while the queued run is visible", async () => {
  const session = storage(), s = make("alpha", TWO, { queued: true, state: "working", reply: "queued" });
  session.setItem("waitdeck.attempts", JSON.stringify({ [s.id]: { n: "one", text: "original", run: "same", rev: "old", doubt: "retry" } }));
  const p = openPage({ session, server: () => ({ json: { ...stateOf([s]), run: "same" } }) });
  await settle();
  p.press("toggle", s.id);
  assert.match(p.text(), /message queued/i);
  assert.doesNotMatch(p.text(), /try again|never sent|will read/i);
  assert.equal(p.find(".where textarea")?.value, "original");
  assert.ok(!p.find("form.reply") && !p.act("round") && !p.act("continue"));
  assert.deepEqual(p.sent(), []);
});

test("a confirmed receipt from a different tab protects the same open draft even before the thread changes", async () => {
  for (const [result, label] of [["delivered", /reply sent/i], ["queued", /queued/i]]) {
    const s = make("alpha", TWO), w = await open([s]), p = w.p;
    answerOne(p);
    p.type(".reply2 textarea", "My unsent local alternative");
    const draft = p.find(".reply2 textarea").value;
    w.sessions = [{ ...s, turnReceipt: result }];
    await p.poll();
    assert.match(p.find(".changed")?.textContent ?? "", label);
    assert.equal(p.find(".reply2 textarea").value, draft);
    assert.ok(!p.act("deliver") && !p.act("guide") && !p.act("copy"));
    p.key("Enter", { ctrlKey: true }); await settle();
    assert.deepEqual(p.sent(), []);
    assert.deepEqual(w.copied, []);
    p.press("leave");
    assert.ok(!p.act("round") && !p.find(".sign.asks"));
    p.press("toggle", s.id);
    assert.match(p.text(), label);
    assert.ok(!p.find("form.reply") && !p.act("round") && !p.act("guide"));
    assert.match(p.find(".lost")?.textContent ?? "", /My unsent local alternative/);
    assert.ok(p.press("dropLost", s.id));
    assert.ok(!p.find(".lost") && !p.act("round"));
    w.sessions = [make("alpha", "Ready. Should I archive alpha?", { moment: "next" })];
    await p.poll();
    assert.ok(p.act("round"));
  }
});

test("Stop protects a reply even when removing the questions takes it outside the search", async () => {
  const w = await open([make("alpha", TWO)]), p = w.p;
  p.type("#q", "deploy");
  answerOne(p);
  w.sessions = [make("alpha", "Paused.", { stopped: true, reply: "none", moment: "stop" })];
  await p.poll();
  p.key("Enter", { ctrlKey: true }); await settle();
  assert.deepEqual(w.copied, []);
  assert.deepEqual(p.sent(), []);
  assert.match(p.find(".changed")?.textContent ?? "", /stopped/i);
  assert.ok(!p.act("copy") && !p.act("deliver") && !p.act("guide"));
});
