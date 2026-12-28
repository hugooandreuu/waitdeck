// Local web server. It only listens on this computer, every read needs the token and it never talks to the internet.
import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { LANGS, toolsLang } from "./lang.js";
import { claimSending } from "./sent-marks.js";
import { buildState, collect, revisionOf, within } from "./state.js";

const UI = new URL("../ui/", import.meta.url);
const FILES = {
  "/": ["index.html", "text/html"],
  "/style.css": ["style.css", "text/css"],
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

export function createWaitdeck({ adapters, env, version = "0", token = newToken(), allowReplies = false, demo = null }) {
  let cache = null, pending = null;
  const tries = new Map(), run = randomBytes(9).toString("base64url"); // `run` tells the page that this memory of tries is another one

  // Session and moment -> the reply that may have gone out to it, for the tabs that still show the question open.
  const gone = new Map();
  let clock = 0; // what came first: a reading or a reply
  /** The tries that this reply stopped never went out, and never will: asked again they say so, without its text. */
  const letGo = (g) => { for (const attempt of g.told) if (tries.has(attempt)) tries.get(attempt).answer = Promise.resolve([409, { error: "changed", detail: "not_sent" }]); };

  /** Several tabs, or a slow disk, share one reading. */
  function read() {
    if (cache && env.now() - cache.at < FRESH_MS) return Promise.resolve(cache);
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
      cache = { at: now, sessions: found.sessions, state: buildState({ ...found, version, run, demo: Boolean(demo), repliesEnabled: allowReplies, now }) };
      return cache;
    })().finally(() => { pending = null; });
    return pending;
  }

  const processing = [202, { result: "pending" }];
  /** A duplicate try gets the first answer, even if it is still pending. */
  async function sendOnce(body, background) {
    const { id, text, attempt, run: seen, rev } = body ?? {};
    if (seen !== undefined && seen !== run) return [409, { error: "changed" }];
    if (attempt === undefined) return sendAlone(body);
    if (typeof attempt !== "string" || !attempt || attempt.length > 64) return [400, { error: "bad_request" }];
    const known = tries.get(attempt), mark = digest(JSON.stringify([id, text])).toString("base64");
    if (known) {
      if (known.mark !== mark) return [409, { error: "attempt_reused" }];
      if (known.rev !== rev) return [409, { error: "changed" }];
      return background && known.pending ? processing : known.answer;
    }
    const mine = { mark, id, rev, pending: true };
    // Only the adapter may deliver a reply. A 202 merely says the attempt can be looked up.
    mine.answer = sendAlone(body).catch(() => [200, { result: "failed", detail: "check_thread_before_retry" }]).then(answer => {
      mine.pending = false;
      // A late CLI receipt must still describe the original try, even after a definite failure.
      // The page assigns a fresh number to the next explicit send.
      const keepReceipt = isCli(id) && seen === run && typeof rev === "string";
      if (!keepReceipt && !mayHaveGone(answer) && answer[1].detail !== "not_sent") tries.delete(attempt);
      return answer;
    });
    tries.set(attempt, mine);
    return background ? processing : mine.answer;
  }

  /**
   * One reply for each thing a session says, whichever tab it comes from: T3 Code may take a moment to show the first one, and
   * until then the second tab still sees the question open. If nobody knows whether the first arrived, the second is told the
   * same with the text that is in doubt, which may not be theirs, and only goes out once its person has looked: `over` is the
   * try they say did not arrive. Kept by session and moment, so a late reply to an earlier one does not touch this one.
   */
  async function sendAlone(body) {
    const { id, rev, attempt, over } = body ?? {};
    if (demo || typeof id !== "string" || typeof rev !== "string") return send(body);
    const key = JSON.stringify([id, rev]), arrived = ++clock;
    let looked; // when the person was told of the try that they now say did not arrive
    for (let before; (before = gone.get(key));) {
      const answer = await before.answer.catch(() => null);
      if (gone.get(key) !== before) continue;
      if (!answer || !mayHaveGone(answer)) { gone.delete(key); continue; }
      // A CLI turn cannot be repeated after an uncertain delivery. The competing tab's own text never went out.
      if (answer[1].detail !== "check_thread_before_retry" || (before.text !== body.text && isCli(id))) return [409, { error: "changed", detail: "not_sent" }];
      // The person looked before this request: if the try was still going out then, what they saw proves nothing.
      if (before.settled && before.settled < arrived && typeof over === "string" && (over === before.attempt || before.told.has(over))) { looked = before.at; letGo(before); break; }
      if (attempt !== before.attempt) before.told.add(attempt);
      return [answer[0], { ...answer[1], text: before.text }];
    }
    const mine = { id, rev, attempt, text: body.text, told: new Set(), settled: 0, at: 0, answer: send(body, looked) };
    gone.set(key, mine);
    try {
      const answer = await mine.answer;
      const { result } = answer[1];
      if (result === "delivered" || result === "queued") mine.receipt = result;
      if (!mayHaveGone(answer) && gone.get(key) === mine) gone.delete(key);
      return answer;
    } catch (e) {
      if (gone.get(key) === mine) gone.delete(key);
      throw e;
    } finally { mine.settled = ++clock; mine.at = env.now(); }
  }

  /** One session as it is on the disk right now, without waiting for the other tools or trusting anything read before. */
  async function look(session) {
    if (demo) return demo.sessions(env.now()).find((s) => s.id === session.id);
    const adapter = adapters.find((a) => a.id === session.harness);
    if (adapter.read) return within(adapter.read(env, session.nativeId), LOOK_MS);
    return (await within(adapter.list(env), LOOK_MS)).find((s) => s.id === session.id);
  }

  async function send(body, looked) {
    const { id, text, rev } = body ?? {};
    if (typeof id !== "string" || typeof text !== "string" || !text.trim() || text.length > MAX_TEXT || (rev !== undefined && typeof rev !== "string")) return [400, { error: "bad_request" }];
    // Only sessions the page is showing: an id made up by the caller never reaches an adapter.
    const shown = (cache ?? await read()).sessions.find((s) => s.id === id) ?? (await read()).sessions.find((s) => s.id === id);
    if (!shown) return [404, { error: "unknown_session" }];
    let session;
    try { session = await look(shown); }
    catch { return [200, { result: "failed", detail: "send_failed" }]; } // nothing has gone out without that last look
    if (!session) return [404, { error: "unknown_session" }];
    if (rev !== undefined && rev !== revisionOf(session, Boolean(demo))) { if (cache) cache.at = -Infinity; return [409, { error: "changed", detail: "not_sent" }]; } // the page gets a new reading next
    if (session.reply === "none") return [200, { result: "unsupported", detail: null }];
    if (demo) return [200, { result: "delivered", detail: null }];
    const adapter = adapters.find((a) => a.id === session.harness);
    const local = session.harness === "claude" || session.harness === "codex";
    if (local && (!env.local?.[session.harness] || session.id !== id || shown.reply !== "now" ||
        !rev || !body.attempt || body.run !== run)) return [409, { error: "changed", detail: "not_sent" }];
    // An interrupted T3 thread can also be resumed from the map, in another process: whoever notes it first is the one that sends.
    let noted;
    if (local || (session.harness === "t3" && session.state === "error")) {
      // A CLI can outlive the page. Never start another process for the same turn after an ambiguous result.
      try { noted = claimSending(env, session, local ? undefined : looked); }
      catch { return [200, { result: "failed", detail: "send_failed" }]; } // what cannot be noted is not sent
      if (!noted) return [200, { result: "failed", detail: "check_thread_before_retry" }];
    }
    // An adapter that breaks halfway may have delivered it: that is not a sure failure.
    const answer = await adapter.send(local ? { ...env, target: session } : env, session.nativeId, text).catch(() => ({ result: "failed", detail: "check_thread_before_retry" }));
    noted?.(answer);
    if (cache) cache.at = -Infinity;
    return [200, { result: answer.result, detail: answer.detail ?? null }];
  }

  const server = createServer((req, res) => {
    const reply = (code, type, body) => {
      res.writeHead(code, { ...HEADERS, "Content-Type": `${type}; charset=utf-8` });
      res.end(body);
    };
    const json = (code, data) => reply(code, "application/json", JSON.stringify(data));
    handle(req, reply, json).catch(() => { if (!res.headersSent) json(500, { error: "internal" }); else res.destroy(); });
  });

  async function handle(req, reply, json) {
    // Host: stops another website from reaching this port through its own domain name (DNS rebinding).
    const { port } = server.address();
    const host = req.headers.host;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return json(403, { error: "forbidden" });
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== `http://${host}`) return json(403, { error: "forbidden" });

    const path = req.url.split("?")[0];
    if (req.method === "GET" && Object.hasOwn(FILES, path)) {
      const [name, type] = FILES[path];
      const file = await readFile(new URL(name, UI)), lang = path === "/" && toolsLang(env);
      return reply(200, type, lang ? String(file).replace('<html lang="en"', `$& data-lang="${lang}"`) : file); // one of LANGS, never what the setting says
    }
    if (!path.startsWith("/api/")) return json(404, { error: "not_found" });

    const given = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
    if (!timingSafeEqual(digest(given), digest(token))) return json(401, { error: "token" });

    if (req.method === "GET" && path === "/api/state") {
      const { state } = await read();
      if (!gone.size) return json(200, state);
      // A second tab may still see the exact question we just answered. Share only
      // confirmed outcomes, never the draft, attempt id or another revision's result.
      const sessions = state.sessions.map((s) => {
        const turnReceipt = gone.get(JSON.stringify([s.id, s.rev]))?.receipt;
        return turnReceipt ? { ...s, turnReceipt } : s;
      });
      return json(200, { ...state, sessions });
    }
    if (req.method === "POST" && (path === "/api/send" || path === "/api/receipt")) {
      if (!allowReplies) return json(403, { error: "replies_off" });
      if (origin === undefined || req.headers["content-type"] !== "application/json") return json(403, { error: "forbidden" });
      const body = await readBody(req);
      if (body === null) return json(413, { error: "too_large" });
      let data;
      try { data = JSON.parse(body); } catch { return json(400, { error: "bad_request" }); }
      const background = req.headers.prefer === "respond-async" && isCli(data?.id) && data.run === run && typeof data.rev === "string";
      if (path === "/api/receipt") {
        // A reloaded tab may wait for a known try. Missing receipts must never start a send.
        const known = tries.get(data?.attempt);
        if (!known || data.run !== run || data.id !== known.id || data.rev !== known.rev)
          return json(404, { error: "unknown_attempt" });
        if (background && known.pending) return json(...processing);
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
