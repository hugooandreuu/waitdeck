// What may already have reached a thread. Rounds and maps are separate processes that share nothing else,
// so each note is a file of its own: creating it with "wx" takes the turn, and only one of them can.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { revisionOf } from "./state.js";

/** A note still under way after this long was left by a process that died: T3's send is cut off at 60 s, and this is ten times that. */
export const STALE_MS = 10 * 60_000;
// A check is short lived even if the source keeps showing the very same question.
export const recentCheck = (now, at) => now >= at && now - at < 5 * 60_000;
/** A mark, and `.1`, `.2`… for each time a person who had looked sent it again. The last one is the one that counts. */
export const NOTE_NAME = /^[\w-]{43}(\.\d+)?$/;
const NOTE = /^(sending|done|delivered|queued) (\d+)$/;
const confirmed = state => state === "delivered" || state === "queued";
/** Whether a file says what is written here. An empty one is a write that was cut. */
export const isNote = (text) => text === "" || NOTE.test(text);
/** Whether this is the single file that the map kept before. It is still read, so that what it holds is not sent again. */
export const areMarks = (data) => data?.app === "waitdeck-map" && Array.isArray(data.sent) && data.sent.every((m) => typeof m === "string" && /^[\w-]{43}$/.test(m));

const hash = (id, turn) => createHash("sha256").update(JSON.stringify([id, turn])).digest("base64url");

// UUIDs have no case. Always claim the lowercase pair. Older versions hashed
// the literal pair, so also recognize the original spelling and upper-case UUIDs.
function cliMarks({ id, harness, nativeId, moment: { turnId } }) {
  const lower = id.toLowerCase(), upper = harness + ":" + nativeId.toUpperCase();
  const a = turnId.toLowerCase(), b = turnId.toUpperCase();
  return [...new Set([hash(lower, a), hash(id, turnId), hash(lower, b), hash(upper, a), hash(upper, b)])];
}

// For display only. The atomic claim below is still required on every launch.
export function cliTurnHeld(env, session) {
  const folder = join(env.home, ".waitdeck", "map-sent");
  return session.moment?.turnId && existsSync(folder) && cliMarks(session).some(key => existsSync(join(folder, key)));
}

// A T3 queue can advance within a run. Only interrupted turns use the historical map key.
function sharedMark(session) {
  const { nativeId, place } = session;
  const ordinary = session.harness === "t3" && session.state !== "error";
  // The reader's moment identifies messages, live prompts and the queue. A
  // cosmetic edit can change the UI revision without opening a new turn.
  const turn = ordinary && session.moment != null
    ? ["reply", place?.lastRun, session.moment]
    : place?.lastRun ?? revisionOf({...session,place:undefined}); // preserve old claims without a run
  return hash(nativeId, turn);
}

function readNote(file) {
  try {
    const stat = lstatSync(file);
    if (stat.isFile() && stat.size <= 64) return NOTE.exec(readFileSync(file, "utf8")) ?? [];
  } catch { /* not proof of delivery or permission to retry */ }
  return [];
}

// A direct worker never consumes a reply. But it must not race a request to
// the parent that may already have asked it to delegate this same turn.
export function replyClaimed(env, session) {
  const key = sharedMark(session);
  return existsSync(join(env.home, ".waitdeck", "map-sent", key)) ||
    oldMarks(env).includes(key);
}

// One directory scan for all threads. The name binds the result to the turn,
// never to a particular tab's text. A stale snapshot still needs an atomic claim.
export function t3Receipts(env, sessions) {
  const receipts = new Map(), latest = new Map();
  if (!sessions.some(s => s.harness === "t3" && s.place)) return receipts;
  const folder = join(env.home, ".waitdeck", "map-sent");
  if (!existsSync(folder)) return receipts;
  let names;
  try { names = readdirSync(folder); } catch { return receipts; }
  for (const name of names) {
    if (!NOTE_NAME.test(name)) continue;
    const [key, index = "0"] = name.split(".");
    latest.set(key, Math.max(Number(index), latest.get(key) ?? 0));
  }
  for (const session of sessions) {
    if (session.harness !== "t3" || !session.place) continue;
    const key = sharedMark(session), n = latest.get(key);
    if (n === undefined) continue;
    const [, state] = readNote(join(folder, n ? key + "." + n : key));
    if (confirmed(state)) receipts.set(session.id, state);
  }
  return receipts;
}

function oldMarks(env) {
  let text;
  try { text = readFileSync(join(env.home, ".waitdeck", "map-sent.json"), "utf8"); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const data = JSON.parse(text);
  if (!areMarks(data)) throw new Error("damaged");
  return data.sent;
}

/**
 * Takes the one sending of this turn. Call it just before sending: it gives null if that may have
 * gone out already, throws if it cannot be noted, and otherwise gives what to call with the answer.
 * The server keeps the exact note it showed in `seen`. Only that observation can be used as `looked`.
 * Time alone cannot distinguish two attempts or a transition from sending to done on the same tick.
 */
export function claimSending(env, session, looked, seen = {}) {
  const { nativeId: id, moment, place } = session;
  // A renamed CLI chat still has the same turn UUID.
  const [mark, ...legacy] = session.harness !== "t3" && moment?.turnId ? cliMarks(session) : [sharedMark(session)];
  // The old file had another stand-in for a turn without a run: the map's revision, which counts the next account too.
  const older = place?.lastRun ? mark : hash(id, revisionOf({ ...session, place:undefined, moment: [moment, place?.nextAccount ?? null] }));
  if (oldMarks(env).some((m) => m === mark || m === older)) return null;
  const folder = join(env.home, ".waitdeck", "map-sent");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const named = (n) => join(folder, n ? `${mark}.${n}` : mark);
  const names = readdirSync(folder);
  if (legacy.some(key => names.includes(key))) return null;
  const last = names.reduce((n, name) => (NOTE_NAME.test(name) && name.startsWith(mark) ? Math.max(n, Number(name.slice(mark.length + 1))) : n), -1);
  if (last >= 0) {
    const [line, state, at] = readNote(named(last));
    if (!state || confirmed(state)) return null;
    seen.note = [mark, last, line].join("/");
    if (looked?.note !== seen.note || !recentCheck(env.now(), looked.at)) return null;
    // A check dated before the receipt cannot clear it, even if the clock has since recovered.
    if (Number(at) + (state === "sending" ? STALE_MS : 0) > looked.at) return null;
  } else if (looked) {
    // Another server may have removed its claim after a definite failure.
    // Its old in-flight observation cannot authorize a retry into the empty slot.
    seen.note = mark + "/absent";
    if (looked.note !== seen.note || !recentCheck(env.now(), looked.at)) return null;
  }
  // The next name, not the old one over again: of two who saw the same note, one creates it and the other finds it there.
  const file = named(last + 1);
  const note = (state, flag = "w") => {
    const line = `${state} ${env.now()}`;
    writeFileSync(file, line, { flag, mode: 0o600 });
    seen.note = [mark, last + 1, line].join("/");
  };
  try { note("sending", "wx"); } catch (error) { if (error.code === "EEXIST") return null; throw error; }
  return ({ result, detail }) => {
    // Only what surely did not go out takes its note with it.
    const sure = result !== "delivered" && result !== "queued" && (result === "unsupported" || detail === "send_failed" || detail === "invalid_reply");
    try {
      if (sure) unlinkSync(file);
      else note(session.harness === "t3" && confirmed(result) ? result : "done");
    } catch { /* it stays as under way, which lets nothing out */ }
  };
}
