// One connection per Stop. The owner of that connection is the *only* place
// a reply can go. No resuming, injection into a terminal, or retry queue.
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createServer } from "node:tls";
import { fileURLToPath } from "node:url";
import { session } from "../adapters/util.js";
import { processLock } from "../process-lock.js";
import { readAsks } from "../core/asks.js";
import { installCodexHook, installSkill } from "./skill.js";
import { codexMaxReply, describe, fingerprint, frame, host, isSession, maxAsk, maxContinuations, maxReply, receive, tls, waitMs } from "./wire.js";

const random = () => randomBytes(16).toString("hex");
const changed = { result: "unsupported", detail: "not_sent" };
const uncertain = { result: "failed", detail: "check_thread_before_retry" };
const badFolder = (codex, cause) => Object.assign(new Error(cause.message), { code: codex ? "BAD_CODEX_FOLDER" : "BAD_CLAUDE_FOLDER", cause });

/** One inbox for each profile folder, however its path is written. */
function inboxName(folder, codex) {
  try {
    if (!isAbsolute(folder) || !statSync(folder).isDirectory()) throw new Error("not an existing folder with an absolute path");
    const real = realpathSync.native(folder);
    return "waitdeck-live-" + fingerprint(process.platform === "win32" ? real.toLowerCase() : real);
  } catch (error) { throw badFolder(codex, error); }
}

export async function activate({ home, claudeHome = join(home, ".claude"), codexHome = join(home, ".codex"), codexSession, awaitCodex = false, now = Date.now, timeout = waitMs }) {
  const codex = awaitCodex || codexSession !== undefined;
  if (awaitCodex && codexSession !== undefined) throw new TypeError("Choose only one Codex chat");
  if (codexSession !== undefined && !isSession(codexSession)) throw new TypeError("Expected the Codex session UUID from /status");
  let pin = codexSession && fingerprint(codexSession.toLowerCase());
  const harness = codex ? "codex" : "claude";
  const limit = codex ? codexMaxReply : maxReply;
  const seen = new Set();
  const key = randomBytes(32);
  const waiting = new Map(), clients = new Set();
  // Per chat: the continuations in a row since the person's last turn, and the chats with a Stop waiting.
  const chains = new Map(), busy = new Set();
  const server = createServer({ ...tls, handshakeTimeout: 3000,
    pskCallback: (_, identity) => identity === "waitdeck" ? key : null });
  server.maxConnections = 64;
  let descriptor, skill, closed = false, lastSeen;
  const release = await processLock(inboxName(codex ? codexHome : claudeHome, codex), new Error("Live inbox already open"));

  function close() {
    if (closed) return;
    closed = true;
    for (const client of clients) client.destroy();
    server.close();
    skill?.close();
    descriptor?.close();
    return release();
  }

  server.on("connection", socket => {
    clients.add(socket);
    socket.once("close", () => clients.delete(socket));
  });
  server.on("secureConnection", socket => {
    socket.on("error", () => socket.destroy());
    accept(socket).catch(() => socket.destroy());
  });
  async function accept(socket) {
    const { id, project, message, active, cap, long, turn } = await receive(socket, 3500);
    if (!isSession(id) || typeof project !== "string" || project.length > 100 || /[\p{Cc}\p{Cf}]/u.test(project) ||
        (message !== null && (typeof message !== "string" || message.length > maxAsk))) return socket.destroy();
    if (codex && (fingerprint(id.toLowerCase()) !== pin || !isSession(turn))) return socket.destroy();
    const at = now(), iso = new Date(at).toISOString();
    const tag = (pin || fingerprint(id)).slice(0, 6);
    const done = reason => {
      lastSeen = { at: iso, project, tag, ...(reason && { reason }) };
      socket.end(frame(null));
    };
    const key = id.toLowerCase();
    // Another hook of a chat that is already waiting here never counts and never starts the count over.
    if (busy.has(key)) return done();
    // Codex prompts again from the Stop reason. One answer per original
    // turn, even if a hook is duplicated, interrupted or loses its receipt.
    if (codex) {
      if (active !== false || seen.has(turn.toLowerCase())) return done(message ? "limit" : null);
      seen.add(turn.toLowerCase());
    }
    // Only `false` shows a turn of the person. A continued chat whose start was not seen gets no more.
    let chain = chains.get(key);
    if (active === false) chains.set(key, chain = { count: 0, replied: false });
    else if (active !== true) { chains.delete(key); chain = undefined; }
    else if (chain) {
      if (!chain.replied) chain.count++; // somebody else's hook continued it
      chain.replied = false;
    }
    if (long === true) return done("long");
    const asks = message ? readAsks({ state: "done", lastActivityAt: iso, lastText: message }, at) : [];
    if (!asks.length) return done();
    const limit = Number.isInteger(cap) && cap >= 0 ? Math.min(cap, maxContinuations) : 0;
    if (!chain || chain.count >= limit) return done("limit");
    lastSeen = { at: iso, project, tag };
    busy.add(key);

    // Share the CLI exclusion lock with interactive/resume modes. Even a second
    // hook in this chat cannot steal or replace the first question.
    let unlock;
    try { unlock = await processLock("waitdeck-cli-" + fingerprint(harness + ":" + key), new Error("Chat busy")); }
    catch (error) { busy.delete(key); throw error; }
    if (closed || socket.destroyed || socket.readableEnded) { busy.delete(key); await unlock(); return socket.destroy(); }
    const token = random(), liveUntil = at + timeout;
    const s = session(harness, token, {
      project, title: "#" + tag + " · " + asks[0].text.slice(0, 100),
      state: "done", lastText: message, lastActivityAt: iso, createdAt: iso,
      reply: "now", moment: token, liveUntil,
    });
    let finished = false;
    const timer = setTimeout(() => drop(), Math.max(0, liveUntil - now()));
    function drop() {
      if (finished) return;
      finished = true;
      waiting.delete(token);
      busy.delete(key);
      clearTimeout(timer);
      socket.destroy();
      void unlock();
    }
    socket.once("close", drop).once("end", drop);
    waiting.set(token, { s, socket, timer, drop, chain });
  }

  function current(token) {
    const entry = waiting.get(token);
    if (!entry) return;
    if (closed || entry.s.liveUntil <= now() || entry.socket.destroyed || entry.socket.readableEnded) {
      entry.drop();
      return;
    }
    return entry;
  }

  async function send(_, token, text) {
    const pending = current(token);
    if (!pending || typeof text !== "string" || !text.trim() || text.length > limit || !text.isWellFormed() || text.includes("\0")) return changed;
    // Take it synchronously. A lost acknowledgement must never reopen the turn.
    waiting.delete(token);
    const { socket, timer, drop, chain } = pending;
    clearTimeout(timer);
    // Counted before it leaves: with the receipt lost, the chat may have continued all the same.
    chain.count++;
    chain.replied = true;
    try {
      const ticket = random();
      const confirmation = receive(socket, 4000);
      socket.write(frame({ text, ticket }));
      const receipt = await confirmation;
      if (receipt?.written === ticket) return { result: "delivered", detail: null };
    } catch { /* the hook could have written its answer already */ }
    finally { drop(); }
    return uncertain;
  }

  try {
    server.listen(0, host);
    await once(server, "listening");
    descriptor = describe(home, server.address().port, key);
    try {
      const hook = fileURLToPath(new URL("./stop.js", import.meta.url));
      skill = codex ? installCodexHook({ codexHome, hook, descriptor: descriptor.file, pin, awaitCodex })
        : installSkill({ claudeHome, run: randomBytes(12).toString("hex"), hook, descriptor: descriptor.file });
    } catch (error) { throw badFolder(codex, error); }
  } catch (error) {
    await close();
    throw error;
  }

  const command = codex ? "/hooks" : "/" + skill.name;
  return {
    command, ...(codex ? { hookFile: skill.file } : { claudeHome }), close,
    // The launcher alone makes this one selection before starting the web server.
    select(id) {
      if (!awaitCodex || pin || closed || !isSession(id)) throw new TypeError("Expected one Codex session UUID from /status");
      const hash = fingerprint(id.toLowerCase());
      skill.select(hash);
      pin = hash;
    },
    info: () => ({ command, lastSeen, ...(codex && { harness, tag: pin?.slice(0, 6), maxReply: limit }) }),
    release(token) {
      const entry = current(token);
      entry?.drop();
      return !!entry;
    },
    adapter: {
      id: harness, name: codex ? "Codex" : "Claude Code",
      async detect() { return { found: true }; },
      async list() { return Array.from(waiting.keys(), token => current(token)?.s).filter(Boolean); },
      async read(_, token) { return current(token)?.s ?? null; },
      send,
    },
  };
}
