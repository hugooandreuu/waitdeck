// The map's own local service. The page inside T3 Code asks it, so the map stays alive when the agent that opened it is gone.
// It only reads, only listens on this computer and only answers with the key. It has nothing that writes, sends or closes.
import { createServer } from "node:http";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import t3 from "../adapters/t3.js";
import { within } from "../state.js";
import { buildMap, SCHEMA } from "./data.js";

export const PORT = 39393;
const PATH = "/map/v1/state";
const HELLO = "/map/v1/hello/";
const FRESH_MS = 1_000;
const digest = (text) => createHash("sha256").update(text).digest();
/** What only this service can answer to a number it has never seen: it proves it has the key without the key travelling. */
const proof = (token, nonce) => createHmac("sha256", token).update(`waitdeck-map ${SCHEMA} ${nonce}`).digest("base64url");
const folder = (env) => join(env.home, ".waitdeck");

/** Port and key, the same after every restart: the page kept in the thread carries them. */
export function readConfig(env) {
  const file = join(folder(env), "map.json");
  const parse = () => {
    const { port, token } = JSON.parse(readFileSync(file, "utf8"));
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[\w-]{43}$/.test(token)) throw new Error(`${file} is damaged: delete it and open the map again.`);
    return { port, token };
  };
  try { return parse(); } catch (error) { if (error.code !== "ENOENT") throw error; }
  mkdirSync(folder(env), { recursive: true, mode: 0o700 });
  // "wx": if two start at once, the second one takes the key of the first.
  try { writeFileSync(file, JSON.stringify({ port: PORT, token: randomBytes(32).toString("base64url") }), { mode: 0o600, flag: "wx" }); } catch (error) { if (error.code !== "EEXIST") throw error; }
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

/** `key` is asked for on every request, so that a new key counts at once. */
export function createMapService({ env, key, adapter = t3 }) {
  let cache = null, pending = null;
  const read = () => {
    if (cache && Math.abs(env.now() - cache.at) < FRESH_MS) return cache.body;
    pending ??= (async () => {
      let sessions = [], error = null;
      try {
        if ((await adapter.detect(env)).found) sessions = await within(adapter.list(env), 15_000);
        else error = "not_found";
      } catch (e) { error = ["format_changed", "timeout"].includes(e?.code) ? e.code : "unreadable"; } // a code only: the message could carry a path
      const now = env.now();
      cache = { at: now, body: JSON.stringify(buildMap({ sessions, names: accountNames(env), now, error })) };
      return cache.body;
    })().finally(() => { pending = null; });
    return pending;
  };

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
    if (req.url !== PATH) return answer(404);
    const cors = origin === "null" ? { "Access-Control-Allow-Origin": "null" } : {};
    if (req.method === "OPTIONS") return answer(204, "", { ...cors, "Access-Control-Allow-Methods": "GET", "Access-Control-Allow-Headers": "Authorization", "Access-Control-Max-Age": "600" });
    if (req.method !== "GET") return answer(405, "", cors);
    const given = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
    if (!timingSafeEqual(digest(given), digest(token))) return answer(401, "", cors);
    try { answer(200, await read(), cors); } catch { answer(500, "", cors); }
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
