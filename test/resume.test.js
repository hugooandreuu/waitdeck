import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import claude from "../src/adapters/claude.js";
import codex from "../src/adapters/codex.js";
import { localTools } from "../src/adapters/resume.js";
import { createWaitdeck } from "../src/server.js";

const id = "11111111-2222-4333-8444-555555555555", last = "22222222-2222-4333-8444-555555555555";
const next = "33333333-2222-4333-8444-555555555555", text = "--model x\n\"` & $HOME; sí";
const timestamp = new Date().toISOString();
const line = obj => JSON.stringify({ timestamp, ...obj }) + "\n";
const event = (type, extra) => line({ type: "event_msg", payload: { type, ...extra } });
const answer = "Should I include the comparison?";

function fixture(t, adapter, options = {}) {
  const home = mkdtempSync(join(tmpdir(), "wd-resume-")), cwd = join(home, "group", "Año 1");
  t.after(() => rm(home, { recursive: true, force: true }));
  mkdirSync(cwd, { recursive: true });
  const claudeRow = (type, extra) => line({ type, cwd, entrypoint: "cli", sessionId: id, ...extra });
  const file = adapter === claude ? join(home, ".claude", "projects", "demo", id + ".jsonl")
    : join(home, ".codex", "sessions", "2026", "12", "27", "rollout-date-" + id + ".jsonl");
  mkdirSync(dirname(file), { recursive: true });
  const log = adapter === claude ?
    claudeRow("user", { message: { content: "Plan" } }) +
    claudeRow("assistant", { uuid: last, message: { content: answer, stop_reason: "end_turn" } }) :
    line({ type: "session_meta", payload: { id, cwd, originator: "codex_cli_rs", source: "cli", ...options.meta } }) +
    event("task_started", { turn_id: last }) + event("user_message", { message: "Plan" }) +
    event("task_complete", { turn_id: last, last_agent_message: answer });
  writeFileSync(file, log);
  const calls = [], requests = [];
  const env = {
    home, now: Date.now, platform: process.platform, local: { ...localTools(cwd, "", home), claude: "fixture-claude", codex: "fixture-codex" },
    async run(cmd, args, opts) {
      if (args[0] === "agents" || args.at(-1) === "claude agents --json") return { code: 0, stdout: JSON.stringify(options.live ?? []) };
      calls.push({ cmd, args, opts });
      return options.result ?? { code: 0, stdout: JSON.stringify({ type: "result", session_id: id, subtype: "success", is_error: false }) };
    },
    startCodex(cmd, args, opts) {
      calls.push({ cmd, args, opts });
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {
        if (options.hold) { options.hold(child); return false; }
        queueMicrotask(() => child.emit("close", 0));
        return true;
      } });
      child.stdin.setEncoding("utf8").on("data", data => {
        const row = JSON.parse(data);
        requests.push(row);
        if (!row.id) return;
        const result = {
          initialize: { userAgent: "fixture" },
          "thread/resume": { thread: { id, path: file, cwd, source: "cli", originator: "codex_cli_rs", status: { type: "idle" }, ...options.thread },
            cwd, approvalPolicy: "never", sandbox: { type: "readOnly", networkAccess: false }, ...options.policy },
          "thread/turns/list": { data: [{ id: last, status: "completed", ...options.turn }] },
          "turn/start": { turn: { id: next } },
        }[row.method];
        queueMicrotask(() => {
          if (options.pauseAt === row.method) { options.paused(child); return; }
          if (row.method === "thread/turns/list" && options.notice) child.stdout.write(line(options.notice));
          if (row.method === "thread/turns/list" && options.change) appendFileSync(file, event("task_started", { turn_id: next }));
          child.stdout.write(line({ id: row.id, result }));
          if (row.method !== "turn/start") return;
          options.duringTurn?.();
          child.stdout.write(line({ method: "turn/completed", params: { threadId: id, turn: { id: next, status: "completed" }, ...options.done } }));
          if (!options.hold) child.emit("close", 0);
        });
      });
      return child;
    },
  };
  async function open(allowReplies = true) {
    const deck = createWaitdeck({ adapters: [adapter], env, allowReplies });
    const { origin } = new URL(await deck.listen(0));
    t.after(() => deck.server.close());
    const headers = { origin, Authorization: "Bearer " + deck.token, "content-type": "application/json" };
    const state = await (await fetch(origin + "/api/state", { headers })).json();
    assert.ok(state.sessions, JSON.stringify(state));
    const [s] = state.sessions;
    const post = async (overrides = {}, extra = {}) => {
      const body = JSON.stringify({ id: s.id, rev: s.rev, run: state.run, text, attempt: "first", ...overrides });
      return (await fetch(origin + "/api/send", { method: "POST", headers: { ...headers, ...extra }, body })).json();
    };
    const receipt = async (overrides = {}, extra = {}) => {
      const body = JSON.stringify({ id: s.id, rev: s.rev, run: state.run, attempt: "first", ...overrides });
      return fetch(origin + "/api/receipt", { method: "POST", headers: { ...headers, ...extra }, body });
    };
    const terminal = async (overrides = {}, signal) => {
      const body = JSON.stringify({ id: s.id, rev: s.rev, run: state.run, ...overrides });
      return fetch(origin + "/api/terminal", { method: "POST", headers, body, signal });
    };
    const refresh = async () => (await fetch(origin + "/api/state", { headers })).json();
    const cancel = async (overrides = {}, extra = {}) => {
      const body = JSON.stringify({ id: s.id, rev: s.rev, run: state.run, attempt: "first", ...overrides });
      return fetch(origin + "/api/cancel", { method: "POST", headers: { ...headers, ...extra }, body });
    };
    return { s, post, receipt, terminal, state, refresh, cancel, server: deck.server };
  }
  return { env, open, file, log, calls, requests, claudeRow };
}

for (const adapter of [claude, codex]) {
  test(adapter.id + " resume-here rejects a different directory at the same path even after refresh", async t => {
    const f = fixture(t, adapter), { home, local } = f.env;
    f.env.local = { ...localTools(local.cwd, "", home), [adapter.id]: local[adapter.id] };
    assert.equal((await f.open()).s.reply, "now");
    renameSync(local.cwd, local.cwd + "-old");
    mkdirSync(local.cwd);
    const fresh = await f.open();
    assert.equal(fresh.s.reply, "none");
    assert.equal(fresh.s.resumeBlock, "folder");
    assert.notEqual((await fresh.post()).result, "delivered");
    assert.equal(f.calls.length, 0);
  });

  test(adapter.id + " starts a single native Yes in the right folder, even across tabs and exit", async t => {
    const f = fixture(t, adapter), child = new EventEmitter(), started = [];
    writeFileSync(f.file, f.log.replace(answer, "¿Preparo el animado de fin de año para el martes 29?"));
    f.env.terminal = (...args) => { started.push(args); queueMicrotask(() => child.emit("spawn")); return child; };
    const go = { startYes: true };
    const off = await f.open();
    assert.equal((await off.terminal(go)).status, 403);
    f.env.startOnYes = true;
    const a = await f.open(), b = await f.open();
    assert.equal(a.state.startOnYes, true);
    assert.equal((await a.terminal({ ...go, rev: "old" })).status, 409);
    assert.equal((await a.terminal({ ...go, text: "--bad" })).status, 400);
    assert.equal(started.length, 0);
    const results = await Promise.all([a.terminal(go), a.terminal(go)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    assert.equal((await a.refresh()).terminalStarted, true);
    assert.deepEqual(started, [[f.env.local[adapter.id], [adapter === claude ? "--resume" : "resume", id, "Sí"], { cwd: f.env.local.cwd, stdio: "inherit", shell: false }]]);
    child.emit("close", 1);
    assert.equal((await a.refresh()).sessions[0].resumeBlock, "check");
    assert.equal((await f.open()).s.resumeBlock, "check");
    assert.equal((await b.terminal(go)).status, 409);
    assert.notEqual((await b.post()).result, "delivered");
    assert.equal(started.length, 1);
    assert.equal(f.calls.length, 0);
  });

  test(adapter.id + " cannot start Yes for two questions or for free text", async t => {
    const f = fixture(t, adapter);
    f.env.startOnYes = true;
    f.env.terminal = () => { throw Error("must not start"); };
    for (const message of ["Should I deploy? Should I delete the old site?", "What time should we start?",
      "Should I deploy?\n\n## Should I delete the old site?", "Should I run " + "old tests ".repeat(55) + "and delete all files?"]) {
      writeFileSync(f.file, f.log.replace(answer, message));
      const a = await f.open();
      assert.equal((await a.terminal({ startYes: true })).status, 409);
    }
  });

  test(adapter.id + " replies from a trusted tree use the session folder, never a request path", async t => {
    const f = fixture(t, adapter), { home, local } = f.env;
    f.env.local = { ...localTools(null, "", home, [dirname(local.cwd)]), [adapter.id]: local[adapter.id] };
    const { s, post } = await f.open();
    assert.equal(s.reply, "now");
    assert.equal((await post({ cwd: home, command: "other" })).result, "delivered");
    assert.equal(f.calls[0].opts.cwd, local.cwd);
    assert.equal(f.calls[0].cmd, local[adapter.id]);
  });

  test(adapter.id + " refuses a project replaced after the page opened", async t => {
    const f = fixture(t, adapter), { home, local } = f.env;
    f.env.local = { ...localTools(null, "", home, [dirname(local.cwd)]), [adapter.id]: local[adapter.id] };
    const { s, post } = await f.open();
    assert.equal(s.reply, "now");
    renameSync(local.cwd, local.cwd + "-old");
    mkdirSync(local.cwd);
    assert.equal((await post()).error, "changed");
    assert.equal(f.calls.length, 0);
  });

  test(adapter.id + " opens the selected native chat with no prompt, holds the turn and releases it on exit", async t => {
    const f = fixture(t, adapter), child = new EventEmitter(), started = [];
    f.env.terminal = (...args) => { started.push(args); queueMicrotask(() => child.emit("spawn")); return child; };
    const a = await f.open(), b = await f.open();
    assert.equal(a.state.terminalEnabled, true);
    assert.equal((await a.terminal({ rev: "old" })).status, 409);
    assert.equal((await a.terminal({ run: "old" })).status, 409);
    assert.equal((await a.terminal({ id: "t3:" + id })).status, 400);
    assert.equal(started.length, 0);
    assert.equal((await a.terminal({ text, cwd: "elsewhere" })).status, 200);
    assert.deepEqual(started[0], [f.env.local[adapter.id], [adapter === claude ? "--resume" : "resume", id], { cwd: f.env.local.cwd, stdio: "inherit", shell: false }]);
    assert.equal((await a.terminal()).status, 409);
    assert.equal((await b.terminal()).status, 409);
    assert.notEqual((await b.post()).result, "delivered");
    assert.equal(f.calls.length, 0);
    assert.equal(started.length, 1);
    child.emit("close", 0);
    assert.equal((await a.post()).result, "delivered");
  });

  test(adapter.id + " requires both flags, the exact folder and a current page", async t => {
    const f = fixture(t, adapter), { env } = f;
    assert.equal((await adapter.list({ ...env, local: undefined }))[0].reply, "none");
    assert.equal((await adapter.list({ ...env, local: { ...env.local, cwd: env.home } }))[0].reply, "none");
    assert.equal((await (await f.open(false)).post()).error, "replies_off");
    const { s, post } = await f.open();
    assert.equal(s.reply, "now");
    assert.equal(s.moment, undefined);
    for (const prop of ["rev", "run", "attempt"]) assert.equal((await post({ [prop]: undefined })).error, "changed");
    assert.equal((await post({ attempt: "other", id: adapter.id + ":" + next })).error, "unknown_session");
    appendFileSync(f.file, adapter === claude ? f.claudeRow("user", { message: { content: "again" } }) : event("task_started", { turn_id: next }));
    assert.equal((await post({ attempt: "stale" })).error, "changed");
    assert.equal(f.calls.length, 0);
  });

  test(adapter.id + " a receipt lookup cannot start a turn or confirm another attempt", async t => {
    const f = fixture(t, adapter), { post, receipt } = await f.open();
    assert.equal((await receipt()).status, 404);
    assert.equal(f.calls.length, 0);
    const sent = await post();
    assert.equal(sent.result, "delivered");
    assert.deepEqual(await (await receipt()).json(), sent);
    for (const field of ["run", "id", "rev", "attempt"]) assert.equal((await receipt({ [field]: "other" })).status, 404);
    assert.equal(f.calls.length, 1);
    if (adapter === claude) assert.equal(f.calls[0].opts.timeoutMs, 30 * 60_000);
  });

  test(adapter.id + " delivers once across tabs, processes, restart and a later title change", async t => {
    const f = fixture(t, adapter), a = await f.open(), b = await f.open();
    const replies = await Promise.all([a.post(), a.post(), b.post()]);
    assert.deepEqual(replies[0], replies[1]);
    assert.deepEqual([replies[0].result, replies[2].result].sort(), ["delivered", "failed"]);
    appendFileSync(f.file, line({ type: "custom-title", customTitle: "new" }));
    const c = await f.open();
    assert.equal((await c.post()).detail, "check_thread_before_retry");
    assert.equal((await c.post({ attempt: "again", over: "first" })).detail, "check_thread_before_retry");
    assert.equal(f.calls.length, 1);
    const [{ cmd, args, opts }] = f.calls;
    assert.equal(cmd, "fixture-" + adapter.id);
    assert.ok(!JSON.stringify(args).includes("--model"));
    assert.equal(opts.cwd, f.env.local.cwd);
    if (adapter === claude) {
      assert.equal(opts.input, text);
      assert.equal(args[args.indexOf("--resume") + 1], id);
      assert.ok(args.includes("--safe-mode") && args.includes("dontAsk"));
      assert.equal(args[args.indexOf("--tools") + 1], "");
    } else {
      assert.deepEqual(args, ["app-server", "--listen", "stdio://"]);
      assert.deepEqual(f.requests.map(r => r.method), ["initialize", "initialized", "thread/resume", "thread/turns/list", "turn/start"]);
      assert.equal(f.requests[2].params.threadId, id);
      assert.equal(f.requests.at(-1).params.input[0].text, text);
      assert.equal(f.requests.at(-1).params.threadId, id);
      assert.equal(f.requests.at(-1).params.sandboxPolicy.type, "readOnly");
    }
  });

  test(adapter.id + " rejects duplicate transcripts including a second copy added after reading", async t => {
    const f = fixture(t, adapter), { post } = await f.open();
    const copy = join(dirname(f.file), "..", adapter === claude ? "other" : "26", id + ".jsonl");
    mkdirSync(dirname(copy));
    copyFileSync(f.file, copy);
    assert.equal((await adapter.list(f.env))[0].reply, "none");
    assert.notEqual((await post()).result, "delivered");
    assert.equal(f.calls.length, 0);
  });

  test(adapter.id + " keeps a partially written next message read-only", async t => {
    const f = fixture(t, adapter);
    appendFileSync(f.file, '{"type":"user","message":');
    const { s, post } = await f.open();
    assert.equal(s.reply, "none");
    assert.equal((await post()).result, "unsupported");
    assert.equal(f.calls.length, 0);
  });
}

test("Claude checks for a live session again and refuses malformed activity data", async t => {
  for (const live of [[{ sessionId: id, status: "idle" }], [{ sessionId: id, status: "waiting", waitingFor: "permission" }], {}, [{}]]) {
    const options = {}, f = fixture(t, claude, options), { post } = await f.open();
    options.live = live;
    assert.notEqual((await post()).result, "delivered");
    assert.equal(f.calls.length, 0);
  }
});

for (const pauseAt of ["thread/turns/list", "turn/start"]) {
  test("a stop request only affects the owning CLI attempt at " + pauseAt, { timeout: 8000 }, async t => {
    const started = Promise.withResolvers(), prefer = { Prefer: "respond-async" };
    let active, kills = 0;
    const f = fixture(t, codex, { pauseAt, paused: started.resolve, hold() { kills++; } });
    const a = await f.open(), readOnly = await f.open(false);
    assert.equal((await readOnly.cancel()).status, 403);
    assert.equal((await a.cancel()).status, 404);
    assert.equal(f.calls.length, 0);
    try {
      assert.deepEqual(await a.post({}, prefer), { result: "pending" });
      active = await started.promise;
      assert.equal((await a.cancel({}, { authorization: "Bearer wrong" })).status, 401);
      assert.equal((await a.cancel({}, { origin: "https://example.invalid" })).status, 403);
      for (const field of ["run", "rev", "id", "attempt"]) assert.notEqual((await a.cancel({ [field]: "other" })).status, 202);
      assert.equal((await a.cancel({ pid: 1234 })).status, 400);
      assert.deepEqual(await a.post({ attempt: "other-tab" }, prefer), { result: "pending" });
      assert.equal((await (await a.receipt({}, prefer)).json()).canStop, true);
      assert.equal((await (await a.receipt({ attempt: "other-tab" }, prefer)).json()).canStop, false);
      assert.notEqual((await a.cancel({ attempt: "other-tab" })).status, 202);
      assert.equal(kills, 0);
      assert.equal((await a.cancel()).status, 202);
      const receipt = await (await a.receipt()).json();
      const early = pauseAt === "thread/turns/list";
      assert.equal(receipt.detail, early ? "send_failed" : "check_thread_before_retry");
      const current = (await a.refresh()).sessions[0];
      assert.equal(current.reply, early ? "now" : "none");
      if (!early) assert.equal(current.resumeBlock, "check");
      assert.equal((await a.cancel()).status, 409);
      assert.equal(kills, 1);
      assert.equal(f.requests.filter(r => r.method === "turn/start").length, early ? 0 : 1);
      assert.deepEqual(await a.post(), receipt);
      assert.equal(f.calls.length, 1);
      if (!early) assert.equal((await (await f.open()).post({ attempt: "again" })).detail, "check_thread_before_retry");
    } finally { active?.emit("close", 1); }
  });
}

test("a stop during the last read leaves the CLI unstarted and the receipt definite", async t => {
  const f = fixture(t, claude), a = await f.open(), gate = Promise.withResolvers(), began = Promise.withResolvers();
  const run = f.env.run;
  f.env.run = async (...args) => { began.resolve(); await gate.promise; return run(...args); };
  try {
    assert.equal((await a.post({}, { Prefer: "respond-async" })).result, "pending");
    await began.promise;
    const rival = { attempt: "during-read", text: "Other tab" };
    assert.equal((await a.post(rival, { Prefer: "respond-async" })).result, "pending");
    assert.equal((await a.cancel()).status, 202);
    const pending = await (await a.receipt({}, { Prefer: "respond-async" })).json();
    assert.equal(pending.canStop, false);
    assert.equal(pending.stopping, true);
    gate.resolve();
    assert.equal((await (await a.receipt()).json()).detail, "not_sent");
    const waiting = await a.receipt({ attempt: rival.attempt });
    assert.deepEqual(await waiting.json(), { error: "changed", detail: "not_sent" });
    assert.equal(f.calls.length, 0);
    await a.post({ attempt: "fresh-confirmation" });
    assert.equal(f.calls.length, 1);
  } finally { gate.resolve(); }
});

test("a long CLI turn frees the HTTP connection for state, reload and a competing tab", async t => {
  const turn = Promise.withResolvers(), prefer = { Prefer: "respond-async" };
  const f = fixture(t, claude, { result: turn.promise }), { post, receipt } = await f.open();
  const ok = { code: 0, stdout: JSON.stringify({ type: "result", session_id: id, subtype: "success", is_error: false }) };
  const timer = setTimeout(() => turn.resolve(ok), 3000);
  t.after(() => { clearTimeout(timer); turn.resolve(ok); });
  assert.deepEqual(await post({}, prefer), { result: "pending" });
  assert.equal((await receipt({}, prefer)).status, 202);
  assert.deepEqual(await post({}, prefer), { result: "pending" });
  assert.deepEqual(await post({ attempt: "second", text: "Other tab" }, prefer), { result: "pending" });
  assert.equal((await receipt({ attempt: "second" }, prefer)).status, 202);
  turn.resolve(ok);
  assert.equal((await (await receipt()).json()).result, "delivered");
  assert.equal((await post({ rev: "newer" }, prefer)).error, "changed");
  const other = await receipt({ attempt: "second" });
  assert.equal(other.status, 409);
  assert.equal((await other.json()).detail, "not_sent");
  assert.equal(f.calls.length, 1);
});

test("a negative CLI receipt remains available after the adapter has already failed", async t => {
  const f = fixture(t, codex, { change: true }), { post, receipt } = await f.open();
  assert.equal((await post()).detail, "send_failed");
  const late = await receipt();
  assert.equal(late.status, 200);
  assert.equal((await late.json()).detail, "send_failed");
  assert.equal((await post({ text: "different" })).error, "attempt_reused");
  assert.equal((await post()).detail, "send_failed");
  assert.equal(f.calls.length, 1);
});

test("a second tab cannot claim the first tab's uncertain CLI delivery after a reload", async t => {
  const f = fixture(t, claude, { result: { code: 1, stdout: "" } }), { post, receipt } = await f.open();
  assert.equal((await post()).detail, "check_thread_before_retry");
  const second = { attempt: "second", text: "My other draft" };
  const expected = { error: "changed", detail: "not_sent" };
  assert.deepEqual(await post(second), expected);
  const response = await receipt({ attempt: second.attempt });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), expected);
  assert.equal(f.calls.length, 1);
});

test("Claude requires the original session receipt and keeps print replies in the interactive conversation", async t => {
  for (const result of [{ code: 0, stdout: JSON.stringify({ type: "result", session_id: next, subtype: "success", is_error: false }) },
    { code: 1, stdout: "" }, { code: 0, stdout: "{}", timedOut: true }]) {
    const f = fixture(t, claude, { result }), { post } = await f.open();
    assert.equal((await post()).detail, "check_thread_before_retry");
    assert.equal((await post({ attempt: "second", over: "first" })).detail, "check_thread_before_retry");
    assert.equal(f.calls.length, 1);
    appendFileSync(f.file, f.claudeRow("user", { entrypoint: "sdk-cli", message: { content: "Yes" } }) +
      f.claudeRow("assistant", { entrypoint: "sdk-cli", uuid: next, message: { content: "OK", stop_reason: "end_turn" } }));
    assert.equal((await claude.list(f.env))[0].lastText, "OK");
  }
});

test("Codex waits beyond setup time only after the new turn has started", async t => {
  const cancel = globalThis.clearTimeout;
  t.after(() => assert.equal(globalThis.clearTimeout, cancel, "HTTP cleanup must be able to cancel native timers"));
  const options = {}, f = fixture(t, codex, options);
  const [target] = await codex.list(f.env);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    options.duringTurn = () => t.mock.timers.tick(180_000);
    const result = await codex.send({ ...f.env, target }, id, text);
    assert.equal(result.result, "delivered");
    options.duringTurn = () => t.mock.timers.tick(30 * 60_000);
    assert.equal((await codex.send({ ...f.env, target }, id, text)).detail, "check_thread_before_retry");
  } finally {
    // Earlier HTTP clients can close while the fixture's asynchronous cleanup runs.
    t.mock.timers.reset();
  }
});

test("Codex releases no text to another thread, a working turn, unsafe settings or a changed log", async t => {
  for (const options of [{ thread: { id: next } }, { thread: { cwd: "elsewhere" } }, { thread: { path: "other" } },
    { thread: { status: { type: "active" } } }, { policy: { sandbox: { type: "dangerFullAccess" } } },
    { turn: { id: next } }, { turn: { status: "inProgress" } }, { change: true }]) {
    const f = fixture(t, codex, options), { post } = await f.open();
    assert.equal((await post()).detail, "send_failed");
    assert.equal(f.calls.length, 1);
    assert.ok(!f.requests.some(r => r.method === "turn/start"));
  }
});

test("Codex stops when the live origin differs or activity overtakes the last disk snapshot", async t => {
  for (const options of [{ thread: { source: "vscode" } }, { thread: { originator: "T3 Code" } },
    ...["turn/started", "turn/completed", "thread/status/changed"].map(method => ({
      notice: { method, params: { threadId: id, status: { type: "active" }, turn: { id: next } } },
    }))]) {
    const f = fixture(t, codex, options), { post } = await f.open();
    const result = await post();
    assert.equal(f.requests.some(r => r.method === "turn/start"), false, JSON.stringify(options));
    assert.equal(result.detail, "send_failed");
  }
});

test("Codex never mistakes another turn's completion for its own and leaves helpers read-only", async t => {
  for (const done of [{ threadId: last }, { turn: { id: last, status: "completed" } }, { turn: { id: next, status: "failed" } }]) {
    const f = fixture(t, codex, { done }), { post } = await f.open();
    assert.equal((await post()).detail, "check_thread_before_retry");
  }
  for (const source of ["exec", { subagent: { thread_spawn: { parent_thread_id: next } } }]) {
    const f = fixture(t, codex, { meta: { source } });
    assert.equal((await codex.list(f.env))[0].reply, "none");
  }
});

test("a command in the trusted project itself is never picked up as a local CLI", t => {
  const { env } = fixture(t, claude);
  const exe = join(env.local.cwd, process.platform === "win32" ? "claude.exe" : "claude");
  writeFileSync(exe, "", { mode: 0o755 });
  assert.equal(localTools(env.local.cwd, env.local.cwd, env.home).claude, undefined);
});

test("a trusted tree excludes lookalike names, links outside it and bundled executables", async t => {
  const f = fixture(t, claude), { home, local } = f.env;
  const other = local.cwd.slice(0, -1), outside = join(home, "outside");
  mkdirSync(other); mkdirSync(outside);
  const exe = join(other, process.platform === "win32" ? "claude.exe" : "claude");
  writeFileSync(exe, "", { mode: 0o755 });
  assert.equal(localTools(null, other, home, [other]).claude, undefined);
  const list = async () => (await claude.list(f.env))[0];
  f.env.local = { ...localTools(null, "", home, [other]), claude: local.claude };
  assert.equal((await list()).reply, "none");
  const link = join(other, "link");
  symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir");
  writeFileSync(f.file, f.log.replaceAll(JSON.stringify(local.cwd), JSON.stringify(link)));
  assert.equal((await list()).reply, "none");
});

test("a tree alias to the entire home is not a trusted project", t => {
  const { env } = fixture(t, claude), alias = join(env.home, "alias");
  symlinkSync(env.home, alias, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => localTools(null, "", env.home, [alias]));
});

test("an interactive thread remains locked after a new turn completes", async t => {
  const f = fixture(t, codex), child = new EventEmitter();
  f.env.terminal = () => { queueMicrotask(() => child.emit("spawn")); return child; };
  const a = await f.open();
  assert.equal((await a.terminal()).status, 200);
  appendFileSync(f.file, event("task_started", { turn_id: next }) + event("user_message", { message: "next" }) +
    event("task_complete", { turn_id: next, last_agent_message: "Ready?" }));
  const latest = (await codex.list(f.env))[0];
  assert.equal(latest.reply, "now");
  const { revisionOf } = await import("../src/state.js");
  assert.equal((await a.post({ rev: revisionOf(latest) })).error, "changed");
  assert.equal(f.calls.length, 0);
  child.emit("close", 0);
});

for (const adapter of [codex, claude]) {
  test(adapter.id + " print receipt or a failed signal cannot unlock a CLI chat before close", async t => {
    let active, launched = 0;
    const f = fixture(t, adapter, { hold(client) { active = client; } });
    const terminal = new EventEmitter();
    f.env.terminal = () => { launched++; queueMicrotask(() => terminal.emit("spawn")); return terminal; };
    const run = f.env.run;
    f.env.run = async (cmd, args, opts) => {
      if (!args.includes("-p")) return run(cmd, args, opts);
      active = new EventEmitter();
      opts.onClient?.(active);
      throw Error("stdin error, still alive");
    };
    try {
      const first = await f.open(), receipt = await first.post();
      if (adapter === codex) assert.equal(receipt.result, "delivered");
      else assert.equal(receipt.detail, "check_thread_before_retry");
      assert.ok(active);
      appendFileSync(f.file, adapter === codex
        ? event("task_started", { turn_id: next }) + event("user_message", { message: "Previous task" }) +
          event("task_complete", { turn_id: next, last_agent_message: "Should I include the graph?" })
        : f.claudeRow("user", { message: { content: "Previous task" } }) +
          f.claudeRow("assistant", { uuid: next, message: { content: "Should I include the graph?", stop_reason: "end_turn" } }));
      const other = await f.open();
      assert.equal(other.s.reply, "now");
      assert.notEqual(first.s.rev, other.s.rev);
      assert.equal((await other.terminal()).status, 409, adapter.id);
      assert.equal((await other.post()).detail, "not_sent", adapter.id);
      assert.equal(launched, 0);
      active.emit("close", 1);
      assert.equal((await other.terminal()).status, 200);
      assert.equal(launched, 1);
    } finally { active?.emit("close", 1); terminal.emit("close", 0); }
  });
}

test("a second server cannot resume the next turn of a still open interactive chat", async t => {
  const f = fixture(t, codex), children = [];
  f.env.startOnYes = true;
  f.env.terminal = () => {
    const child = new EventEmitter();
    children.push(child); queueMicrotask(() => child.emit("spawn")); return child;
  };
  t.after(() => children.forEach(c => c.emit("close", 0)));
  const a = await f.open();
  assert.equal((await a.terminal({ startYes: true })).status, 200);
  appendFileSync(f.file, event("task_started", { turn_id: next }) + event("user_message", { message: "Yes" }) +
    event("task_complete", { turn_id: next, last_agent_message: "Should I include the graph?" }));
  const b = await f.open();
  assert.equal((await b.terminal({ startYes: true })).status, 409);
  assert.equal((await b.post()).detail, "not_sent");
  assert.equal(f.calls.length, 0);
  assert.equal(children.length, 1);
  children[0].emit("close", 0);
  assert.equal((await b.terminal({ startYes: true })).status, 200);
  assert.equal(children.length, 2);
});

test("parallel projects share a terminal but never share a conversation lock or an affirmative", async t => {
  const f = fixture(t, claude), { home, local } = f.env, children = [], launches = [];
  const other = join(home, "group", "two");
  mkdirSync(other);
  f.env.local = { ...localTools(null, "", home, [dirname(local.cwd)]), claude: local.claude };
  writeFileSync(join(dirname(f.file), next + ".jsonl"), f.log.replaceAll(id, next).replaceAll(JSON.stringify(local.cwd), JSON.stringify(other)));
  f.env.startOnYes = true;
  f.env.terminal = (_, args, options) => {
    const child = new EventEmitter();
    launches.push([args, options.cwd]); children.push(child);
    queueMicrotask(() => child.emit("spawn")); return child;
  };
  t.after(() => children.forEach(c => c.emit("close", 0)));
  const a = await f.open(), b = await f.open();
  const choices = a.state.sessions.map(({ id, rev }) => ({ id, rev, startYes: true }));
  assert.equal(choices.length, 2);
  const results = await Promise.all(choices.map(c => a.terminal(c)));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const loser = choices[results.findIndex(r => r.status === 409)];
  assert.equal((await b.terminal(loser)).status, 200);
  assert.deepEqual(launches.sort((a, b) => a[0][1].localeCompare(b[0][1])), [
    [["--resume", id, "Yes"], local.cwd], [["--resume", next, "Yes"], other],
  ]);
  assert.equal(f.calls.length, 0);
});

test("disconnect during the final check cancels Yes before spawn and leaves the turn free", { timeout: 10000 }, async t => {
  const f = fixture(t, claude), child = new EventEmitter(), abort = new AbortController();
  f.env.startOnYes = true;
  let launches = 0;
  f.env.terminal = () => { launches++; queueMicrotask(() => child.emit("spawn")); return child; };
  t.after(() => child.emit("close", 0));
  const a = await f.open(), run = f.env.run;
  const entered = Promise.withResolvers(), resume = Promise.withResolvers(), done = Promise.withResolvers();
  f.env.run = async (...args) => { entered.resolve(); await resume.promise; return run(...args); };
  a.server.once("request", (_req, res) => {
    res.once("close", () => resume.resolve());
    const end = res.end;
    res.end = function (...args) { done.resolve(); return end.apply(this, args); };
  });
  const pending = a.terminal({ startYes: true }, abort.signal);
  await entered.promise;
  abort.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await done.promise;
  assert.equal(launches, 0);
  assert.equal((await a.terminal({ startYes: true })).status, 200);
  assert.equal(launches, 1);
});

test("terminal needs an explicit opt-in, never starts without replies and releases failed spawns", async t => {
  const f = fixture(t, claude);
  assert.equal((await (await f.open()).terminal()).status, 403);
  f.env.terminal = () => { throw Error("unavailable"); };
  assert.equal((await (await f.open(false)).terminal()).status, 403);
  const a = await f.open();
  assert.equal((await a.terminal()).status, 503);
  assert.equal((await a.post()).result, "delivered");
});
