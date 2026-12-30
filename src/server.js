// Local web server. It only listens on this computer, every read needs the token and it never talks to the internet.
import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { LANGS, toolsLang } from "./lang.js";
import { claimSending, cliTurnHeld, recentCheck, t3Receipts } from "./sent-marks.js";
import { openTerminal } from "./adapters/resume.js";
import { registerChats } from "./adapters/t3-chat.js";
import { pageTag, streamChat, streamType } from "./chat-stream.js";
import { readAsks } from "./core/asks.js";
import { processLock } from "./process-lock.js";
import { session } from "./adapters/util.js";
import { buildState, collect, revisionOf, within } from "./state.js";
import { codexMaxReply, maxReply } from "./live/wire.js";
import { describeWorkers, hasWorkerHistory, launcher, workerClaimed, workerLinks } from "./subagents.js";

const UI = new URL("../ui/", import.meta.url);
const FILES = {
  "/": ["index.html", "text/html"],
  "/style.css": ["style.css", "text/css"],
  "/first.css": ["first.css", "text/css"],
  "/first.js": ["first.js", "text/javascript"],
  "/explorer.css": ["explorer.css", "text/css"],
  "/explorer.js": ["explorer.js", "text/javascript"],
  "/chat.css": ["chat.css", "text/css"],
  "/chat.js": ["chat.js", "text/javascript"],
  "/catalog.js": ["../src/core/catalog.js", "text/javascript"],
  "/coach.js": ["../src/core/coach.js", "text/javascript"],
  "/guide.js": ["guide.js", "text/javascript"],
  "/guide-words.js": ["guide-words.js", "text/javascript"],
  "/guide.css": ["guide.css", "text/css"],
  "/app.js": ["app.js", "text/javascript"],
  "/i18n.js": ["i18n.js", "text/javascript"],
  "/reply.js": ["reply.js", "text/javascript"],
  ...Object.fromEntries(LANGS.filter((l) => l !== "en" && l !== "es").map((l) => [`/lang/${l}.js`, [`lang/${l}.js`, "text/javascript"]])),
};
const HEADERS = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Cache-Control": "no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
const MAX_BODY = 100_000;
const MAX_TEXT = 20_000;
const FRESH_MS = 1_000;
const LOOK_MS = 15_000;

export const newToken = () => randomBytes(32).toString("base64url");
const isCli = id => typeof id === "string" && /^(claude|codex):/.test(id);
const mayHaveGone = ([, { result, detail }]) => result === "delivered" || result === "queued" || detail === "check_thread_before_retry";
const digest = (s) => createHash("sha256").update(s).digest();

export function createWaitdeck({ adapters, env, version = "0", token = newToken(), allowReplies = false, allowSubagents = false, demo = null, snapshot: privateCopy = false, live = null }) {
  if (allowSubagents && (!allowReplies || !env.t3Only || adapters.length !== 1 || adapters[0].id !== "t3" ||
      demo || privateCopy || live || env.terminal || env.local)) throw Error("Incompatible subagent mode");
  if (live) {
    if (!allowReplies || demo || privateCopy || env.terminal || env.local || env.t3Only) throw Error("Incompatible live mode");
    adapters = [live.adapter];
  }
  if (privateCopy) {
    if (allowReplies || demo || env.terminal || env.local) throw Error("Incompatible snapshot mode");
    adapters = [];
  }
  let demoFiles;
  const history = !live && !privateCopy && !demo && adapters.find(a => a.id === "t3" && a.chat);
  let cache = null, pending = null;
  const tries = new Map(), run = randomBytes(9).toString("base64url"); // `run` tells the page that this memory of tries is another one

  // Session and moment -> the reply that may have gone out to it, for the tabs that still show the question open.
  const gone = new Map();
  const launch = allowSubagents && launcher({env,adapter:adapters[0],run,
    alive:() => server.listening, refresh:() => { if (cache) cache.at = -Infinity; }});
  let clock = 0; // what came first: a reading or a reply
  /** The tries that this reply stopped never went out, and never will: asked again they say so, without its text. */
  const letGo = (g) => { for (const attempt of g.told) if (tries.has(attempt)) tries.get(attempt).answer = Promise.resolve([409, { error: "changed", detail: "not_sent" }]); };

  /** Several tabs, or a slow disk, share one reading. */
  function read() {
    if (!live && cache && env.now() - cache.at < FRESH_MS) return Promise.resolve(cache);
    pending ??= (async () => {
      const began = ++clock;
      const found = demo ? { adapters: demo.adapters, sessions: demo.sessions(env.now()) } : await collect(adapters, env);
      const now = env.now();
      // Once the session has moved on, its revision is enough to turn an old reply away. A reading that began before the reply
      // went out may show an earlier moment: that one says nothing. Nor does a closed session: reopened, it is where it was.
      const revs = new Map(gone.size ? found.sessions.filter((s) => !s.closed).map((s) => [s.id, revisionOf(s, Boolean(demo))]) : []);
      for (const [key, g] of gone) {
        if (!g.settled || g.settled >= began || !revs.has(g.id) || revs.get(g.id) === g.rev) continue;
        gone.delete(key);
        letGo(g);
      }
      const links = !demo && !live && !privateCopy ? workerLinks(env,found.sessions) : null;
      const state = buildState({ ...found, version, run, demo: Boolean(demo), repliesEnabled: allowReplies, now, links });
      if (links) describeWorkers(state,found.sessions,links,allowSubagents);
      if (demo?.firstSteps) state.firstSteps = true;
      if (live) return { state: { ...state, live: live.info() }, sessions: found.sessions };
      const chats = history && registerChats(state,found.sessions);
      cache = { at: now, sessions: found.sessions, state, chats };
      return cache;
    })().finally(() => { pending = null; });
    return pending;
  }

  const processing = [202, { result: "pending" }];
  /** A duplicate try gets the first answer, even if it is still pending. */
  async function sendOnce(body, background) {
    const { id, text, attempt, run: seen, rev } = body ?? {};
    if (live && (seen !== run || typeof rev !== "string" || !attempt || typeof id !== "string" || body.over !== undefined))
      return [409, { error: "changed", detail: "not_sent" }];
    if (seen !== undefined && seen !== run) return [409, { error: "changed" }];
    if (attempt === undefined) return sendAlone(body);
    if (typeof attempt !== "string" || !attempt || attempt.length > 64) return [400, { error: "bad_request" }];
    const known = tries.get(attempt), mark = digest(JSON.stringify([id, text, body.requireIdle === true])).toString("base64");
    if (known) {
      if (known.mark !== mark) return [409, { error: "attempt_reused" }];
      if (known.rev !== rev) return [409, { error: "changed" }];
      return background && known.pending ? processing : known.answer;
    }
    const mine = { mark, id, rev, pending: true };
    // Only the adapter may deliver a reply. A 202 merely says the attempt can be looked up.
    const work = live ? answerLive(body) : sendAlone(body, mine);
    mine.answer = work.catch(() => [200, { result: "failed", detail: "check_thread_before_retry" }]).then(answer => {
      mine.pending = false;
      delete mine.controller;
      // A late CLI receipt must still describe the original try, even after a definite failure.
      // The page assigns a fresh number to the next explicit send.
      const keepReceipt = !live && isCli(id) && seen === run && typeof rev === "string";
      if (!keepReceipt && !mayHaveGone(answer) && (live || answer[1].detail !== "not_sent")) tries.delete(attempt);
      return answer;
    });
    tries.set(attempt, mine);
    return background ? processing : mine.answer;
  }

  // Live Stop connections are single-use. The page never supplies a CLI
  // session ID, and a receipt holds only the outcome, never the reply text.
  async function answerLive(body, release = false) {
    const { id, rev, text } = body ?? {};
    const stale = [409, { error: "changed", detail: "not_sent" }];
    const prefix = live.adapter.id + ":";
    if (body?.run !== run || typeof id !== "string" || !id.startsWith(prefix) || !/^[a-f0-9]{32}$/.test(id.slice(prefix.length))) return stale;
    const limit = live.adapter.id === "codex" ? codexMaxReply : maxReply;
    if (!release && (typeof text !== "string" || !text.trim() || text.length > limit || text.includes("\0") || !text.isWellFormed()))
      return [400, { error: "bad_request" }];
    const current = await live.adapter.read(env, id.slice(prefix.length));
    if (!current || current.id !== id || revisionOf(current) !== rev) return stale;
    if (release) return live.release(current.nativeId) ? [200, { result: "released" }] : stale;
    const result = await live.adapter.send(env, current.nativeId, text);
    return result.detail === "not_sent" ? stale : [200, result];
  }

  /**
   * One reply for each thing a session says, whichever tab it comes from: T3 Code may take a moment to show the first one, and
   * until then the second tab still sees the question open. If nobody knows whether the first arrived, the second is told the
   * same with the text that is in doubt, which may not be theirs, and only goes out once its person has looked: `over` is the
   * try they say did not arrive. Kept by session and moment, so a late reply to an earlier one does not touch this one.
   */
  async function sendAlone(body, owner) {
    const { id, rev, attempt, over } = body ?? {};
    if (demo || typeof id !== "string" || typeof rev !== "string") return send(body);
    const key = JSON.stringify([id, rev]), arrived = ++clock;
    let looked; // when the person was told of the try that they now say did not arrive
    for (let before; (before = gone.get(key));) {
      const answer = await before.answer.catch(() => null);
      // This attempt arrived during the previous check. A stop or a definite
      // failure must not promote a waiting tab into a fresh CLI launch.
      if (isCli(id) && (gone.get(key) !== before || !answer || !mayHaveGone(answer)))
        return [409, { error: "changed", detail: "not_sent" }];
      if (gone.get(key) !== before) continue;
      if (!answer || !mayHaveGone(answer)) { gone.delete(key); continue; }
      // A CLI turn cannot be repeated after an uncertain delivery. The competing tab's own text never went out.
      if (answer[1].detail !== "check_thread_before_retry" || (before.text !== body.text && isCli(id))) return [409, { error: "changed", detail: "not_sent" }];
      // The person looked before this request: if the try was still going out then, what they saw proves nothing.
      if (before.settled && before.settled < arrived && typeof over === "string" && (over === before.attempt || before.told.has(over))) { looked = before.seen; letGo(before); break; }
      if (attempt !== before.attempt) before.told.add(attempt);
      return [answer[0], { ...answer[1], text: before.text }];
    }
    // A competing attempt waiting for somebody else's result never owns their client.
    if (owner && isCli(id) && body.run === run) owner.controller = new AbortController();
    const seen = {};
    const before = body.requireIdle === true &&
      cache?.state.sessions.find(s => s.id === id && s.rev === rev)?.children;
    const mine = { id, rev, attempt, text: body.text, told: new Set(), settled: 0, seen, answer: send(body, looked, owner?.controller?.signal, seen) };
    gone.set(key, mine);
    try {
      const answer = await mine.answer;
      const { result } = answer[1];
      if (result === "delivered" || result === "queued") mine.receipt = result;
      if (before && result === "delivered") mine.nativeBefore = new Set(before.map(c => c.id));
      if (!mayHaveGone(answer) && gone.get(key) === mine) gone.delete(key);
      return answer;
    } catch (e) {
      if (gone.get(key) === mine) gone.delete(key);
      throw e;
    } finally { mine.settled = ++clock; seen.at = env.now(); }
  }

  /** One session as it is on the disk right now, without waiting for the other tools or trusting anything read before. */
  async function look(session, requireIdle = false) {
    if (demo) return demo.sessions(env.now()).find((s) => s.id === session.id);
    const adapter = adapters.find((a) => a.id === session.harness);
    let linked;
    if (requireIdle && hasWorkerHistory(env,session)) {
      // The association lives outside T3. Resolve it even if the cached page
      // predates the link. The adapter rechecks the entire family at dispatch.
      const sessions = await within(adapter.listFresh(env), LOOK_MS);
      const links = workerLinks(env,sessions);
      const source = buildState({sessions,now:env.now(),links}).sessions.find(s => s.id === session.id);
      if (links.failed || !source || source.workerBusy) return {...session,reply:"none"};
      linked = links.byParent.get(session.id);
    }
    if (adapter.read) return within(adapter.read(env, session.nativeId, { requireIdle, linked }), LOOK_MS);
    return (await within(adapter.list(env), LOOK_MS)).find((s) => s.id === session.id);
  }

  // The terminal belongs to this process. No prompt, command or path comes from the page.
  let terminalId = null, terminalKey = null, terminalStarted = false;
  // A native client can stay open across several turns. The durable per-turn
  // claim handles retries, this process lock covers the whole conversation.
  const lockChat = id => processLock("waitdeck-cli-" + digest(id.toLowerCase()).toString("hex"), new Error("Chat busy"));
  async function terminal(body, socket) {
    if (!env.terminal || demo) return [403, { error: "forbidden" }];
    if (!isCli(body?.id)) return [400, { error: "bad_request" }];
    const startYes = body.startYes === true;
    if (startYes && !env.startOnYes) return [403, { error: "forbidden" }];
    if (("startYes" in body && !startYes) || (startYes && Object.keys(body).some(k => !["id", "rev", "run", "startYes"].includes(k))))
      return [400, { error: "bad_request" }];
    const { id, rev } = body, blocked = [409, { error: "changed" }];
    const shown = cache?.sessions.find(s => s.id === id);
    if (terminalId || body.run !== run || shown?.reply !== "now" || revisionOf(shown) !== rev) return blocked;
    const current = await look(shown).catch(() => null);
    if (socket.destroyed || terminalId || current?.id !== id || current.reply !== "now" || revisionOf(current) !== rev) return blocked;
    if (startYes) {
      const asks = readAsks(current, env.now());
      if (!globalThis.WaitdeckReply.singleYes(current.lastText, asks)) return blocked;
    }
    let release;
    try { release = claimSending(env, current); } catch { return blocked; }
    if (!release) return blocked;
    let unlock;
    try { unlock = await lockChat(id); } catch { /* fail closed */ }
    if (!unlock || socket.destroyed || !server.listening || terminalId) {
      release({ result: "unsupported" });
      unlock?.();
      return blocked;
    }
    terminalId = id;
    terminalKey = randomBytes(9).toString("base64url");
    return new Promise(resolve => {
      let ended = false, launched = false;
      const close = () => {
        if (ended) return;
        ended = true;
        terminalId = null;
        terminalKey = null;
        terminalStarted = false;
        release(launched && startYes ? { result: "failed", detail: "check_thread_before_retry" } : { result: "unsupported" });
        unlock();
        if (cache) cache.at = -Infinity;
        resolve([503, { error: "unavailable" }]);
      };
      try {
        const child = openTerminal(env, current, startYes);
        if (!child) return close();
        // A failed signal can emit 'error' while the client is still alive.
        // Once it has started only 'close' releases the conversation.
        child.on("error", () => { if (!launched) close(); });
        child.once("close", close);
        child.once("spawn", () => {
          if (ended) return;
          launched = true;
          terminalStarted = startYes;
          resolve([200, { opened: true, terminalKey }]);
        });
      } catch { close(); }
    });
  }

  async function send(body, looked, signal, seen) {
    const { id, text, rev } = body ?? {};
    if (typeof id !== "string" || typeof text !== "string" || !text.trim() || text.length > MAX_TEXT || (rev !== undefined && typeof rev !== "string")) return [400, { error: "bad_request" }];
    // Only sessions the page is showing: an id made up by the caller never reaches an adapter.
    const shown = (cache ?? await read()).sessions.find((s) => s.id === id) ?? (await read()).sessions.find((s) => s.id === id);
    if (!shown) return [404, { error: "unknown_session" }];
    let session;
    // This optional restriction can only narrow an otherwise authorized T3
    // send. Never infer delegation from words in an ordinary conversation.
    const idle = body.requireIdle === true;
    if (idle && (demo || shown.harness !== "t3" || !body.attempt || !rev || body.run !== run))
      return [409, { error: "changed", detail: "not_sent" }];
    try { session = await look(shown, idle); }
    catch { return [200, { result: "failed", detail: "send_failed" }]; } // nothing has gone out without that last look
    if (!session) return [404, { error: "unknown_session" }];
    if (shown.place?.chatStamp !== session.place?.chatStamp) {
      if (cache) cache.at = -Infinity;
      return [409, {error:"changed", detail:"not_sent"}];
    }
    if (idle && (session.id !== id || session.parentId || session.closed || session.state !== "done" ||
      session.queued || session.place?.activeHelpers || session.reply !== "now")) {
      if (cache) cache.at = -Infinity;
      return [409, { error: "changed", detail: "not_sent" }];
    }
    if (signal?.aborted) return [409, { error: "changed", detail: "not_sent" }];
    if (rev !== undefined && rev !== revisionOf(session, Boolean(demo))) { if (cache) cache.at = -Infinity; return [409, { error: "changed", detail: "not_sent" }]; } // the page gets a new reading next
    if (session.reply === "none") return [200, { result: "unsupported", detail: null }];
    if (demo) return [200, { result: "delivered", detail: null }];
    const adapter = adapters.find((a) => a.id === session.harness);
    const local = session.harness === "claude" || session.harness === "codex";
    if (local && (terminalId === id || !env.local?.[session.harness] || session.id !== id || shown.reply !== "now" ||
        !rev || !body.attempt || body.run !== run)) return [409, { error: "changed", detail: "not_sent" }];
    // The T3 reader identifies its local threads with place, even before a first run.
    // Another round can hold the same revision. The map can resume interrupted runs too.
    let noted;
    if (local || (session.harness === "t3" && (session.place || session.state === "error"))) {
      // A CLI can outlive the page. Never start another process for the same turn after an ambiguous result.
      try { noted = claimSending(env, session, local ? undefined : looked, seen); }
      catch { return [200, { result: "failed", detail: "send_failed" }]; } // what cannot be noted is not sent
      if (!noted) return [200, { result: "failed", detail: "check_thread_before_retry" }];
      if (idle) {
        let held = true;
        try { held = workerClaimed(env,session); } catch { /* unreadable receipts cannot authorize another request */ }
        if (held) {
          noted({result:"unsupported"});
          return [409, {error:"changed",detail:"not_sent"}];
        }
      }
    } else if (looked && !recentCheck(env.now(), looked.at)) {
      return [200, { result: "failed", detail: "check_thread_before_retry" }];
    }
    let unlock;
    if (local) {
      try { unlock = await lockChat(id); }
      catch {
        noted({ result: "unsupported" });
        return [409, { error: "changed", detail: "not_sent" }];
      }
    }
    // A receipt, an error or even a successful kill request can precede exit.
    // Transfer the lock to the process as soon as one exists. If launch never
    // gets that far the finally block below is still responsible for it.
    const onClient = (child, stop = () => { try { child.kill(); } catch { /* wait for the receipt */ } }) => {
      const release = unlock;
      unlock = undefined;
      signal?.addEventListener("abort", stop, { once: true });
      child.once("close", () => { signal?.removeEventListener("abort", stop); release(); });
    };
    try {
      if (signal?.aborted) {
        noted?.({ result: "unsupported" });
        return [409, { error: "changed", detail: "not_sent" }];
      }
      // An adapter that breaks halfway may have delivered it: that is not a sure failure.
      const answer = await adapter.send(local ? { ...env, target: session, onClient } : env, session.nativeId, text).catch(() => ({ result: "failed", detail: "check_thread_before_retry" }));
      noted?.(answer);
      if (cache) cache.at = -Infinity;
      return [200, { result: answer.result, detail: answer.detail ?? null }];
    } finally { await unlock?.(); }
  }

  let readers = 0;
  const server = createServer((req, res) => {
    const reply = (code, type, body, extra) => {
      res.writeHead(code, { ...HEADERS, "Content-Type": `${type}; charset=utf-8`, ...extra });
      res.end(body);
    };
    const json = (code, data) => reply(code, "application/json", JSON.stringify(data));
    handle(req, res, reply, json).catch(() => { if (!res.headersSent) json(500, { error: "internal" }); else res.destroy(); });
  });
  if (history?.close) server.once("close", () => history.close(env));

  async function handle(req, res, reply, json) {
    // Host: stops another website from reaching this port through its own domain name (DNS rebinding).
    const { port } = server.address();
    const host = req.headers.host;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return json(403, { error: "forbidden" });
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== `http://${host}`) return json(403, { error: "forbidden" });

    const path = req.url.split("?")[0];
    if (demo && req.method === "GET" && (path === "/map.html" || path.startsWith("/demo-map-"))) {
      const { demoMapFiles } = await import("./map/demo-page.js");
      demoFiles ??= demoMapFiles(env.now());
      const asset = demoFiles.get(path);
      if (asset) return reply(200, ...asset);
    }
    if (req.method === "GET" && Object.hasOwn(FILES, path)) {
      const [name, type] = FILES[path];
      const file = await readFile(new URL(name, UI)), lang = path === "/" && !privateCopy && !live && !demo && toolsLang(env);
      if ((privateCopy || live) && path === "/") return reply(200, type, String(file).replace('<html lang="en"',
        '$& data-' + (live ? "live" : "snapshot") + ' translate="no" spellcheck="false" autocorrect="off"'));
      return reply(200, type, lang ? String(file).replace('<html lang="en"', `$& data-lang="${lang}"`) : file); // one of LANGS, never what the setting says
    }
    if (!path.startsWith("/api/")) return json(404, { error: "not_found" });

    const given = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
    if (!timingSafeEqual(digest(given), digest(token))) return json(401, { error: "token" });

    if (history && req.method === "GET" && path === "/api/chat") {
      // The client chooses an opaque entry in the current inbox, never a path
      // or native thread ID. No prompt or cursor appears in the address bar.
      const key = req.headers["x-waitdeck-chat"], before = req.headers["x-waitdeck-before"];
      if (!/^[\w-]{24}$/.test(key) || (before != null && !/^[1-9]\d{0,15}\.[\w-]{24}$/.test(before)))
        return json(400, {error:"bad_request"});
      const chain = (await read()).chats.get(key);
      if (!chain) return json(409, {error:"changed"});
      if (res.destroyed) return;
      // Leave browser connections free for navigation, replies and other tabs.
      // Take the change counter before reading, so the first edit can't fall in a gap.
      let follow, page;
      if (!before && readers < 3 && req.headers.accept === streamType) {
        try { follow = history.followChat?.(env,chain,key); } catch { /* ordinary page below */ }
      }
      try { page = history.chat(env,chain,key,before); }
      catch { return json(503, {error:"unreadable"}); }
      if (!page) return json(409, {error:"changed"});
      const body = JSON.stringify(page), etag = pageTag(body), known = req.headers["if-none-match"];
      if (follow) {
        readers++;
        res.once("close",() => readers--);
        return streamChat(res,{headers:HEADERS,page,etag,known,read:follow,active:() => server.listening && cache?.chats.has(key)});
      }
      if (known === etag) return reply(304, "application/json", "", {ETag:etag});
      return reply(200, "application/json", body, {ETag:etag});
    }

    if (req.method === "GET" && path === "/api/state") {
      const snapshot = await read();
      let { state } = snapshot;
      if (live) return json(200, state);
      if (allowReplies && !demo) {
        if (env.terminal) state = { ...state, terminalEnabled: true, terminalId, terminalKey };
        if (env.terminal && env.startOnYes) state = { ...state, startOnYes: true, terminalStarted };
        // A restart forgets in-memory receipts, not an earlier CLI claim. This also applies to print mode.
        const held = new Set(snapshot.sessions.filter(s => isCli(s.id) && s.reply === "now" && s.id !== terminalId &&
          !gone.get(JSON.stringify([s.id, revisionOf(s)]))?.receipt && cliTurnHeld(env, s)).map(s => s.id));
        if (held.size) state = { ...state, sessions: state.sessions.map(s => held.has(s.id) ? { ...s, reply: "none", resumeBlock: "check" } : s) };
      }
      const shared = allowReplies && !demo ? t3Receipts(env, snapshot.sessions) : null;
      if (!gone.size && !shared?.size) return json(200, state);
      // A second tab may still see the exact question we just answered. Share only
      // confirmed outcomes, never the draft, attempt id or another revision's result.
      const sessions = state.sessions.map((s) => {
        const note = gone.get(JSON.stringify([s.id, s.rev]));
        const turnReceipt = note?.receipt ?? shared?.get(s.id);
        // A live notice for this server and turn only. New native children
        // retire it without claiming a particular child came from the request.
        if (note?.nativeBefore) {
          if (s.children.some(c => !c.linked && !c.parentId && !c.indirect && !note.nativeBefore.has(c.id)))
            delete note.nativeBefore;
          else return { ...s, turnReceipt, nativeRequested:true };
        }
        return turnReceipt ? { ...s, turnReceipt } : s;
      });
      return json(200, { ...state, sessions });
    }
    const snapshotRequest = privateCopy && path === "/api/snapshot";
    const worker = path === "/api/subagent/prepare" || path === "/api/subagent/start";
    if (req.method === "POST" && (worker || snapshotRequest || path === "/api/send" || (live && path === "/api/release") || path === "/api/receipt" || path === "/api/terminal" || path === "/api/cancel")) {
      if (worker && !launch) return json(403, {error:"subagents_off"});
      if (!snapshotRequest && !allowReplies) return json(403, { error: "replies_off" });
      if (origin === undefined || req.headers["content-type"] !== "application/json") return json(403, { error: "forbidden" });
      const body = await readBody(req);
      if (body === null) return json(413, { error: "too_large" });
      let data;
      try { data = JSON.parse(body); } catch { return json(400, { error: "bad_request" }); }
      if (worker) return json(...(await launch(path.endsWith("/prepare") ? "prepare" : "start",data,req.socket)));
      if (snapshotRequest) {
        // A pure projection for this request. Never add it to the cache, attempts or adapters.
        const { harness, message, authorized } = data ?? {};
        if (authorized !== true || Object.keys(data).length !== 3 || !["t3", "claude", "codex"].includes(harness) ||
            !globalThis.WaitdeckReply.safeExcerpt(message)) return json(400, { error: "bad_snapshot" });
        const now = env.now(), at = new Date(now).toISOString();
        const excerpt = session(harness, "snapshot", {
          title: { t3: "T3 Code", claude: "Claude Code", codex: "Codex" }[harness], project: "Waitdeck",
          state: "done", lastText: message, createdAt: at, lastActivityAt: at,
        });
        return json(200, buildState({ sessions: [excerpt], adapters: [], version, run, demo: false, repliesEnabled: false, now }));
      }
      if (path === "/api/terminal") return json(...(await terminal(data, req.socket)));
      if (live && path === "/api/release") return json(...(await answerLive(data, true)));
      const background = !live && req.headers.prefer === "respond-async" && isCli(data?.id) && data.run === run && typeof data.rev === "string";
      if (path === "/api/receipt" || path === "/api/cancel") {
        // A reloaded tab may wait for a known try. Missing receipts must never start a send.
        const known = tries.get(data?.attempt);
        if (!known || data.run !== run || data.id !== known.id || data.rev !== known.rev)
          return json(404, { error: "unknown_attempt" });
        if (path === "/api/cancel") {
          if (Object.keys(data).some(k => !["id", "rev", "run", "attempt"].includes(k))) return json(400, { error: "bad_request" });
          if (!known.pending || !known.controller) return json(409, { error: "unavailable" });
          // Request a stop once. Only the original receipt can establish the outcome.
          known.controller.abort();
          return json(202, { result: "stopping" });
        }
        if (background && known.pending) {
          const stopping = known.controller?.signal.aborted === true;
          return json(202, { result: "pending", canStop: !!known.controller && !stopping, stopping });
        }
        const [code, { result, detail, error }] = await known.answer;
        return json(code, { result, detail, error });
      }
      return json(...(await sendOnce(data, background)));
    }
    return json(404, { error: "not_found" });
  }

  return {
    server, token,
    /** Tries the port and, if it is taken, the next ones. Port 0 lets the system choose. */
    async listen(port, tries = 10) {
      for (let p = port; ; p++) {
        try {
          await new Promise((ok, fail) => {
            server.once("error", fail);
            server.listen(p, "127.0.0.1", () => { server.off("error", fail); ok(); });
          });
          return `http://127.0.0.1:${server.address().port}/`;
        } catch (e) {
          if (e.code !== "EADDRINUSE" || p >= port + tries - 1 || p >= 65535) throw e;
        }
      }
    },
  };
}

async function readBody(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size <= MAX_BODY) parts.push(part); // the rest is read and dropped, so that the 413 gets back
  }
  return size > MAX_BODY ? null : Buffer.concat(parts).toString("utf8");
}
