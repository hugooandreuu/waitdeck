import test from "node:test";
import assert from "node:assert/strict";
import { openPage, settle, storage } from "./helpers/page.js";
import { buildState } from "../src/state.js";
import { session } from "../src/adapters/util.js";

function chat(token = "one", lastText = "¿Preparo el informe de mañana?") {
  return session("claude", token, { title: "#" + token + " · " + lastText, project: "studio", lastText, reply: "now",
    state: "done", lastActivityAt: new Date().toISOString(), moment: token, liveUntil: Date.now() + 300_000 });
}
function inbox(chats) {
  return { ...buildState({ sessions: chats, adapters: [], version: "0", run: "mock", demo: false, repliesEnabled: true, now: Date.now() }),
    live: { command: "/waitdeck-01ab23" } };
}
function open(chats, extra = {}) {
  const local = storage(), session = storage();
  const state = inbox(chats);
  const server = async (path, body) => {
    if (path === "api/state") return { json: state };
    assert.ok(["api/send", "api/release"].includes(path), path);
    state.sessions = state.sessions.filter(s => s.id !== body.id);
    return { json: { result: path === "api/send" ? "delivered" : "released" } };
  };
  return { state, local, session, page: openPage({ server, live: true, local, session, ...extra }) };
}
test("Codex live uses the chosen chat, its own setup, handoff and 600-unit limit", async () => {
  const c = { ...chat(), harness: "codex", id: "codex:one" };
  const s = inbox([c]);
  s.live = { command: "/hooks", harness: "codex", maxReply: 600, tag: "aa1000" };
  const p = openPage({ live: true, server(path) {
    if (path === "api/state") return { json: s };
    s.sessions = [];
    return { json: { result: "delivered" } };
  } });
  await settle();
  p.wait(600);
  assert.match(p.text(), /Codex/);
  assert.match(p.text(), /\/hooks/);
  assert.doesNotMatch(p.text(), /Claude|reload-skills|9,900/);
  p.type("[data-act=draft]", "w".repeat(601));
  assert.match(p.find(".link-over").textContent, /601.*600/);
  p.submit("form.reply");
  assert.equal(p.sent().length, 0);
  p.type("[data-act=draft]", "");
  p.press("liveAnswer", "yes");
  await settle();
  assert.equal(p.sent().length, 1);
  assert.equal(p.sent()[0].id, c.id);
  assert.match(p.text(), /local link/);
  assert.doesNotMatch(p.text(), /Claude/);
});

test("a live helper request can be declined or edited, never sent on creation", async () => {
  const { page: p } = open([chat()], { confirm: () => false });
  await settle();
  p.wait(600);
  assert.ok(p.press("reviewDraft"));
  const text = p.find("[data-act=draft]").value;
  assert.match(text, /helper/);
  assert.ok(!p.act("liveAnswer"));
  assert.ok(!p.act("reviewDraft"));
  assert.equal(p.sent().length, 0);
  p.submit("form.reply");
  assert.equal(p.sent().length, 0);
  assert.equal(p.find("[data-act=draft]").value, text);
});

test("a live chat takes one explicit click for Yes and never goes through terminal or resume", async () => {
  const { page: p, state } = open([chat()]);
  const { id, rev } = state.sessions[0];
  await settle();
  assert.match(p.text(), /¿Preparo el informe/);
  assert.match(p.act("liveAnswer", "yes").textContent, /Sí/);
  assert.equal(p.act("terminal"), undefined);
  assert.equal(p.sent().length, 0);
  p.wait(600);
  assert.ok(p.press("liveAnswer", "yes"));
  p.press("liveAnswer", "yes", 2);
  await settle();
  assert.equal(p.sent().length, 1);
  assert.deepEqual({ ...p.sent()[0], attempt: "" }, { id, rev, run: "mock", text: "Sí", attempt: "" });
  assert.match(p.text(), /local link/i);
  assert.doesNotMatch(p.text(), /hook/i);
  assert.ok(!p.act("liveAnswer"));
});
test("after a reply or release there is no second chat's Send button under the pointer", async () => {
  for (const action of ["liveAnswer", "liveRelease"]) {
    const { page: p } = open([chat(), chat("two", "Should I prepare a report?")]);
    await settle();
    p.wait(600);
    assert.ok(p.press(action, action === "liveAnswer" ? "yes" : undefined));
    await settle();
    p.wait(850); // A second deliberate click is outside the double-click window.
    assert.equal(p.press("liveAnswer", "yes"), false);
    assert.equal(p.sent().length, action === "liveAnswer" ? 1 : 0);
    assert.match(p.find(".link-status").textContent, /studio · #one/);
    assert.ok(p.press("liveChat", "claude:two"));
    assert.match(p.find(".link-chat").textContent, /#two/);
    assert.doesNotMatch(p.find(".link-chat").textContent, /#one/);
  }
});

test("no history, editable per-chat draft, original message, no accidental send by switching or typing", async () => {
  const { page: p, local, session } = open([chat(), chat("two", "Should I prepare a report?")]);
  await settle();
  p.type("[data-act=draft]", "only in test");
  assert.ok(!p.act("liveAnswer"));
  assert.ok(p.press("liveChat", "claude:two"));
  assert.equal(p.find("[data-act=draft]").value, "");
  p.press("liveChat", "claude:one");
  assert.equal(p.find("[data-act=draft]").value, "only in test");
  assert.ok(!p.sent().length);
  p.wait(600);
  p.submit("form");
  await settle();
  assert.equal(p.sent()[0].text, "only in test");
  assert.equal(p.sent()[0].id, "claude:one");
  for (const storage of [local, session]) assert.doesNotMatch(JSON.stringify([...storage.map]), /only in test|informe|report/);
});
test("release, stale, permission and stopped-server paths cannot submit a live answer", async () => {
  const { page: p, state } = open([chat()]);
  await settle();
  p.wait(300_001);
  p.press("liveAnswer", "no");
  assert.equal(p.sent().length, 0);
  state.sessions = inbox([chat("fresh")]).sessions;
  state.sessions[0].liveUntil += 600_000;
  await p.poll();
  p.press("liveChat", "claude:fresh");
  p.wait(600);
  assert.ok(p.press("liveRelease"));
  await settle();
  assert.equal(p.calls.filter(([path]) => path === "api/release").length, 1);
  assert.equal(p.sent().length, 0);
  assert.match(p.text(), /\/waitdeck-01ab23/);
});
test("when the response is lost, lookup after refresh uses only a receipt and cannot submit the text again", async () => {
  const data = inbox([chat()]);
  const server = async path => path === "api/state" ? { json: data } : path === "api/receipt"
    ? { json: { result: "failed", detail: "check_thread_before_retry" } } : Promise.reject(Error("response lost"));
  const { page: p, session } = open([], { server });
  await settle();
  p.wait(500);
  p.press("liveAnswer", "yes");
  await settle();
  assert.equal(p.sent().length, 1);
  assert.doesNotMatch(JSON.stringify([...session.map]), /informe|Sí/);
  const next = openPage({ server, live: true, session });
  await settle();
  assert.ok(next.calls.some(([path]) => path === "api/receipt"));
  assert.ok(!next.press("liveAnswer", "yes"));
  assert.equal(next.sent().length, 0);
  assert.match(next.text(), /[Uu]nconfirmed|[Cc]heck Claude/);
});
test("a multi-question message offers the existing round and never a blanket Yes", async () => {
  const { page: p } = open([chat("two", "Should I update the docs?\nShould I add a test?")]);
  await settle();
  assert.ok(!p.act("liveAnswer"));
  assert.ok(p.press("round"));
  await settle();
  assert.ok(p.act("pick", "yes"));
  assert.ok(!p.act("startYes"));
  assert.doesNotMatch(p.text(), /[Cc]lose (this |the )?chat|[Rr]esume this chat/);
  assert.deepEqual(p.sent(), []);
});

const gone = async (p, state, sessions = []) => { state.sessions = sessions; await p.poll(); };
const lost = (p) => p.doc.body.querySelectorAll(".link-lost textarea").map((t) => t.value);
const stored = (...all) => JSON.stringify(all.map((s) => [...s.map]));

test("over 9,900 UTF-16 units the live page warns, keeps every character and sends nothing", async () => {
  const { page: p } = open([chat()]);
  await settle();
  const long = "😀".repeat(4950) + "x";
  p.type("[data-act=draft]", long);
  assert.equal(p.find("[data-act=draft]").getAttribute("maxlength"), null);
  assert.equal(p.find("[data-act=draft]").value, long);
  assert.match(p.find(".link-over").textContent, /9,901.*9,900/);
  p.wait(600);
  p.submit("form");
  await settle();
  assert.equal(p.sent().length, 0);
  p.type("[data-act=draft]", "y".repeat(9900));
  assert.equal(p.find(".link-over"), null);
  p.submit("form");
  await settle();
  assert.equal(p.sent()[0].text.length, 9900);
  assert.deepEqual(lost(p), []);
});

async function answerBoth(p, first, second) {
  assert.ok(p.press("round"));
  for (const text of [first, second]) {
    await settle();
    p.wait(500);
    p.type("#ra", text);
    assert.ok(p.press("confirm"));
  }
  await settle();
  p.wait(500);
}
const twoAsks = "Should I update the docs?\nShould I add a test?";

test("a late receipt from before reload cannot attach itself to a newly expired chat", async () => {
  for (const expired of [true, false]) {
    const state = inbox([chat("two")]), session = storage();
    session.setItem("waitdeck.liveReceipt", JSON.stringify({ id: "claude:one", rev: "old", run: "mock", attempt: "receipt-one" }));
    let finish;
    const server = (path, body) => {
      if (path === "api/state") return { json: state };
      assert.equal(path, "api/receipt");
      assert.equal(body.id, "claude:one");
      return new Promise(ok => { finish = ok; });
    };
    const p = openPage({ server, live: true, session });
    await settle();
    if (expired) await gone(p, state);
    finish({ json: { result: "delivered" } });
    await settle();
    const status = p.find(".link-status").textContent;
    if (expired) {
      assert.match(status, /studio · #two/);
      assert.doesNotMatch(status, /handed to the local link/);
    } else {
      assert.match(status, /Previous reply.*local link/);
      assert.doesNotMatch(status, /studio|#two/);
    }
    assert.equal(p.sent().length, 0);
    assert.doesNotMatch(JSON.stringify([...session.map]), /studio|informe/);
  }
});

test("an empty poll and a new chat during a send never put that chat on the send button", async () => {
  const state = inbox([chat("one")]);
  let finish;
  const server = path => path === "api/state" ? { json: state } : new Promise(ok => { finish = ok; });
  const { page: p } = open([], { server });
  await settle();
  p.wait(600);
  p.press("liveAnswer", "yes");
  await settle();
  await gone(p, state);
  await gone(p, state, inbox([chat("two")]).sessions);
  finish({ json: { result: "delivered" } });
  await settle();
  p.wait(650);
  assert.ok(!p.act("liveAnswer"));
  assert.equal(p.sent().length, 1);
  assert.match(p.find(".link-status").textContent, /#one/);
  assert.ok(p.press("liveChat", "claude:two"));
});

test("leaving a live round restores focus to its own chat without sending", async () => {
  const { page: p } = open([chat("two", twoAsks)]);
  await settle();
  assert.ok(p.press("round"));
  await settle();
  assert.ok(p.press("leave"));
  await settle();
  assert.ok(p.act("round") && p.doc.activeElement === p.act("round"));
  assert.equal(p.sent().length, 0);
});

test("expiry after back and edit keeps the new final answer, even with an older hand edit", async () => {
  const { page: p, state } = open([chat("two", twoAsks)]);
  await settle();
  await answerBoth(p, "only the readme", "yes, one");
  p.type("[data-act=final]", "old manual answer");
  assert.ok(p.press("back"));
  await settle();
  p.wait(600);
  p.type("#ra", "new second answer");
  assert.ok(p.press("confirm"));
  await settle();
  const actual = p.find("[data-act=final]").value;
  assert.match(actual, /new second answer/);
  await gone(p, state);
  assert.equal(lost(p)[0], actual);
  assert.equal(p.sent().length, 0);
});

test("an uncertain reply keeps its own chat label when a poll overtakes the receipt", async () => {
  const state = inbox([chat("one")]);
  let finish;
  const server = path => path === "api/state" ? { json: state } : new Promise(ok => { finish = ok; });
  const { page: p } = open([], { server });
  await settle();
  p.type("[data-act=draft]", "only for the report");
  p.wait(600);
  p.submit("form");
  await settle();
  await gone(p, state, inbox([chat("two", "Should I deploy?")]).sessions);
  finish({ json: { result: "failed", detail: "check_thread_before_retry" } });
  await settle();
  assert.deepEqual(lost(p), ["only for the report"]);
  assert.match(p.find(".link-kept").textContent, /studio · #one/);
  assert.match(p.find(".link-kept").textContent, /¿Preparo el informe/);
  assert.doesNotMatch(p.find(".link-kept").textContent, /#two|deploy/);
  assert.equal(p.sent().length, 1);
});

test("a two-question round really sends one composed reply", async () => {
  const { page: p } = open([chat("two", twoAsks)]);
  await settle();
  p.wait(600);
  await answerBoth(p, "only the readme", "yes, one");
  assert.equal(p.sent().length, 0);
  assert.ok(p.press("deliver"));
  p.press("deliver", undefined, 2);
  await settle();
  assert.equal(p.sent().length, 1);
  assert.equal(p.sent()[0].text, "1. Should I update the docs: only the readme\n2. Should I add a test: yes, one");
  assert.deepEqual(lost(p), []);
});

test("a composed reply over the limit is warned about and blocked, with both answers kept", async () => {
  const { page: p } = open([chat("two", twoAsks)]);
  await settle();
  await answerBoth(p, "a".repeat(5000), "b".repeat(5000));
  assert.match(p.text(), /limit here is 9,900/);
  p.press("deliver");
  p.key("Enter", { ctrlKey: true });
  await settle();
  assert.equal(p.sent().length, 0);
  assert.ok(p.find("[data-act=final]").value.includes("a".repeat(5000)));
  assert.ok(p.find("[data-act=final]").value.includes("b".repeat(5000)));
});

test("a draft outlives expiry and release: copied by hand, never sent, stored or moved to another question", async () => {
  const copied = [];
  const { page: p, state, local, session } = open([chat()], { clipboard: async (t) => copied.push(t), confirm: () => true });
  await settle();
  p.type("[data-act=draft]", "keep me\n  exactly");
  await gone(p, state, inbox([chat("two", "Should I deploy?")]).sessions);
  assert.deepEqual(lost(p), ["keep me\n  exactly"]);
  p.press("liveChat", "claude:two");
  assert.equal(p.find("[data-act=draft]").value, "");
  assert.ok(p.press("liveLostCopy"));
  await settle();
  assert.deepEqual(copied, ["keep me\n  exactly"]);
  p.type("[data-act=draft]", "second draft");
  p.wait(600);
  assert.ok(p.press("liveRelease"));
  await settle();
  assert.deepEqual(lost(p), ["keep me\n  exactly", "second draft"]);
  assert.equal(p.sent().length, 0);
  assert.doesNotMatch(stored(local, session), /keep me|second draft/);
  assert.ok(p.press("liveLostDrop"));
  assert.deepEqual(lost(p), ["second draft"]);
});

test("a draft is not carried over to a new question of the same chat", async () => {
  const { page: p, state } = open([chat()]);
  await settle();
  p.type("[data-act=draft]", "for the old one");
  await gone(p, state, inbox([chat("one", "Should I delete the branch?")]).sessions.map((s) => ({ ...s, rev: "another-turn" })));
  assert.equal(p.find("[data-act=draft]")?.value ?? "", "");
  assert.deepEqual(lost(p), ["for the old one"]);
});

test("when delivery is unconfirmed the written text can still be copied, and is not sent twice", async () => {
  const data = inbox([chat()]);
  const server = async (path) => {
    if (path === "api/state") return { json: data };
    data.sessions = [];
    throw Error("lost");
  };
  const { page: p } = open([], { server });
  await settle();
  p.type("[data-act=draft]", "was it received");
  p.wait(600);
  p.submit("form");
  await settle();
  await p.poll();
  assert.deepEqual(lost(p), ["was it received"]);
  assert.equal(p.sent().length, 1);
});

test("answers of an unfinished round survive the question going away", async () => {
  const { page: p, state, local, session } = open([chat("two", twoAsks)]);
  await settle();
  p.press("round");
  await settle();
  p.wait(500);
  p.type("#ra", "half done");
  await gone(p, state);
  assert.equal(lost(p).length, 1);
  assert.match(lost(p)[0], /half done/);
  assert.equal(p.sent().length, 0);
  assert.doesNotMatch(stored(local, session), /half done/);
});

test("a list that has just moved under the pointer takes no answer for a moment", async () => {
  const { page: p, state } = open([chat(), chat("two", "Should I prepare a report?")]);
  await settle();
  p.wait(600);
  await gone(p, state, state.sessions.filter((s) => s.id === "claude:one"));
  p.press("liveAnswer", "yes");
  await settle();
  assert.equal(p.sent().length, 0);
  p.wait(600);
  assert.ok(p.press("liveAnswer", "yes"));
  await settle();
  assert.equal(p.sent().length, 1);
});

test("a continuation limit cannot look like the handoff of the unanswered question", async () => {
  const { page: p, state } = open([chat()]);
  await settle();
  p.wait(600);
  assert.ok(p.press("liveAnswer", "yes"));
  await settle();
  assert.match(p.find(".link-status").textContent, /local link/);
  state.live.lastSeen = { at: new Date().toISOString(), project: "studio", tag: "one", reason: "limit" };
  await p.poll();
  assert.match(p.find(".link-stop").textContent, /8 replies/);
  assert.doesNotMatch(p.text(), /Waiting for a question/);
  assert.match(p.find(".link-status").textContent, /Previous reply.*#one.*local link/);
  assert.ok(!p.act("liveAnswer"));
  assert.equal(p.sent().length, 1);
});

test("the page says why it can no longer answer, what Enter does in Claude, and only that the local link has the reply", async () => {
  for (const [reason, said] of [["limit", /8 replies/], ["long", /20,000/]]) {
    for (const chats of [[], [chat()]]) {
      const { page: p, state } = open(chats);
      state.live.lastSeen = { at: new Date().toISOString(), project: "studio", tag: "ab12", reason };
      await settle();
      assert.match(p.find(".link-stop").textContent, said);
      assert.match(p.find(".link-stop").textContent, /#ab12/);
    }
  }
  const { page: p } = open([chat()]);
  await settle();
  assert.match(p.text(), /Enter there can queue another message/);
  assert.match(p.text(), /Esc in Claude/);
  assert.match(p.text(), /never approves tools/);
  p.wait(600);
  p.press("liveAnswer", "yes");
  await settle();
  assert.match(p.find(".link-status").textContent, /local link/);
});
