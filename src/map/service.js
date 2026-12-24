// The map's own local service. The page inside T3 Code asks it, so the map stays alive when the agent that opened it is gone.
// It only listens on this computer and only answers what is signed with the key, which never travels. Sending a continuation is opt-in.
import { createServer } from "node:http";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import t3 from "../adapters/t3.js";
import claude from "../adapters/claude.js";
import codex from "../adapters/codex.js";
import { collect, within } from "../state.js";
import { buildMap, SCHEMA } from "./data.js";
import { createGate, PROOF, signAnswer } from "./sign.js";

export const PORT = 39393;
const PATH = "/map/v1/state";
const ALL = "/map/v1/all"; // T3 Code, Claude Code and Codex together, for the page in a browser
const RESUME = "/map/v1/resume";
const HELLO = "/map/v1/hello/";
const FRESH_MS = 1_000;
const LOOK_MS = 15_000;
const MAX_BODY = 512;
const digest = (text) => createHash("sha256").update(text).digest();
/** What only this service can answer to a number it has never seen: it proves it has the key without the key travelling. */
const proof = (token, nonce) => createHmac("sha256", token).update(`waitdeck-map ${SCHEMA} ${nonce}`).digest("base64url");
const folder = (env) => join(env.home, ".waitdeck");

/** What map.json has to hold. The only check of it there is: two that differ would let one half of the program accept what the other refuses. */
export const isConfig = (data) => Number.isInteger(data?.port) && data.port > 0 && data.port < 65536 && typeof data.token === "string" && /^[\w-]{43}$/.test(data.token);

/** Port and key, the same after every restart: the page kept in the thread carries them. */
export function readConfig(env) {
  const file = join(folder(env), "map.json");
  const parse = () => {
    const text = readFileSync(file, "utf8");
    try {
      const data = JSON.parse(text);
      if (isConfig(data)) return { port: data.port, token: data.token, resume: data.resume === true };
    } catch { /* said below: the error of JSON.parse quotes the file, and the file holds the key */ }
    throw new Error(`${file} is damaged: delete it and open the map again.`);
  };
  try { return parse(); } catch (error) { if (error.code !== "ENOENT") throw error; }
  mkdirSync(folder(env), { recursive: true, mode: 0o700 });
  // "wx": if two start at once, the second one takes the key of the first.
  try { writeFileSync(file, JSON.stringify({ port: PORT, token: randomBytes(32).toString("base64url"), signed: true }), { mode: 0o600, flag: "wx" }); } catch (error) { if (error.code !== "EEXIST") throw error; }
  if (env.platform !== "win32") chmodSync(file, 0o600);
  return parse();
}

/** The names the user gave to their accounts in T3 Code. Nothing else is taken from that file. */
function accountNames(env) {
  try {
    const { providerInstances } = JSON.parse(readFileSync(join(env.home, ".t3", "userdata", "settings.json"), "utf8"));
    return Object.fromEntries(Object.entries(providerInstances ?? {}).flatMap(([id, x]) => (typeof x?.displayName === "string" ? [[id, x.displayName]] : [])));
  } catch { return {}; }
}

/** The bytes of a small body, or null if it is too long. */
async function smallBody(req) {
  if (Number(req.headers["content-length"]) > MAX_BODY) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Whether this is what `sentMarks` keeps: a list of digests, under the name of the program, so that no other file passes for it. */
export const areMarks = (data) => data?.app === "waitdeck-map" && Array.isArray(data.sent) && data.sent.every((m) => typeof m === "string" && /^[\w-]{43}$/.test(m));

/**
 * The cut turns that already got their message, on disk so that a restart does not forget them. It is noted before sending and
 * only taken back after a sure failure: whatever is in doubt is never sent twice. None is dropped for being old, because a
 * thread can stay cut for months; each one is 46 bytes and takes a press of the button.
 */
function sentMarks(env) {
  const file = join(folder(env), "map-sent.json");
  const load = () => {
    let text;
    try { text = readFileSync(file, "utf8"); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
    const data = JSON.parse(text);
    if (!areMarks(data)) throw new Error("damaged");
    return data.sent;
  };
  const save = (sent) => {
    mkdirSync(folder(env), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, JSON.stringify({ app: "waitdeck-map", sent }), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  };
  return {
    has: (mark) => load().includes(mark),
    add: (mark) => save([...load(), mark]),
    remove: (mark) => save(load().filter((m) => m !== mark)),
  };
}

/** The key and permission to resume are read on every request. */
export function createMapService({ env, key, resume = () => false, adapter = t3, others = [claude, codex] }) {
  let cache = null, pending = null, rest = null, asking = null;
  const tries = new Map(), marks = sentMarks(env), gate = createGate(() => env.now());
  const canResume = () => resume() === true;
  const read = () => {
    if (cache && Math.abs(env.now() - cache.at) < FRESH_MS) return cache;
    pending ??= (async () => {
      let sessions = [], error = null;
      try {
        if ((await adapter.detect(env)).found) sessions = await within(adapter.list(env), LOOK_MS);
        else error = "not_found";
      } catch (e) { error = ["format_changed", "timeout"].includes(e?.code) ? e.code : "unreadable"; } // a code only: the message could carry a path
      cache = { at: env.now(), sessions, names: accountNames(env), error };
      return cache;
    })().finally(() => { pending = null; });
    return pending;
  };

  const readOthers = () => {
    if (rest && Math.abs(env.now() - rest.at) < FRESH_MS) return rest;
    asking ??= (async () => {
      const found = await collect(others, env, LOOK_MS); // each with its own time limit and only a code if it fails
      rest = { at: env.now(), ...found };
      return rest;
    })().finally(() => { asking = null; });
    return asking;
  };

  /** Every program there is. One that fails is named with its code, and the others still show. */
  async function everything() {
    const [own, more] = await Promise.all([read(), readOthers()]);
    const readers = [{ name: adapter.name ?? "T3 Code", found: own.error !== "not_found", error: own.error === "not_found" ? null : own.error }, ...more.adapters];
    const failed = readers.filter((r) => r.error).map((r) => ({ app: r.name, code: r.error }));
    // An error for the whole map only when nothing at all could be read.
    const error = readers.some((r) => r.found && !r.error) ? null : failed[0]?.code ?? "not_found";
    const map = buildMap({ sessions: [...own.sessions, ...more.sessions], names: own.names, now: env.now(), error, canResume: canResume() && !own.error });
    return { ...map, failed: error ? [] : failed };
  }

  async function send({ id, rev, lang }) {
    let sessions;
    try { sessions = await within((adapter.listFresh ?? adapter.list).call(adapter, env), LOOK_MS); }
    catch { return [200, { result: "failed", detail: "send_failed" }]; }
    cache = null;
    if (!canResume()) return [403, { error: "disabled" }];
    const map = buildMap({ sessions, names: accountNames(env), now: env.now(), canResume: true });
    const target = map.projects.flatMap((p) => p.groups).flatMap((g) => g.threads).find((t) => t.id === id);
    if (target?.resume?.rev !== rev) return [409, { error: "changed" }];
    if (target.resume.quota) return [409, { error: "quota" }];
    // The turn that was cut, whatever the account is now or the message that T3 Code has not turned into a turn yet.
    const source = sessions.find((s) => s.nativeId === id);
    const mark = digest(JSON.stringify([id, source.place?.lastRun ?? rev])).toString("base64url");
    try {
      if (marks.has(mark)) return [200, { result: "failed", detail: "check_thread_before_retry" }];
      marks.add(mark);
    } catch { return [200, { result: "failed", detail: "send_failed" }]; } // what cannot be noted is not sent
    let result, detail;
    try { ({ result, detail } = await adapter.send(env, id, lang === "es" ? "sigue" : "continue")); }
    catch { return [200, { result: "failed", detail: "check_thread_before_retry" }]; }
    finally { cache = null; }
    if (result === "delivered" || result === "queued") return [200, { result, detail: null }];
    if (!["send_failed", "invalid_reply"].includes(detail)) return [200, { result: "failed", detail: "check_thread_before_retry" }];
    try { marks.remove(mark); } catch { /* it stays as sent: the user is told to look */ }
    return [200, { result: "failed", detail }];
  }

  async function sendOnce(body) {
    const { id, rev, attempt, lang } = body ?? {};
    if (!body || Object.keys(body).length !== 4 || typeof id !== "string" || !id || id.length > 128 ||
      typeof rev !== "string" || !/^[\w-]{16}$/.test(rev) ||
      typeof attempt !== "string" || !/^[\w-]{1,64}$/.test(attempt) || !["es", "en"].includes(lang))
      return [400, { error: "bad_request" }];
    // Two copies of the page can use different attempt IDs for the same interrupted turn.
    const mark = JSON.stringify([id, rev]);
    const known = tries.get(mark);
    if (known) return known;
    const answer = send({ id, rev, lang });
    tries.set(mark, answer);
    let keep = false;
    try {
      const [, { result, detail }] = await answer;
      keep = result === "delivered" || result === "queued" || detail === "check_thread_before_retry";
      return answer;
    } finally {
      if (!keep) tries.delete(mark);
    }
  }

  const server = createServer(async (req, res) => {
    const { port } = server.address();
    const answer = (code, body = "", headers = {}) => {
      res.writeHead(code, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Type": "application/json; charset=utf-8", Vary: "Origin", ...headers });
      res.end(body);
    };
    // Host: stops a website from reaching this port through its own domain name. Origin: T3 Code's frame has none, so it says "null".
    if (req.headers.host !== `127.0.0.1:${port}`) return answer(403);
    const { origin } = req.headers;
    if (origin !== undefined && origin !== "null") return answer(403);
    let token;
    try { token = key(); } catch { return answer(500); }
    const nonce = req.method === "GET" && req.url.startsWith(HELLO) ? req.url.slice(HELLO.length) : "";
    if (/^[\w-]{22}$/.test(nonce)) return answer(200, JSON.stringify({ proof: proof(token, nonce) }));
    if (req.url !== PATH && req.url !== ALL && req.url !== RESUME) return answer(404);
    const posting = req.url === RESUME;
    if (posting && origin !== "null") return answer(403); // only the page sends
    const method = posting ? "POST" : "GET";
    const cors = origin === "null" ? { "Access-Control-Allow-Origin": "null", "Access-Control-Expose-Headers": PROOF } : {};
    if (req.method === "OPTIONS") return answer(204, "", { ...cors, "Access-Control-Allow-Methods": method,
      "Access-Control-Allow-Headers": posting ? "Authorization, Content-Type" : "Authorization", "Access-Control-Max-Age": "600" });
    if (req.method !== method) return answer(405, "", cors);
    let say = (code, body = "") => answer(code, body, cors);
    try {
      const sent = posting ? await smallBody(req) : "";
      if (sent === null) return answer(413, "", { ...cors, Connection: "close" });
      const asked = gate(token, req.headers.authorization, method, req.url, sent);
      if (!asked) return say(401);
      say = (code, body = "") => answer(code, body, { ...cors, [PROOF]: signAnswer(token, asked.nonce, code, body) });
      if (asked.late) return say(425);
      if (req.url === ALL) return say(200, JSON.stringify(await everything()));
      if (!posting) {
        const { sessions, names, error } = await read();
        return say(200, JSON.stringify(buildMap({ sessions, names, now: env.now(), error, canResume: canResume() && !error })));
      }
      if (!canResume()) return say(403);
      if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i.test(req.headers["content-type"] ?? ""))
        return say(415);
      let body;
      try { body = JSON.parse(sent.toString("utf8")); } catch { return say(400); }
      const [status, result] = await sendOnce(body);
      return say(status, JSON.stringify(result));
    } catch { say(500); }
  });
  return {
    server,
    listen: (port) => new Promise((ok, fail) => {
      server.once("error", fail);
      server.listen(port, "127.0.0.1", () => { server.off("error", fail); ok(server.address().port); });
    }),
  };
}

/** True if what listens there is this service with this key. The key is not sent: another program could have the port. */
export async function isRunning({ port, token }) {
  try {
    const nonce = randomBytes(16).toString("base64url");
    const res = await fetch(`http://127.0.0.1:${port}${HELLO}${nonce}`, { redirect: "error", signal: AbortSignal.timeout(1_500) });
    return res.ok && (await res.json()).proof === proof(token, nonce);
  } catch { return false; }
}
