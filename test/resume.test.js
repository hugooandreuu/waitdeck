import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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
  const home = mkdtempSync(join(tmpdir(), "wd-resume-")), cwd = join(home, "Año 1");
  t.after(() => rm(home, { recursive: true, force: true }));
  mkdirSync(cwd);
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
    home, now: Date.now, platform: process.platform, local: { cwd, claude: "fixture-claude", codex: "fixture-codex" },
    async run(cmd, args, opts) {
      if (args[0] === "agents" || args.at(-1) === "claude agents --json") return { code: 0, stdout: JSON.stringify(options.live ?? []) };
      calls.push({ cmd, args, opts });
      return options.result ?? { code: 0, stdout: JSON.stringify({ type: "result", session_id: id, subtype: "success", is_error: false }) };
    },
    startCodex(cmd, args, opts) {
      calls.push({ cmd, args, opts });
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} });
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
          if (row.method === "thread/turns/list" && options.notice) child.stdout.write(line(options.notice));
          if (row.method === "thread/turns/list" && options.change) appendFileSync(file, event("task_started", { turn_id: next }));
          child.stdout.write(line({ id: row.id, result }));
          if (row.method !== "turn/start") return;
          options.duringTurn?.();
          child.stdout.write(line({ method: "turn/completed", params: { threadId: id, turn: { id: next, status: "completed" }, ...options.done } }));
          child.emit("close", 0);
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
    return { s, post, receipt };
  }
  return { env, open, file, log, calls, requests, claudeRow };
}

for (const adapter of [claude, codex]) {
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
  const options = {}, f = fixture(t, codex, options);
  const [target] = await codex.list(f.env);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  options.duringTurn = () => t.mock.timers.tick(180_000);
  const result = await codex.send({ ...f.env, target }, id, text);
  assert.equal(result.result, "delivered");
  options.duringTurn = () => t.mock.timers.tick(30 * 60_000);
  assert.equal((await codex.send({ ...f.env, target }, id, text)).detail, "check_thread_before_retry");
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
