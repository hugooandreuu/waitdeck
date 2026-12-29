// Turns the open threads into the small object the map draws: project, group, thread, and one line for each.
// Only that line and the title leave the conversations: the line is a short piece of the last message, copied as it is.
import { createHash } from "node:crypto";
import { UUID } from "../adapters/util.js";
import { readAsks } from "../core/asks.js";
import { withoutCode } from "../core/urgency.js";
import { observed } from "../core/observed.js";
import { readAdvice } from "../core/advice.js";
import { revisionOf } from "../state.js";

export const SCHEMA = 1;
const HOUR = 3_600_000;
const WEEK = 168 * HOUR; // no quota window is longer
const LINE = 140;
const OLD = 8 * HOUR; // a finished thread seen this long ago is only waiting to be closed
const REVIEW = /\b(?:review(?:er|ing)?|audit(?:or|ing)?|revisa(?:r)?|revisi[oó]n|revisor|auditor[ií]a|audita(?:r)?)(?![\p{L}])/iu;
const ms = (at) => (at ? Date.parse(at) : NaN);

/** Claude Code and Codex: nobody is told what was seen, and the only way back to a session is their terminal. */
const APPS = {
  claude: { name: "Claude Code", resume: (id) => `claude --resume ${id}` },
  codex: { name: "Codex", resume: (id) => `codex resume ${id}` },
};

/** A path as its last name. The whole run is taken at once: looking for its last slash from every one of them took seconds. */
function lastName(path, rest) {
  const slash = (i) => rest[i] === "/" || rest[i] === "\\";
  let end = rest.length;
  while (end && slash(end - 1)) end--;
  let at = end - 1;
  while (at >= 0 && !slash(at)) at--;
  return at < 0 ? path : rest.slice(at + 1); // a single name stays as written, and slashes after the last one stay after it
}

/** Prose of a Markdown text on one line, without what cannot be read in one: code, tables, headings, addresses, folders. */
function prose(markdown) {
  return withoutCode(markdown)
    .replace(/^```$/gm, "")
    .split("\n").filter((line) => !/^\s*(?:\||#{1,6}\s|[-*_]{3,}\s*$|<)/.test(line)).join("\n")
    // Bounded: a thousand brackets that never close were read to the end of the line from each one.
    .replace(/!\[[^\]\n]{0,500}\]\([^)\n]{0,2000}\)/g, "")
    .replace(/\[([^\]\n]{1,500})\]\((?:<[^>\n]{0,2000}>|[^)\n]{0,2000})\)/g, "$1")
    .replace(/\bhttps?:\/\/\S+/g, "…")
    .replace(/(?:\b[A-Za-z]:[\\/]|(?<![\p{L}\d.])[~.]{0,2}\/)([^\s`"'»),;]*)/gu, lastName)
    .replace(/[*_]{2}|`/g, "");
}

function short(text) {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= LINE) return flat;
  const room = flat.slice(0, LINE - 1), space = room.lastIndexOf(" ");
  return room.slice(0, space > LINE / 2 ? space : undefined).replace(/[\s,;:.(«"-]+$/, "") + "…";
}

/** How an answer opens: agents say there how it went. A greeting or an "Ok." is too little, so the next sentence comes along. */
export function lineOf(text) {
  for (const block of prose(text ?? "").split(/\n\s*\n/)) {
    const flat = block.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").replace(/\s+/g, " ").trim();
    if (!/[\p{L}\d]/u.test(flat)) continue;
    let line = "";
    for (const sentence of flat.split(/(?<=[.!?…])\s+(?=[\p{Lu}¿¡\d«"])/u)) {
      line = line ? `${line} ${sentence}` : sentence;
      if (line.length >= 30) break;
    }
    return short(line.replace(/:$/, ""));
  }
  return "";
}

/** Where a thread stands, from most to least pressing. `state` is a word the page translates. */
function standing(s, helpers, now) {
  const stuck = [s, ...helpers].find((x) => x.state === "waiting_permission" || x.state === "waiting_input");
  if (stuck) return { state: stuck.state === "waiting_input" ? "input" : "permission", yours: true, since: stuck.since, line: "" };
  if (s.stopped || s.pendingSteer) return { state: s.stopped ? "stopped" : "pendingSteer", yours: false, since: s.since, line: "" };
  const [ask] = s.state === "done" ? readAsks(s, now) : [];
  const busy = [s, ...helpers].find((x) => x.state === "working"); // its helpers wake it up when they finish
  if (busy && !ask) return { state: "working", yours: false, since: busy.since, line: lineOf(s.turns.at(-1)?.asked) };
  if (s.queued) return { state: s.queueHeld ? "queueHeld" : "queued", yours: false, since: s.since, line: "" };
  if (s.state === "error") return { state: s.stateReason === "quota" ? "quota" : "cut", yours: true, since: s.since, line: lineOf(s.turns.at(-1)?.asked) };
  if (ask) return { state: "asks", yours: true, since: s.since, line: short(prose(ask.text)) };
  if (s.state !== "done") return { state: s.turns.length ? "unknown" : "new", yours: false, since: s.since, line: lineOf(s.lastText) };
  const seen = Object.hasOwn(APPS, s.harness) || ms(s.place?.visitedAt) >= ms(s.place?.endedAt ?? s.since);
  return { state: seen ? "done" : "unseen", yours: false, since: s.since, line: lineOf(s.lastText) };
}

/** Accounts that ran out of quota and have had no good turn since. It goes off with that turn, or when the window resets: `until` is null if nobody said when. */
function quotas(sessions, names, now) {
  const all = new Map();
  for (const s of sessions) for (const [id, seen] of Object.entries(s.place?.accounts ?? {})) {
    const a = all.get(id) ?? {};
    if (seen.goodAt && !(ms(a.goodAt) >= ms(seen.goodAt))) a.goodAt = seen.goodAt;
    if (seen.cutAt && !(ms(a.cutAt) >= ms(seen.cutAt))) Object.assign(a, { cutAt: seen.cutAt, resetAt: seen.resetAt });
    if (seen.resetAt && !(ms(a.told) >= ms(seen.resetAt))) a.told = seen.resetAt;
    all.set(id, a);
  }
  // A cut that gives no hour still falls in the window that another one told.
  for (const a of all.values()) if (!a.resetAt && ms(a.told) > ms(a.cutAt)) a.resetAt = a.told;
  return [...all].filter(([, a]) => a.cutAt && !(ms(a.goodAt) > ms(a.cutAt)))
    .map(([id, a]) => ({ id, account: Object.hasOwn(names, id) ? names[id] : id.replace(/^[a-z]/, (c) => c.toUpperCase()), until: a.resetAt ?? null, end: a.resetAt ? ms(a.resetAt) : ms(a.cutAt) + WEEK }))
    .filter((q) => q.end > now).sort((a, b) => !a.until - !b.until || a.end - b.end);
}

/** A review that was cut and that no later one of the same parent replaced. */
const reviewCut = (helpers) => helpers.some((r) => r.state === "error" && REVIEW.test(r.title)
  && !helpers.some((o) => o !== r && ms(o.createdAt) > ms(r.createdAt) && REVIEW.test(o.title)));

const RANK = ["permission", "input", "asks", "quota", "cut", "unseen", "queueHeld", "queued", "pendingSteer", "working", "stopped", "unknown", "new", "done"];

/** T3's own address for a thread. The app answers it itself; outside the app, in a browser, it opens T3's website. It refuses its own `t3-thread:` from a frame. */
function link(environmentId, threadId) {
  const part = (id) => encodeURIComponent(id).replace(/[.!~*'()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return environmentId ? `https://app.t3.codes/threads/${part(environmentId)}/${part(threadId)}` : null;
}

/** One spelling for a folder, to compare it. It never leaves this file. */
function folderKey(cwd) {
  if (!cwd) return "";
  const path = cwd.replaceAll("\\", "/").replace(/(?<=.)\/+$/, "");
  return /^(?:[a-z]:|\/\/)/i.test(path) ? path.toLowerCase() : path;
}

/**
 * Where a session of Claude Code or Codex goes: with the T3 Code project that works in that very folder, if there is only one.
 * Otherwise on its own, under the name of the folder: two folders with the same name are not taken for one.
 */
function projectFinder(sessions) {
  const known = new Map();
  for (const s of sessions) {
    const key = folderKey(s.cwd), id = s.place?.projectId;
    if (!key || !id) continue;
    if (!known.has(key)) known.set(key, new Map());
    known.get(key).set(id, s.place.projectName ?? s.project);
  }
  return (s) => {
    const key = folderKey(s.cwd), there = known.get(key);
    if (there?.size === 1) return [...there][0];
    return [`dir:${createHash("sha256").update(key).digest("base64url").slice(0, 16)}`, key ? s.project : ""];
  };
}

export function buildMap({ sessions, now, names = {}, error = null, canResume = false }) {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const rootOf = (s) => {
    const seen = new Set();
    while (s.parentId && byId.has(s.parentId) && !seen.has(s.id)) { seen.add(s.id); s = byId.get(s.parentId); }
    return s;
  };
  const helpers = new Map();
  for (const s of sessions) {
    const root = rootOf(s);
    if (root !== s) helpers.set(root.id, [...(helpers.get(root.id) ?? []), s]);
  }
  const projects = new Map();
  const advice = readAdvice(sessions, now);
  const limits = quotas(sessions, names, now);
  const quotaByAccount = new Map(limits.map(({ id, account, until }) => [id, { account, until }]));
  const totals = { yours: 0, working: 0, open: 0 };
  const elsewhere = projectFinder(sessions), shown = new Map();
  for (const s of sessions) {
    if (s.closed || rootOf(s) !== s || ms(s.place?.snoozedUntil) > now) continue;
    if (s.place?.pinned && /^(?:mapa|map)$/i.test(s.title.trim())) continue; // the thread that holds the map
    const mine = helpers.get(s.id) ?? [];
    const at = standing(s, mine.filter((c) => !c.closed), now);
    const app = Object.hasOwn(APPS, s.harness) ? APPS[s.harness] : null;
    const coach = observed(s, advice, now, mine);
    if (quotaByAccount.has(s.place?.nextAccount)) coach.near = true;
    const thread = {
      // Held threads can explain another thread's conflict, never accept a draft.
      ...(s.queued || s.stopped || s.pendingSteer ? (coach.collisions.length ? { overlaps: coach.collisions } : {}) : { coach }), rev: revisionOf(s),
      ...(s.queued && at.state === "working" ? { queued: true, queueHeld: s.queueHeld } : {}),
      id: app ? s.id : s.nativeId, title: short(s.title), ...at, href: app ? null : link(s.place?.environmentId, s.nativeId),
      agents: mine.filter((c) => !c.closed && c.state === "working").length, reviewCut: reviewCut(mine),
      // Sessions left without an end fold too: nothing but time ever closes them.
      old: (at.state === "done" || (Boolean(app) && (at.state === "unknown" || at.state === "new"))) && now - ms(at.since) > OLD,
    };
    shown.set(thread, app?.name ?? "T3 Code");
    if (app && UUID.test(s.nativeId)) thread.command = app.resume(s.nativeId);
    if (!app && canResume && !s.queued && !s.stopped && !s.pendingSteer && (at.state === "cut" || at.state === "quota")) {
      if (s.place?.autoResume) thread.resume = { auto: true };
      else if (s.reply === "now") {
        const account = s.place?.nextAccount ?? null;
        const rev = revisionOf({ ...s, moment: [s.moment, account] });
        thread.resume = { rev, quota: quotaByAccount.get(account) ?? null };
      }
    }
    totals.open++;
    if (thread.yours) totals.yours++;
    if (thread.state === "working" || thread.agents) totals.working++;
    const [pid, name] = app ? elsewhere(s) : [s.place?.projectId ?? s.project, s.place?.projectName ?? s.project];
    const gid = s.place?.groupId ?? "";
    if (!projects.has(pid)) projects.set(pid, { id: pid, name, groups: new Map() });
    const { groups } = projects.get(pid);
    if (!groups.has(gid)) groups.set(gid, { id: gid, name: s.place?.groupName ?? null, threads: [] });
    groups.get(gid).threads.push(thread);
  }
  // Which program a thread is from is only worth saying when there is more than one on screen.
  if (new Set(shown.values()).size > 1) for (const [thread, app] of shown) thread.app = app;
  const rank = (t) => RANK.indexOf(t.state) + (t.old ? 1 : 0);
  const best = (g) => Math.min(...g.threads.map(rank));
  const list = [...projects.values()].map((p) => {
    const groups = [...p.groups.values()];
    for (const g of groups) g.threads.sort((a, b) => rank(a) - rank(b) || ms(b.since) - ms(a.since));
    // Threads without a group go last: they are the odds and ends of the project.
    groups.sort((a, b) => !a.name - !b.name || best(a) - best(b) || (a.name ?? "").localeCompare(b.name ?? ""));
    return { ...p, groups };
  }).sort((a, b) => Math.min(...a.groups.map(best)) - Math.min(...b.groups.map(best)) || a.name.localeCompare(b.name));
  return { schema: SCHEMA, generatedAt: new Date(now).toISOString(), error, canResume, totals, quota: limits.map(({ account, until }) => ({ account, until })), projects: list };
}
