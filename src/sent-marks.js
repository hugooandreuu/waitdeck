// What may already have reached an interrupted T3 thread. The round and the map are separate processes that share nothing else,
// so each note is a file of its own: creating it with "wx" takes the turn, and only one of them can.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { revisionOf } from "./state.js";

/** A note still under way after this long was left by a process that died: T3's send is cut off at 60 s, and this is ten times that. */
export const STALE_MS = 10 * 60_000;
/** A mark, and `.1`, `.2`… for each time a person who had looked sent it again. The last one is the one that counts. */
export const NOTE_NAME = /^[\w-]{43}(\.\d+)?$/;
const NOTE = /^(sending|done) (\d+)$/;
/** Whether a file says what is written here. An empty one is a write that was cut. */
export const isNote = (text) => text === "" || NOTE.test(text);
/** Whether this is the single file that the map kept before. It is still read, so that what it holds is not sent again. */
export const areMarks = (data) => data?.app === "waitdeck-map" && Array.isArray(data.sent) && data.sent.every((m) => typeof m === "string" && /^[\w-]{43}$/.test(m));

const hash = (id, turn) => createHash("sha256").update(JSON.stringify([id, turn])).digest("base64url");

function oldMarks(env) {
  let text;
  try { text = readFileSync(join(env.home, ".waitdeck", "map-sent.json"), "utf8"); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const data = JSON.parse(text);
  if (!areMarks(data)) throw new Error("damaged");
  return data.sent;
}

/**
 * Takes the one sending of the turn that was cut in this session. Call it just before sending: it gives null if that may have
 * gone out already, throws if it cannot be noted, and otherwise gives what to call with the answer. `looked` is when the
 * person was told of the doubt and then said it had not arrived: it only counts over a sending that had ended by then.
 */
export function claimSending(env, session, looked) {
  const { nativeId: id, moment, place } = session;
  // A new timestamp or a title edit does not make a new CLI turn.
  const mark = session.harness !== "t3" && moment?.turnId ? hash(session.id, moment.turnId) : hash(id, place?.lastRun ?? revisionOf(session));
  // The old file had another stand-in for a turn without a run: the map's revision, which counts the next account too.
  const older = place?.lastRun ? mark : hash(id, revisionOf({ ...session, moment: [moment, place?.nextAccount ?? null] }));
  if (oldMarks(env).some((m) => m === mark || m === older)) return null;
  const folder = join(env.home, ".waitdeck", "map-sent");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const named = (n) => join(folder, n ? `${mark}.${n}` : mark);
  const last = readdirSync(folder).reduce((n, name) => (NOTE_NAME.test(name) && name.startsWith(mark) ? Math.max(n, Number(name.slice(mark.length + 1))) : n), -1);
  if (last >= 0) {
    if (looked === undefined) return null;
    let text = "";
    try { text = readFileSync(named(last), "utf8"); } catch { /* unreadable: as if under way */ }
    const [, state, at] = NOTE.exec(text) ?? [];
    if (!(state && Number(at) + (state === "done" ? 0 : STALE_MS) <= looked)) return null;
  }
  // The next name, not the old one over again: of two who saw the same note, one creates it and the other finds it there.
  const file = named(last + 1);
  const note = (state, flag = "w") => writeFileSync(file, `${state} ${env.now()}`, { flag, mode: 0o600 });
  try { note("sending", "wx"); } catch (error) { if (error.code === "EEXIST") return null; throw error; }
  return ({ result, detail }) => {
    // Only what surely did not go out takes its note with it.
    const sure = result !== "delivered" && result !== "queued" && (result === "unsupported" || detail === "send_failed" || detail === "invalid_reply");
    try { if (sure) unlinkSync(file); else note("done"); } catch { /* it stays as under way, which lets nothing out */ }
  };
}
