// A disposable Codex profile. Only the exact command from our temporary
// hooks.json runs, with a made-up Stop event on stdin. No Codex binary.
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { isolated } from "./helpers/entry.js";
import { activate } from "../src/live/bridge.js";
import { installCodexHook } from "../src/live/skill.js";
import { fingerprint } from "../src/live/wire.js";

const id = "019aa123-0abd-722b-8549-0123456789ab";
const flags = ["--allow-replies", "--codex-live", id];
const ask = (fields = {}) => ({ hook_event_name: "Stop", session_id: id, turn_id: randomUUID(),
  last_assistant_message: "¿Preparo el cartel?", stop_hook_active: false,
  cwd: join(process.cwd(), "local", "taller"), transcript_path: "/private/never-read", ...fields });

function profile(t) {
  const f = isolated(t), codexHome = f.mkdir("Codex local año");
  f.env.CODEX_HOME = codexHome;
  return { ...f, codexHome, file: join(codexHome, "hooks.json") };
}

async function setup(t, before = false) {
  const f = profile(t);
  const listener = before && await activate({ home: f.home, codexHome: f.codexHome, awaitCodex: true });
  if (listener) t.after(() => listener.close());
  const deck = before ? null : await f.open(flags);
  const config = JSON.parse(readFileSync(f.file));
  assert.deepEqual(Object.keys(config.hooks), ["Stop"]);
  const [{ hooks: [rule] }] = config.hooks.Stop;
  assert.equal(rule.type, "command");
  assert.equal(rule.timeout, 330);
  assert.ok(!rule.command.includes(id));
  assert.match(rule.command, /stop\.js/);
  const invoke = (input, viaCmd = false) => {
    const win = process.platform === "win32";
    const shell = win ? join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe") : "/bin/sh";
    const args = win ? ["-NoProfile", "-NonInteractive", "-Command", rule.command] : ["-c", rule.command];
    const env = win ? { ...f.env, PATHEXT: ".EXE" } : f.env;
    // Codex uses a raw /C argument for cmd, or the user's PowerShell.
    const c = viaCmd ? spawn(process.env.ComSpec, ["/D", "/C", '"' + rule.command + '"'],
      { env, cwd: tmpdir(), windowsHide: true, windowsVerbatimArguments: true })
      : spawn(shell, args, { env, cwd: tmpdir(), windowsHide: true });
    let out = "", err = "";
    c.stdout.setEncoding("utf8").on("data", p => { out += p; });
    c.stderr.setEncoding("utf8").on("data", p => { err += p; });
    c.stdin.on("error", () => {});
    const result = once(c, "close").then(([code]) => ({ code, err, value: out.trim() && JSON.parse(out) }));
    c.stdin.end(JSON.stringify(input));
    return result;
  };
  async function waiting() {
    const end = Date.now() + 10_000;
    do {
      const state = await deck.state();
      if (state.sessions.length) {
        const { id, rev } = state.sessions[0];
        return { state, body: { id, rev, run: state.run, attempt: randomUUID(), text: "Sí, solo el borrador." } };
      }
      await pause(40);
    } while (Date.now() < end);
    assert.fail("Codex Stop did not appear");
  }
  return { deck, invoke, waiting, listener, profile: f };
}

test("the launcher can prepare Codex before it starts, with no chat linked until one exact choice", async t => {
  const { listener, profile: f, invoke } = await setup(t, true);
  const hook = readFileSync(f.file, "utf8");
  assert.equal((await invoke(ask())).value, "");
  assert.equal((await listener.adapter.list()).length, 0);
  assert.throws(() => listener.select("all"));
  assert.equal((await listener.adapter.list()).length, 0);
  listener.select(id.toUpperCase());
  assert.throws(() => listener.select(randomUUID()));
  assert.equal(readFileSync(f.file, "utf8"), hook, "trust applies to one immutable command");
  assert.equal((await invoke(ask({ session_id: randomUUID() }))).value, "");
  assert.equal(listener.info().lastSeen, undefined);
  const event = ask(), waiting = invoke(event);
  const until = Date.now() + 10000;
  let pending;
  while (Date.now() < until && !(pending = (await listener.adapter.list())[0])) await pause(35);
  assert.ok(pending);
  assert.equal(listener.release(pending.nativeId), true);
  assert.equal((await waiting).value, "");
  assert.equal((await invoke(event)).value, "", "a released turn cannot be captured twice");
  await listener.close();
  assert.ok(!existsSync(f.file));
  assert.ok(!readdirSync(f.home).some(x => x.startsWith(".waitdeck-live-")));
  assert.equal((await invoke(ask())).value, "", "cached commands do nothing after closing");
});

test("Codex refuses ambiguous paths before installing a command in the profile", t => {
  const { codexHome, file } = profile(t);
  const pin = fingerprint(id), descriptor = join(codexHome, "file");
  for (const suffix of ["‘sample’", "“example”", "a\u2028b", "A&B", "%TEMP%", "a\rb", "$x", "a'b"]) {
    const hook = join(codexHome, suffix);
    assert.throws(() => installCodexHook({ codexHome, hook, descriptor, pin }), TypeError);
    assert.ok(!existsSync(file));
  }
});

if (process.platform === "win32") test("Codex Stop also preserves Unicode when the client uses cmd.exe", async t => {
  const { deck, invoke, waiting } = await setup(t);
  const answer = invoke(ask(), true);
  const { body, early } = await Promise.race([waiting(), answer.then(early => ({ early }))]);
  assert.ok(!early, "cmd exited before the inbox replied " + JSON.stringify(early));
  const text = "Sí, usa la sala correcta. 📷";
  assert.equal((await deck.post("send", { ...body, text })).status, 200);
  assert.deepEqual(await answer, { code: 0, err: "", value: { decision: "block", reason: text } });
});

test("Codex needs one exact ID, explicit replies and a separate inbox", async t => {
  const f = profile(t);
  for (const args of [flags.slice(1), flags.slice(0, -1), [...flags.slice(0, -1), id + "%"], [...flags, "--snapshot"],
    [...flags, "--demo"], [...flags, "--t3-only"], [...flags, "--claude-live"], [...flags, "--resume-here"]]) {
    const c = f.launch(["--no-open", "--port", "0", ...args]);
    c.stderr.resume();
    assert.equal((await once(c, "close"))[0], 1, args.join(" "));
    assert.deepEqual(readdirSync(f.codexHome), []);
  }
});

test("Codex only listens to the selected chat and hands back one short reply with no approval", async t => {
  const { deck, invoke, waiting } = await setup(t);
  const empty = { code: 0, err: "", value: "" };
  const page = await deck.state();
  assert.equal(page.live.harness, "codex");
  assert.equal(page.live.command, "/hooks");
  assert.equal(page.live.tag, fingerprint(id).slice(0, 6));
  assert.equal(page.live.maxReply, 600);
  assert.deepEqual(page.sessions, []);
  for (const field of [{ session_id: randomUUID() }, { agent_id: "child" }, { hook_event_name: "PermissionRequest" },
    { hook_event_name: "SubagentStop" }, { turn_id: null }]) assert.deepEqual(await invoke(ask(field)), empty);
  assert.equal((await deck.state()).live.lastSeen, undefined);
  const question = ask(), result = invoke(question);
  const { state, body } = await waiting();
  assert.equal(state.sessions[0].harness, "codex");
  assert.equal(state.sessions[0].project, "taller");
  assert.equal(state.sessions[0].asks[0].kind, "yesno");
  assert.ok(!JSON.stringify(state).includes(id));
  assert.ok(!JSON.stringify(state).includes("never-read"));
  assert.equal((await deck.post("send", { ...body, id: body.id.replace("codex:", "claude:") })).status, 409);
  assert.equal((await deck.post("send", { ...body, text: "x".repeat(601) })).status, 400);
  const text = "Sí, 🖍️ " + "ñ".repeat(600 - "Sí, 🖍️ ".length);
  const duplicate = await Promise.all([0, 1].map(() => deck.post("send", { ...body, text })));
  for (const response of duplicate) assert.equal((await response.json()).result, "delivered");
  assert.deepEqual(await result, { code: 0, err: "", value: { decision: "block", reason: text } });
  assert.equal((await deck.post("send", { ...body, attempt: randomUUID() })).status, 409);
  assert.deepEqual(await invoke(question), empty, "same completed turn is not offered twice");
  assert.deepEqual(await invoke(ask({ stop_hook_active: true })), empty);
  assert.equal((await deck.state()).live.lastSeen.reason, "limit");
  const second = invoke(ask());
  const next = await waiting();
  assert.notEqual(body.id, next.body.id);
  assert.equal((await deck.post("release", next.body)).status, 200);
  assert.deepEqual(await second, empty);
  assert.equal((await deck.state()).sessions.length, 0);
});

test("Codex setup never reads, merges, overwrites or removes a pre-existing or changed file", async t => {
  const f = profile(t), options = { home: f.home, codexHome: f.codexHome, codexSession: id };
  const config = join(f.codexHome, "config.toml");
  writeFileSync(config, "# untouched\n");
  writeFileSync(f.file, "mine");
  await assert.rejects(activate(options), { code: "BAD_CODEX_FOLDER" });
  assert.equal(readFileSync(f.file, "utf8"), "mine");
  renameSync(f.file, f.file + ".mine");
  const live = await activate(options);
  assert.ok(existsSync(f.file));
  await assert.rejects(activate(options), /already open/);
  await live.close();
  assert.ok(!existsSync(f.file));
  const next = await activate(options);
  writeFileSync(f.file, "edited");
  await next.close();
  assert.equal(readFileSync(f.file, "utf8"), "edited");
  assert.equal(readFileSync(config, "utf8"), "# untouched\n");
  assert.deepEqual(readdirSync(f.home).filter(n => n.startsWith(".waitdeck-live-")), []);
});
