// The only executable the simulated Claude Code starts is the actual Node hook
// advertised by the temporary skill. No Claude binary or home is involved.
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:tls";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { isolated } from "./helpers/entry.js";
import { describe, frame, host, receive, tls } from "../src/live/wire.js";

const OLD = "An old /waitdeck command could not reach its inbox. Check the current Waitdeck page. If it already shows this chat, ignore this notice.";
const flags = ["--allow-replies", "--claude-live"];
const question = "The report is ready.\nShould I add the remaining quota to a response header?";
const stop = (id = randomUUID(), text = question) => ({
  session_id: id, hook_event_name: "Stop", last_assistant_message: text, stop_hook_active: false,
  cwd: join(process.cwd(), "private-parent", "café one"), transcript_path: "/never/read/log.jsonl",
  permission_mode: "default", background_tasks: [], session_crons: [],
});
const identity = (page, s = page.sessions[0]) => ({ id: s.id, rev: s.rev, run: page.run });
const reply = (page, s, text = "Yes") => ({ ...identity(page, s), attempt: randomUUID(), text });

async function until(deck, n) {
  const end = Date.now() + 6000;
  do {
    const page = await deck.state();
    if (page.sessions.length === n) return page;
    await pause(25);
  } while (Date.now() < end);
  assert.fail("Expected " + n + " waiting chats");
}

async function setup(t, profile = isolated(t)) {
  const f = profile;
  const home = f.mkdir(".claude");
  const deck = await f.open(flags);
  const page = await deck.state();
  assert.match(page.live.command, /^\/waitdeck-[a-f0-9]{6}$/);
  assert.equal(page.repliesEnabled, true);
  assert.deepEqual(page.sessions, []);
  const file = join(home, "skills", page.live.command.slice(1), "SKILL.md");
  const skill = readFileSync(file, "utf8");
  assert.equal(JSON.parse(skill.match(/^\s+command: (.+)$/m)[1]), process.execPath);
  const [cli, descriptor] = [...skill.matchAll(/^            - (.+)$/gm)].map(m => JSON.parse(m[1]));
  const invoke = (data, cliPath = cli, desc = descriptor) => {
    const child = f.launch([desc], { cli: cliPath });
    let out = "", err = "";
    child.stdout.setEncoding("utf8").on("data", c => { out += c; });
    child.stderr.setEncoding("utf8").on("data", c => { err += c; });
    const output = once(child, "close").then(([code]) => {
      if (code !== 0) return { code };
      assert.equal(err, "");
      return JSON.parse(out || "{}");
    });
    child.stdin.on("error", () => {});
    child.stdin.end(typeof data === "string" ? data : JSON.stringify(data));
    return { child, output };
  };
  return { f, deck, file, invoke, descriptor, cli };
}

test("live requires explicit opt-in and its own inbox, even if another option would otherwise enable replies", async t => {
  const f = isolated(t);
  const home = f.mkdir(".claude");
  for (const extra of [[], ["--allow-replies", "--demo"], ["--allow-replies", "--t3-only"],
    ["--allow-replies", "--resume-here"], ["--allow-replies", "--interactive"], ["--allow-replies", "--snapshot"]]) {
    const child = f.launch(["--no-open", "--port", "0", "--claude-live", ...extra]);
    let err = "";
    child.stderr.on("data", c => { err += c; });
    assert.equal((await once(child, "close"))[0], 1);
    assert.match(err, /--claude-live (requires|cannot)/);
  }
  assert.deepEqual(readdirSync(home), []);
});

test("one live Stop gets one exact answer, even with parallel tabs, receipts and a second identical question", async t => {
  const { deck, invoke, descriptor } = await setup(t);
  const event = stop(), turn = invoke(event);
  const page = await until(deck, 1);
  const s = page.sessions[0];
  assert.equal(s.project, "café one");
  assert.equal(s.lastText, question);
  assert.equal(s.asks[0].kind, "yesno");
  assert.ok(s.liveUntil > Date.now());
  const raw = JSON.stringify(page);
  for (const value of ["private-parent", "log.jsonl", event.session_id, descriptor, "permission_mode"]) assert.ok(!raw.includes(value));
  const body = reply(page, s, "Yes. Use the existing header.");
  for (const key of ["rev", "run", "id", "attempt"]) {
    const invalid = { ...body, attempt: randomUUID() };
    delete invalid[key];
    assert.ok((await deck.post("send", invalid)).status >= 400, key);
  }
  assert.equal((await deck.post("send", { ...body, rev: "old" })).status, 409);
  assert.equal((await deck.post("receipt", body)).status, 404);
  assert.equal((await deck.post("terminal", body)).ok, false);
  const [first, duplicate] = await Promise.all([deck.post("send", body), deck.post("send", body)]);
  for (const result of [first, duplicate]) assert.equal((await result.json()).result, "delivered");
  const out = await turn.output;
  assert.deepEqual(Object.keys(out), ["hookSpecificOutput"]);
  assert.deepEqual(Object.keys(out.hookSpecificOutput).sort(), ["additionalContext", "hookEventName"]);
  assert.equal(out.hookSpecificOutput.hookEventName, "Stop");
  assert.ok(out.hookSpecificOutput.additionalContext.endsWith(body.text));
  assert.equal((await (await deck.post("receipt", body)).json()).result, "delivered");
  assert.ok(!(await deck.post("send", { ...body, attempt: randomUUID(), over: body.attempt })).ok);
  await until(deck, 0);
  const next = invoke({ ...event, stop_hook_active: true });
  const again = await until(deck, 1);
  assert.notEqual(again.sessions[0].rev, s.rev);
  assert.ok(!(await deck.post("send", { ...body, attempt: randomUUID() })).ok);
  assert.ok(!(await deck.post("release", identity(page))).ok);
  assert.equal((await deck.post("release", identity(again))).status, 200);
  assert.deepEqual(await next.output, {});
});

test("two chats in one folder stay separate, competing replies never overwrite the winner", async t => {
  const { deck, invoke } = await setup(t);
  const a = stop(), b = stop();
  const first = invoke(a), one = await until(deck, 1), second = invoke(b);
  const both = await until(deck, 2);
  assert.notEqual(both.sessions[0].title, both.sessions[1].title);
  const other = both.sessions.find(s => s.id !== one.sessions[0].id);
  assert.deepEqual(await invoke(a).output, {}); // a duplicate Stop cannot replace the original
  const responses = await Promise.all(["Yes", "No"].map(text => deck.post("send", reply(both, other, text))));
  assert.equal(responses.filter(r => r.ok).length, 1);
  assert.ok((await second.output).hookSpecificOutput.additionalContext.endsWith(responses[0].ok ? "Yes" : "No"));
  assert.equal((await until(deck, 1)).sessions[0].id, one.sessions[0].id);
  assert.ok((await deck.post("release", identity(one))).ok);
  assert.deepEqual(await first.output, {});
});

test("malformed events, native permissions, helpers and ordinary statements never continue the chat", async t => {
  const { deck, f, invoke } = await setup(t);
  const base = stop();
  for (const event of ["{", "x".repeat(160_000), { ...base, hook_event_name: "PermissionRequest" },
    { ...base, hook_event_name: "SubagentStop" }, { ...base, agent_id: "helper" }, { ...base, session_id: "../../bad" },
    stop(undefined, "Done. All checks passed."), stop(undefined, "x".repeat(20001) + "?")]) {
    assert.deepEqual(await invoke(event).output, {});
  }
  const signal = await deck.state();
  assert.equal(signal.live.lastSeen.project, "café one");
  assert.ok(!JSON.stringify(signal).includes("All checks passed"));
  f.env.CLAUDE_CODE_SESSION_ID = randomUUID();
  assert.deepEqual(await invoke(base).output, {});
  assert.deepEqual((await deck.state()).sessions, []);
});

test("closing the hook withdraws the question, killing the server releases Claude, restart cannot replay", async t => {
  const { deck, f, invoke, descriptor } = await setup(t);
  const e = stop();
  const child = invoke(e);
  const old = await until(deck, 1);
  child.child.kill();
  await child.output;
  await until(deck, 0);
  assert.equal((await deck.post("send", reply(old))).ok, false);
  const other = invoke(e);
  const closing = await until(deck, 1);
  await deck.stop();
  assert.deepEqual(await other.output, {});
  const newer = await setup(t, f);
  // A forced kill (Windows) leaves the old descriptor behind: the person is told, the chat is never continued.
  assert.deepEqual(await invoke(e).output, existsSync(descriptor) ? { systemMessage: OLD } : {});
  const fresh = newer.invoke(e);
  const now = await until(newer.deck, 1);
  assert.equal((await newer.deck.post("send", reply(closing))).status, 409);
  assert.ok((await newer.deck.post("release", identity(now))).ok);
  assert.deepEqual(await fresh.output, {});
});

test("the stale command will not use a descriptor replaced under the same name", async t => {
  const { deck, invoke, descriptor } = await setup(t);
  const data = readFileSync(descriptor, "utf8");
  writeFileSync(descriptor, data + "\n");
  assert.deepEqual(await invoke(stop()).output, {});
  assert.deepEqual((await deck.state()).sessions, []);
});

const PREFIX = "The person replied in Waitdeck to your last question. Existing permissions still apply.\n\n";

/** One Stop that waits, is answered with "Yes" and continues the chat. */
async function answer({ deck, invoke }, event, text = "Yes") {
  const turn = invoke(event), page = await until(deck, 1);
  assert.equal(page.live.lastSeen.reason, undefined);
  assert.equal((await (await deck.post("send", reply(page, page.sessions[0], text))).json()).result, "delivered");
  const out = await turn.output;
  assert.equal(out.hookSpecificOutput.additionalContext, PREFIX + text);
  await until(deck, 0);
  return out;
}

/** A Stop that must end at once, telling the page why. */
async function refused({ deck, invoke }, event, reason) {
  assert.deepEqual(await invoke(event).output, {});
  const { live, sessions } = await deck.state();
  assert.deepEqual(sessions, []);
  assert.equal(live.lastSeen.reason, reason);
  assert.deepEqual(Object.keys(live.lastSeen).sort(), reason ? ["at", "project", "reason", "tag"] : ["at", "project", "tag"]);
}

const again = event => ({ ...event, stop_hook_active: true });

test("a live reply stops at 9900 UTF-16 units, so Claude gets it whole within its 10000", async t => {
  const chat = await setup(t), turn = chat.invoke(stop()), page = await until(chat.deck, 1), s = page.sessions[0];
  for (const text of ["a".repeat(9901), "\u{1F600}".repeat(4950) + "a", "a".repeat(20_000)]) {
    assert.equal((await chat.deck.post("send", reply(page, s, text))).status, 400, String(text.length));
  }
  assert.equal((await chat.deck.state()).sessions.length, 1, "a refused length never takes the turn");
  const text = "\u{1F600}".repeat(4950);
  assert.equal(text.length, 9900);
  assert.equal((await (await chat.deck.post("send", reply(page, s, text))).json()).result, "delivered");
  const { additionalContext } = (await turn.output).hookSpecificOutput;
  assert.equal(additionalContext, PREFIX + text);
  assert.ok(additionalContext.length <= 10_000);
});

test("the hook refuses on its own a reply longer than 9900, and never cuts it", async t => {
  const { f, invoke } = await setup(t);
  for (const [length, written] of [[9900, true], [9901, false]]) {
    const key = Buffer.alloc(32, 7);
    const server = createServer({ ...tls, pskCallback: () => key }, socket => {
      socket.on("error", () => {});
      receive(socket, 5000).then(() => {
        socket.write(frame({ text: "a".repeat(length), ticket: "0".repeat(32) }));
        return receive(socket, 5000);
      }).catch(() => {}).finally(() => socket.destroy());
    });
    t.after(() => server.close());
    server.listen(0, host);
    await once(server, "listening");
    const inbox = describe(f.home, server.address().port, key);
    const out = await invoke(stop(), undefined, inbox.file).output;
    assert.equal(out.hookSpecificOutput?.additionalContext, written ? PREFIX + "a".repeat(length) : undefined);
    inbox.close();
  }
});

test("eight continuations in a row, the ninth goes back to Claude, a new turn of the person starts over", async t => {
  const chat = await setup(t), event = stop();
  await answer(chat, event);
  for (let n = 2; n <= 8; n++) await answer(chat, again(event));
  await refused(chat, again(event), "limit");
  await refused(chat, again(event), "limit");
  // Another chat has its own count, and one that was never seen starting a turn is not given one.
  await refused(chat, again(stop()), "limit");
  await refused(chat, { ...stop(), stop_hook_active: undefined }, "limit");
  await answer(chat, stop());
  await refused(chat, again(event), "limit");
  await answer(chat, event);
  await answer(chat, again(event));
});

test("a lower cap of Claude Code is kept, and a higher one never raises ours", async t => {
  const chat = await setup(t), event = stop();
  chat.f.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP = "2";
  await answer(chat, event);
  await answer(chat, again(event));
  await refused(chat, again(event), "limit");
  chat.f.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP = "0";
  await refused(chat, event, "limit");
  chat.f.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP = "50";
  await answer(chat, event);
  for (let n = 2; n <= 8; n++) await answer(chat, again(event));
  await refused(chat, again(event), "limit");
});

test("continuations that Waitdeck did not make count too, and a second hook of a waiting chat cannot reset it", async t => {
  const chat = await setup(t), event = stop(), quiet = stop(event.session_id, "Done. All checks passed.");
  chat.f.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP = "3";
  await refused(chat, quiet, undefined);
  await refused(chat, again(quiet), undefined);
  await answer(chat, again(event)); // the third continuation
  await refused(chat, again(event), "limit");

  const turn = chat.invoke(event), page = await until(chat.deck, 1);
  assert.deepEqual(await chat.invoke(event).output, {});
  assert.deepEqual(await chat.invoke(again(event)).output, {});
  await chat.deck.post("send", reply(page, page.sessions[0]));
  await turn.output;
  await until(chat.deck, 0);
  await answer(chat, again(event));
  await answer(chat, again(event));
  await refused(chat, again(event), "limit");
});

test("a text over 20000 only says so, without keeping it", async t => {
  const chat = await setup(t);
  for (const length of [20_001, 200_000]) {
    await refused(chat, stop(undefined, "z".repeat(length)), "long");
    assert.ok(!JSON.stringify(await chat.deck.state()).includes("zzzzzzzz"));
  }
});

async function abandoned(f) {
  const server = createServer(tls);
  server.listen(0, host);
  await once(server, "listening");
  const port = server.address().port;
  await new Promise(ok => server.close(ok));
  return describe(f.home, port, Buffer.alloc(32, 7));
}

test("an inbox killed by force is called old by its own command, and the chat is not continued", async t => {
  const { f, invoke } = await setup(t);
  const left = await abandoned(f);
  assert.deepEqual(await invoke(stop(), undefined, left.file).output, { systemMessage: OLD });
  left.close();
  assert.deepEqual(await invoke(stop(), undefined, left.file).output, {});
});

test("an orphaned hook cannot tell the person a chat on a new link is disconnected", async t => {
  const { f, deck, invoke } = await setup(t);
  const event = stop(), live = invoke(event);
  const page = await until(deck, 1);
  const stale = await abandoned(f);
  const warning = await invoke(event, undefined, stale.file).output;
  stale.close();
  assert.deepEqual(Object.keys(warning), ["systemMessage"]);
  assert.doesNotMatch(warning.systemMessage, /chat is not linked|start Waitdeck again/i);
  assert.match(warning.systemMessage, /current Waitdeck page/);
  const sent = await deck.post("send", reply(page, page.sessions[0], "Yes, on the new link."));
  assert.equal((await sent.json()).result, "delivered");
  assert.ok((await live.output).hookSpecificOutput.additionalContext.endsWith("Yes, on the new link."));
});

test("closing the terminal window removes the command and its descriptor", async t => {
  const f = isolated(t), home = f.mkdir(".claude");
  const wrapper = join(f.home, "hangup.mjs");
  writeFileSync(wrapper, `process.stdin.once("data", () => process.emit("SIGHUP"));
await import(${JSON.stringify(new URL("../bin/waitdeck.js", import.meta.url).href)});
`);
  const child = f.launch(["--no-open", "--port", "0", ...flags], { cli: wrapper });
  let out = "";
  child.stdout.setEncoding("utf8").on("data", c => { out += c; });
  while (!out.includes("Waitdeck is running")) await once(child.stdout, "data");
  assert.match(out, /Enter only queues/);
  assert.match(out, /delivered means only/i);
  assert.ok(out.includes(join(home, "skills")));
  assert.equal(readdirSync(join(home, "skills")).length, 1);
  const [name] = readdirSync(join(home, "skills"));
  assert.ok(out.includes(join(home, "skills", name, "SKILL.md")));
  assert.doesNotMatch(out, /delete by hand the old waitdeck/);
  child.stdin.end("x");
  assert.equal((await once(child, "close"))[0], 0);
  assert.deepEqual(readdirSync(join(home, "skills")), []);
  assert.deepEqual(readdirSync(f.home).filter(n => n.startsWith(".waitdeck-live-")), []);
});

test("an unusable configuration folder is named as such, and a second inbox on it as open", async t => {
  const f = isolated(t);
  const run = async () => {
    const child = f.launch(["--no-open", "--port", "0", ...flags]);
    let err = "";
    child.stderr.setEncoding("utf8").on("data", c => { err += c; });
    assert.equal((await once(child, "close"))[0], 1);
    return err;
  };
  assert.match(await run(), /configuration folder is not valid[\s\S]*CLAUDE_CONFIG_DIR/);
  f.mkdir(".claude");
  await f.open(flags);
  assert.match(await run(), /already open for this Claude Code folder/);
});
