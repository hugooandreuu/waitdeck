import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createWaitdeck } from "../src/server.js";
import { buildState, collect } from "../src/state.js";
import { demoSessions } from "../src/demo.js";

const sent = [];
const adapter = {
  id: "t3", name: "T3 Code",
  detect: async () => ({ found: true, detail: null }),
  list: async () => demoSessions().filter((s) => s.harness === "t3"),
  send: async (env, id, text) => { sent.push([id, text]); return { result: "delivered", detail: null }; },
};
const env = { home: "/nowhere", platform: "linux", now: () => Date.now(), run: () => assert.fail("must not run anything") };
const open = createWaitdeck({ adapters: [adapter], env, allowReplies: true });
const readOnly = createWaitdeck({ adapters: [adapter], env });

before(async () => { await open.listen(0); await readOnly.listen(0); });
after(() => { open.server.close(); readOnly.server.close(); });

/** node:http instead of fetch, because fetch does not let a test lie about Host. */
function call(deck, path, { method = "GET", headers = {}, body } = {}) {
  const { port } = deck.server.address();
  return new Promise((ok, fail) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => ok({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
    });
    req.on("error", fail);
    req.end(body);
  });
}
const auth = (deck) => ({ Authorization: `Bearer ${deck.token}` });
const post = (deck, data, extra = {}) => call(deck, "/api/send", {
  method: "POST", body: typeof data === "string" ? data : JSON.stringify(data),
  headers: { ...auth(deck), Origin: `http://127.0.0.1:${deck.server.address().port}`, "Content-Type": "application/json", ...extra },
});

test("listens on this computer only", () => assert.equal(open.server.address().address, "127.0.0.1"));

test("reading needs the token", async () => {
  assert.equal((await call(open, "/api/state")).status, 401);
  assert.equal((await call(open, "/api/state", { headers: { Authorization: "Bearer nope" } })).status, 401);
  assert.equal((await call(open, `/api/state?t=${open.token}`)).status, 401);
  assert.equal((await call(open, "/api/state", { headers: auth(readOnly) })).status, 401);
  assert.equal((await call(open, "/api/state", { headers: auth(open) })).status, 200);
});

test("another host name or another website is turned away even with the token", async () => {
  assert.equal((await call(open, "/api/state", { headers: { ...auth(open), Host: "evil.example" } })).status, 403);
  assert.equal((await call(open, "/", { headers: { Host: "evil.example" } })).status, 403);
  assert.equal((await call(open, "/api/state", { headers: { ...auth(open), Origin: "https://evil.example" } })).status, 403);
  assert.equal((await call(open, "/api/state", { headers: { ...auth(open), Origin: "null" } })).status, 403);
});

test("only the listed files are served", async () => {
  for (const path of ["/../package.json", "/%2e%2e/package.json", "/src/server.js", "/__proto__", "/constructor"]) {
    assert.equal((await call(open, path)).status, 404, path);
  }
});

test("every file the page loads is served", async () => {
  const page = (await call(open, "/")).text;
  const files = [...page.matchAll(/(?:src|href)="\/?([\w-]+\.(?:js|css))"/g)].map((m) => m[1]);
  assert.ok(files.includes("reply.js"));
  for (const f of files) assert.equal((await call(open, `/${f}`)).status, 200, f);
});

test("every answer carries the strict policy", async () => {
  const { headers } = await call(open, "/api/state", { headers: auth(open) });
  assert.match(headers["content-security-policy"], /default-src 'none'/);
  assert.doesNotMatch(headers["content-security-policy"], /unsafe/);
  assert.equal(headers["access-control-allow-origin"], undefined);
  assert.equal(headers["cache-control"], "no-store");
});

test("replies are off unless asked for", async () => {
  const r = await post(readOnly, { id: "t3:checkout", text: "ok" });
  assert.equal(r.status, 403);
  assert.equal((await call(readOnly, "/api/state", { headers: auth(readOnly) })).json().repliesEnabled, false);
  assert.equal(sent.length, 0);
});

test("a reply reaches the adapter exactly as written", async () => {
  const text = `yes "$(rm -rf /)" & echo %PATH% \n línea ñ`;
  assert.deepEqual((await post(open, { id: "t3:checkout", text })).json(), { result: "delivered", detail: null });
  assert.deepEqual(sent.pop(), ["checkout", text]);
});

test("bad replies never reach the adapter", async () => {
  assert.equal((await post(open, { id: "t3:invented", text: "hi" })).status, 404);
  assert.equal((await post(open, { id: "t3:checkout", text: "  " })).status, 400);
  assert.equal((await post(open, { id: ["t3:checkout"], text: "hi" })).status, 400);
  assert.equal((await post(open, "null")).status, 400);
  assert.equal((await post(open, "{")).status, 400);
  assert.equal((await post(open, { id: "t3:checkout", text: "x".repeat(120_000) })).status, 413);
  assert.equal((await post(open, { id: "t3:checkout", text: "hi" }, { "Content-Type": "text/plain" })).status, 403);
  assert.equal((await post(open, { id: "t3:checkout", text: "hi" }, { Origin: "http://localhost:1" })).status, 403);
  assert.equal(sent.length, 0);
});

test("one broken adapter does not take the others down, and its message stays here", async () => {
  const broken = { ...adapter, id: "x", name: "X", list: async () => { throw new Error("secret path"); } };
  const slow = { ...adapter, id: "y", name: "Y", list: () => new Promise(() => {}) };
  const r = await collect([broken, slow, adapter], env, 50);
  assert.deepEqual(r.adapters.map((a) => a.error), ["unreadable", "timeout", null]);
  assert.ok(r.sessions.length > 0);
  assert.doesNotMatch(JSON.stringify(r.adapters), /secret/);
});

const state = (sessions) => buildState({ sessions, adapters: [], version: "0", demo: false, repliesEnabled: false, now: Date.now() });

test("the inbox keeps T3 project and folder identities apart without exposing the place or changing receipts", () => {
  const root = demoSessions()[0];
  const row = (n, projectId, groupId) => ({ ...root, id: "t3:" + n, project: "Posters",
    place: { projectName: "Studio", groupName: "Posters", projectId, groupId,
      environmentId: "private-env", nextAccount: "private-account", accounts: ["private-login"] } });
  const a = row(0, "private-a", "private-1");
  const rows = [a, row(1, "private-b", "private-1"), row(2, "private-a", "private-2"), row(3, "private-a", "private-1")];
  const [x, y, z, same] = state(rows).sessions;
  assert.equal(x.nav?.project, "Studio");
  assert.equal(x.nav.folder, "Posters");
  assert.notEqual(x.nav.key, y.nav.key);
  assert.notEqual(x.nav.folderKey, z.nav.folderKey);
  assert.deepEqual(x.nav, same.nav);
  assert.equal(x.rev, state([{ ...a, place: undefined }]).sessions[0].rev);
  assert.doesNotMatch(JSON.stringify(x), /private-|[Ee]nvironmentId|groupId|nextAccount|"place"/);
  assert.deepEqual(state(rows.toReversed()).sessions.at(-1).nav, x.nav);
});

test("the map can draw an actual chain of helpers without treating any helper as a recipient", () => {
  const [s] = demoSessions();
  const worker = (id, parentId, state) => ({ ...s, id, parentId, state, lastText: "private-answer", tasks: [
    { status: "completed", text: "private-step" }, { status: "in_progress", text: "private-work" }] });
  const rows = state([s, worker("leaf", "middle", "waiting_permission"), worker("middle", s.id, "working")]).sessions;
  assert.equal(rows.length, 1);
  const [leaf, middle] = rows[0].children;
  assert.equal(leaf.parentId, middle.id);
  assert.deepEqual(middle.progress, { done: 1, total: 2 });
  assert.equal(rows[0].urgency.childId, leaf.id);
  assert.doesNotMatch(JSON.stringify(rows[0].children), /private-|reply|nativeId|lastText/);
});

test("helpers hang from the session that launched them, whatever the depth", () => {
  const all = demoSessions();
  const grandchild = { ...all.find((s) => s.id === "t3:load"), id: "t3:deep", nativeId: "deep", parentId: "t3:backfill" };
  const { sessions } = state([...all, grandchild]);
  assert.deepEqual(sessions.find((s) => s.id === "t3:sessions").children.map((c) => c.id), ["t3:backfill", "t3:load", "t3:deep"]);
  assert.ok(!sessions.some((s) => s.id === "t3:deep"));
  assert.ok(sessions.every((s) => !("edits" in s)));
});

test("a closed helper that was left asking does not hold its parent, and one that ended well is still listed", () => {
  const all = demoSessions().map((s) => (s.id === "t3:load" ? { ...s, state: "waiting_input", closed: true } : s.id === "t3:backfill" ? { ...s, state: "done", closed: true } : s));
  const parent = state(all).sessions.find((s) => s.id === "t3:sessions");
  assert.deepEqual(parent.children.map((c) => c.id), ["t3:backfill"]);
  assert.equal(parent.urgency.childId, undefined);
});

test("a helper stuck on a permission makes its parent urgent", () => {
  const all = demoSessions().map((s) => (s.id === "t3:load" ? { ...s, state: "waiting_permission" } : s));
  const parent = state(all).sessions.find((s) => s.id === "t3:sessions");
  assert.equal(parent.urgency.level, 3);
  assert.equal(parent.urgency.childId, "t3:load");
});

test("a loop of parents hangs nothing and hides nobody", () => {
  const [a, b] = demoSessions();
  const { sessions } = state([{ ...a, parentId: b.id }, { ...b, parentId: a.id }]);
  assert.equal(sessions.length, 2);
});

test("the same try asked twice is sent once; a new try is sent again", async () => {
  const id = (await call(open, "/api/state", { headers: auth(open) })).json().sessions.find((s) => s.reply !== "none").id, before = sent.length;
  const all = await Promise.all([post(open, { id, text: "go", attempt: "a1" }), post(open, { id, text: "go", attempt: "a1" })]);
  assert.deepEqual(all.map((r) => r.json().result), ["delivered", "delivered"]);
  assert.equal(sent.length, before + 1);
  await post(open, { id, text: "go", attempt: "a2" });
  assert.equal(sent.length, before + 2);
});

test("a page that was looking at the server before this one sends nothing until it looks again", async () => {
  const { run } = (await call(open, "/api/state", { headers: auth(open) })).json(), before = sent.length;
  const body = { id: "t3:checkout", text: "go on", attempt: "after a restart" };
  for (const seen of ["another", null, 7, ""]) {
    const late = await post(open, { ...body, run: seen });
    assert.deepEqual([late.status, late.json()], [409, { error: "changed" }]);
  }
  assert.equal(sent.length, before);
  assert.equal((await post(open, { ...body, run })).json().result, "delivered");
  assert.equal(sent.length, before + 1);
});

test("a reply to something the agent no longer says does not go out", async () => {
  let list = demoSessions().filter((s) => s.harness === "t3"), got = 0;
  const deck = createWaitdeck({ adapters: [{ ...adapter, list: async () => list, send: async () => { got++; return { result: "delivered", detail: null }; } }], env, allowReplies: true });
  await deck.listen(0);
  try {
    const find = async () => (await call(deck, "/api/state", { headers: auth(deck) })).json().sessions.find((s) => s.id === "t3:checkout");
    const { id, rev } = await find();
    assert.equal((await post(deck, { id, text: "yes", rev, attempt: "one" })).json().result, "delivered");
    list = list.map((s) => (s.id === id ? { ...s, lastText: "Something else. Should I delete it?" } : s)); // the page has not read it yet
    const late = await post(deck, { id, text: "yes", rev, attempt: "two" });
    assert.deepEqual([late.status, late.json()], [409, { error: "changed", detail: "not_sent" }]);
    assert.equal(got, 1);
    assert.equal((await post(deck, { id, text: "yes", rev, attempt: "one" })).json().result, "delivered"); // what became of the first try
    assert.equal(got, 1);
    const now = await find();
    assert.notEqual(now.rev, rev);
    await post(deck, { id, text: "no", rev: now.rev, attempt: "three" });
    assert.equal(got, 2);
    assert.equal((await post(deck, { id, text: "no", rev: 7 })).status, 400);
  } finally { deck.server.close(); }
});

test("an adapter that breaks halfway may have sent it: it is not tried again", async () => {
  let got = 0;
  const deck = createWaitdeck({ adapters: [{ ...adapter, send: async () => { got++; throw new Error("cut"); } }], env, allowReplies: true });
  await deck.listen(0);
  try {
    for (let i = 0; i < 2; i++) assert.equal((await post(deck, { id: "t3:checkout", text: "go", attempt: "x" })).json().detail, "check_thread_before_retry");
    assert.equal(got, 1);
  } finally { deck.server.close(); }
});

test("a try cannot be reused, forgotten while it is on its way, nor stuck after a sure failure", async () => {
  const got = [];
  let answer = async () => ({ result: "delivered", detail: null }), free;
  const deck = createWaitdeck({ adapters: [{ ...adapter, send: (e, id, text) => { got.push(text); return answer(); } }], env, allowReplies: true });
  await deck.listen(0);
  try {
    const go = (text, attempt, id = "t3:checkout") => post(deck, { id, text, attempt });
    await go("first", "r");
    assert.deepEqual([(await go("second", "r")).status, (await go("first", "r", "t3:zoom")).status, (await go("x", "a".repeat(65))).status], [409, 409, 400]);
    assert.deepEqual(got, ["first"]);

    answer = () => new Promise((ok) => { free = () => ok({ result: "delivered", detail: null }); });
    const slow = go("slow", "p");
    while (!free) await new Promise((ok) => setTimeout(ok, 5));
    answer = async () => ({ result: "delivered", detail: null });
    for (let i = 0; i < 101; i++) await go("n", `n${i}`);
    const again = go("slow", "p");
    free();
    await Promise.all([slow, again]);
    assert.equal(got.filter((t) => t === "slow").length, 1);

    for (const [detail, times] of [["send_failed", 2], ["check_thread_before_retry", 1]]) {
      answer = async () => ({ result: "failed", detail });
      await go(detail, detail);
      await go(detail, detail);
      assert.equal(got.filter((t) => t === detail).length, times, detail);
    }
  } finally { deck.server.close(); }
});

const until = async (body, options) => {
  const deck = createWaitdeck({ env, allowReplies: true, ...options });
  await deck.listen(0);
  try { await body(deck, async () => (await call(deck, "/api/state", { headers: auth(deck) })).json()); } finally { deck.server.close(); }
};

test("what may have gone out is remembered however many tries come after", async () => {
  const got = [];
  await until(async (deck) => {
    const go = (text, attempt) => post(deck, { id: "t3:checkout", text, attempt });
    await go("first", "first");
    for (let i = 0; i < 150; i++) await go("other", `n${i}`);
    assert.equal((await go("first", "first")).json().result, "delivered");
    assert.equal(got.filter((t) => t === "first").length, 1);
  }, { adapters: [{ ...adapter, send: async (e, id, text) => { got.push(text); return { result: "delivered", detail: null }; } }] });
});

test("the last look before sending asks only that tool, for that session, and without it nothing goes out", async () => {
  const [one] = demoSessions().filter((s) => s.id === "t3:checkout");
  let now = one, got = 0, slow = false, broken = false;
  const start = performance.now();
  const other = { id: "claude", name: "Claude Code", detect: async () => ({ found: true, detail: null }), list: async () => (slow ? new Promise(() => {}) : []) };
  await until(async (deck, state) => {
    const { rev, id } = (await state()).sessions[0];
    slow = true;
    now = { ...one, moment: "a new message" };
    assert.equal((await post(deck, { id, text: "yes", rev, attempt: "a" })).status, 409);
    broken = true;
    assert.deepEqual((await post(deck, { id, text: "yes", rev, attempt: "b" })).json(), { result: "failed", detail: "send_failed" });
    assert.equal(got, 0);
    broken = false; now = one;
    assert.equal((await post(deck, { id, text: "yes", rev, attempt: "b" })).json().result, "delivered");
    now = null;
    assert.equal((await post(deck, { id, text: "yes", rev: "a later one", attempt: "c" })).status, 404);
    assert.equal(got, 1);
    assert.ok(performance.now() - start < 5000, "a slow tool does not hold back a reply to another");
  }, { adapters: [{ ...adapter, list: async () => [one], send: async () => { got++; return { result: "delivered", detail: null }; },
    read: async (e, nativeId) => { assert.equal(nativeId, one.nativeId); if (broken) throw new Error("busy"); return now; } }, other] });
});

test("the page is told which run it talks to, and not what only the server needs", async () => {
  const runs = [];
  for (let i = 0; i < 2; i++) await until(async (deck, state) => {
    const s = await state();
    runs.push(s.run);
    assert.equal(s.sessions.some((x) => "moment" in x || "edits" in x), false);
  }, { adapters: [{ ...adapter, list: async () => demoSessions().map((s) => ({ ...s, moment: "secret" })) }] });
  assert.ok(runs[0]);
  assert.notEqual(runs[0], runs[1]);
});

test("two tabs that answer the same thing send one reply, and a doubt is told to both", async () => {
  let list = demoSessions().filter((s) => s.id === "t3:checkout"), got = [], answer = async () => ({ result: "delivered", detail: null });
  await until(async (deck, state) => {
    const { id, rev, run } = { ...(await state()).sessions[0], run: (await state()).run };
    const go = (attempt, more) => post(deck, { id, text: attempt, rev, run, attempt, ...more }).then((r) => r.json());
    const both = await Promise.all([go("a"), go("b")]);
    assert.deepEqual(both, [{ result: "delivered", detail: null }, { error: "changed", detail: "not_sent" }]);
    assert.deepEqual(got, ["a"]);

    // It moved on and came back (the queued message was taken out): it can be answered again.
    const before = list;
    list = [{ ...list[0], moment: "another" }];
    await post(deck, { id, text: "x", rev, attempt: "late" }); await state();
    list = before;
    await post(deck, { id, text: "x", rev: "old", attempt: "late2" }); await state();
    got = [];
    answer = async () => ({ result: "failed", detail: "check_thread_before_retry" });
    for (const tab of ["one", "two"]) assert.equal((await go(tab)).detail, "check_thread_before_retry");
    assert.deepEqual(got, ["one"]);
    assert.equal((await go("three", { over: "somebody else's" })).detail, "check_thread_before_retry");
    answer = async () => ({ result: "delivered", detail: null });
    assert.equal((await go("four", { over: "two" })).result, "delivered"); // its person looked: it was not there
    assert.deepEqual(await go("five", { over: "one" }), { error: "changed", detail: "not_sent" }); // and by then the other tab is late
    assert.deepEqual(got, ["one", "four"]);
  }, { adapters: [{ ...adapter, list: async () => list, send: async (e, id, text) => { got.push(text); return answer(); } }] });
});

test("a sure failure in one tab leaves the other free to send", async () => {
  const got = [], list = demoSessions();
  await until(async (deck, state) => {
    const { id, rev } = (await state()).sessions.find((s) => s.id === "t3:checkout");
    const [a, b] = await Promise.all(["a", "b"].map((attempt) => post(deck, { id, text: attempt, rev, attempt })));
    assert.deepEqual([a.json().detail, b.json().result], ["send_failed", "delivered"]);
    assert.deepEqual(got, ["a", "b"]);
  }, { adapters: [{ ...adapter, list: async () => list, send: async (e, id, text) => { got.push(text); return got.length === 1 ? { result: "failed", detail: "send_failed" } : { result: "delivered", detail: null }; } }] });
});

test("a late reply to an earlier moment does not open the way to a second one now", async () => {
  const [one] = demoSessions().filter((s) => s.id === "t3:checkout"), got = [];
  let list = [one];
  await until(async (deck, state) => {
    const { id, rev: old } = (await state()).sessions[0];
    list = [{ ...one, moment: "next" }];
    await post(deck, { id, text: "x", rev: old, attempt: "early" }); // turned away, and the page reads again
    const { rev } = (await state()).sessions[0];
    assert.equal((await post(deck, { id, text: "yes", rev, attempt: "a" })).json().result, "delivered");
    assert.equal((await post(deck, { id, text: "yes", rev: old, attempt: "b" })).status, 409);
    await state();
    assert.equal((await post(deck, { id, text: "yes", rev, attempt: "c" })).status, 409);
    assert.deepEqual(got, ["yes"]);
  }, { adapters: [{ ...adapter, list: async () => list, send: async (e, id, text) => { got.push(text); return { result: "delivered", detail: null }; } }] });
});

test("a tab stopped by the doubt of another is told which text is in doubt", async () => {
  const list = demoSessions();
  await until(async (deck, state) => {
    const { id, rev } = (await state()).sessions.find((s) => s.id === "t3:checkout");
    await post(deck, { id, text: "Yes", rev, attempt: "a" });
    assert.equal((await post(deck, { id, text: "No", rev, attempt: "b" })).json().text, "Yes");
  }, { adapters: [{ ...adapter, list: async () => list, send: async () => ({ result: "failed", detail: "check_thread_before_retry" }) }] });
});

test("a session closed and opened again is still at the moment that was answered", async () => {
  const [one] = demoSessions().filter((s) => s.id === "t3:checkout"), got = [];
  let list = [one];
  await until(async (deck, state) => {
    const { id, rev } = (await state()).sessions[0], stale = () => post(deck, { id, text: "x", rev: "old", attempt: "stale" }); // makes the next reading a new one
    assert.equal((await post(deck, { id, text: "Yes", rev, attempt: "a" })).json().result, "delivered");
    list = [{ ...one, closed: true, reply: "none" }]; await stale(); await state();
    list = [one]; await stale(); await state();
    assert.equal((await post(deck, { id, text: "Yes", rev, attempt: "b" })).status, 409);
    assert.deepEqual(got, ["Yes"]);
  }, { adapters: [{ ...adapter, list: async () => list, send: async (e, id, text) => { got.push(text); return { result: "delivered", detail: null }; } }] });
});

test("a try stopped by the doubt of another never goes out later, even if the session comes back", async () => {
  const [one] = demoSessions().filter((s) => s.id === "t3:checkout"), got = [];
  let list = [one];
  await until(async (deck, state) => {
    const { id, rev } = (await state()).sessions[0], stale = () => post(deck, { id, text: "x", rev: "old", attempt: "stale" }); // makes the next reading a new one
    const go = async (attempt) => (await post(deck, { id, text: "Yes", rev, attempt })).json();
    await go("a");
    assert.equal((await go("b")).text, "Yes");
    list = [{ ...one, moment: "another" }]; await stale(); await state();
    list = [one]; await stale(); await state();
    assert.deepEqual(await go("b"), { error: "changed", detail: "not_sent" });
    assert.deepEqual(got, ["Yes"]);
    await go("c"); // a new one is somebody answering again
    assert.deepEqual(got, ["Yes", "Yes"]);
  }, { adapters: [{ ...adapter, list: async () => list, send: async (e, id, text) => { got.push(text); return { result: "failed", detail: "check_thread_before_retry" }; } }] });
});

test("a try that was told it did not go out never does, whatever stopped it", async () => {
  const [one] = demoSessions().filter((s) => s.id === "t3:checkout"), no = { error: "changed", detail: "not_sent" };
  for (const doubt of [false, true]) {
    const got = [];
    let list = [one], result = doubt ? { result: "failed", detail: "check_thread_before_retry" } : { result: "delivered", detail: null };
    await until(async (deck, state) => {
      const { id, rev } = (await state()).sessions[0], stale = () => post(deck, { id, text: "x", rev: "old", attempt: `${Math.random()}` }); // makes the next reading a new one
      const go = async (attempt, over) => (await post(deck, { id, text: `Yes ${attempt}`, rev, attempt, over })).json();
      await go("a");
      const b = await go("b");
      if (doubt) {
        assert.equal(b.text, "Yes a");
        result = { result: "delivered", detail: null };
        assert.equal((await go("c", "b")).result, "delivered");
        assert.deepEqual(await go("b"), no);
      } else assert.deepEqual(b, no);
      const sent = [...got];
      list = [{ ...one, moment: "another" }]; await stale(); await state();
      list = [one]; await stale(); await state();
      assert.deepEqual(await go("b"), no);
      assert.deepEqual(got, sent);
      assert.equal((await go("d")).result, "delivered"); // a new one is somebody answering again
    }, { adapters: [{ ...adapter, list: async () => list, send: async (e, id, text) => { got.push(text); return result; } }] });
  }
});
