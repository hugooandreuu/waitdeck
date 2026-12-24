// How the page and the service prove to each other that they have the key, without the key ever travelling: another program
// could have taken the port. ui/map.html does the same sums in the browser; a test keeps the two equal.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const NAME = "Waitdeck";
export const PROOF = "X-Waitdeck-Proof";
export const LATE_MS = 30_000; // how long a signed request is good for; page and service share the clock of this computer
const hash = (body) => createHash("sha256").update(body).digest("base64url");
const mac = (token, text) => createHmac("sha256", token).update(text).digest("base64url");
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const ofRequest = (token, method, path, stamp, nonce, body) => mac(token, `waitdeck-map request\n${method}\n${path}\n${stamp}\n${nonce}\n${hash(body)}`);

/** What goes with an answer. It covers the number of the request, so an old answer does not pass for a new one. */
export const signAnswer = (token, nonce, status, body) => mac(token, `waitdeck-map answer\n${nonce}\n${status}\n${hash(body)}`);

/** The Authorization of one request: good once, for that address and that body only. */
export function signRequest({ token, method = "GET", path, body = "", now = Date.now(), nonce = randomBytes(16).toString("base64url") }) {
  return `${NAME} ${now}.${nonce}.${ofRequest(token, method, path, now, nonce, body)}`;
}

/** Remembers what it has accepted. Gives the number of the request, and `late` if it is signed but old, repeated or from before this start. */
export function createGate(now) {
  const seen = new Map(), start = performance.now();
  return (token, header, method, path, body) => {
    const [, stamp, nonce, given] = /^Waitdeck (\d{1,15})\.([\w-]{22})\.([\w-]{43})$/.exec(header ?? "") ?? [];
    if (!given || !same(given, ofRequest(token, method, path, stamp, nonce, body))) return null;
    const at = now(), began = Math.floor(at - (performance.now() - start)); // by what has passed, so that setting the clock back does no harm
    for (const [old, when] of seen) if (Math.abs(at - when) > LATE_MS) seen.delete(old);
    if (Math.abs(at - stamp) > LATE_MS || stamp < began || seen.has(nonce)) return { nonce, late: true };
    seen.set(nonce, Number(stamp));
    return { nonce, late: false };
  };
}

/** One signed question to the service, from Node. `proved` says whether the answer comes from who has the key. */
export async function ask({ port, token }, path, { method = "GET", body, headers = {}, now, signal } = {}) {
  const authorization = signRequest({ token, method, path, body, now });
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, body, headers: { Authorization: authorization, ...headers }, redirect: "error", signal });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, proved: res.headers.get(PROOF) === signAnswer(token, authorization.split(".")[1], res.status, text) };
}
