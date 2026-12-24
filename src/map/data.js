// Turns the threads T3 Code has open into the small object the map draws: project, group, thread, and one line for each.
// Only that line leaves the conversations. No messages, commands, folders or files.
import { readAsks } from "../core/asks.js";
import { revisionOf } from "../state.js";

export const SCHEMA = 1;
const HOUR = 3_600_000;
const WEEK = 168 * HOUR; // no quota window is longer
const LINE = 140;
const OLD = 8 * HOUR; // a finished thread seen this long ago is only waiting to be closed
const REVIEW = /\b(?:review(?:er|ing)?|audit(?:or|ing)?|revisa(?:r)?|revisi[oó]n|revisor|auditor[ií]a|audita(?:r)?)(?![\p{L}])/iu;
const ms = (at) => (at ? Date.parse(at) : NaN);

/** Prose of a Markdown text on one line, without what cannot be read in one: code, tables, headings, addresses, folders. */
function prose(markdown) {
  return markdown
    .replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\1[^\n]*(?=\n|$)|$)/gm, "\n")
    .split("\n").filter((line) => !/^\s*(?:\||#{1,6}\s|[-*_]{3,}\s*$|<)/.test(line)).join("\n")
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, "")
    .replace(/\[([^\]\n]+)\]\((?:<[^>\n]*>|[^)\n]*)\)/g, "$1")
    .replace(/\bhttps?:\/\/\S+/g, "…")
    .replace(/(?:\b[A-Za-z]:[\\/]|(?<![\p{L}\d.])[~.]{0,2}\/)[^\s`"'»),;]*[\\/]([^\s`"'»),;\\/]+)/gu, "$1")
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
  const [ask] = s.state === "done" ? readAsks(s, now) : [];
  const busy = [s, ...helpers].find((x) => x.state === "working"); // its helpers wake it up when they finish
  if (busy && !ask) return { state: "working", yours: false, since: busy.since, line: lineOf(s.turns.at(-1)?.asked) };
  if (s.state === "error") return { state: s.stateReason === "quota" ? "quota" : "cut", yours: true, since: s.since, line: lineOf(s.turns.at(-1)?.asked) };
  if (ask) return { state: "asks", yours: true, since: s.since, line: short(prose(ask.text)) };
  if (s.state !== "done") return { state: s.turns.length ? "unknown" : "new", yours: false, since: s.since, line: lineOf(s.lastText) };
  const seen = ms(s.place?.visitedAt) >= ms(s.place?.endedAt ?? s.since);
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

const RANK = ["permission", "input", "asks", "quota", "cut", "unseen", "working", "unknown", "new", "done"];

/** T3's own address for a thread. It answers this one without leaving the app; it refuses its own `t3-thread:` from a frame. */
function link(environmentId, threadId) {
  const part = (id) => encodeURIComponent(id).replace(/[.!~*'()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return environmentId ? `https://app.t3.codes/threads/${part(environmentId)}/${part(threadId)}` : null;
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
  const limits = quotas(sessions, names, now);
  const quotaByAccount = new Map(limits.map(({ id, account, until }) => [id, { account, until }]));
  const totals = { yours: 0, working: 0, open: 0 };
  for (const s of sessions) {
    if (s.closed || rootOf(s) !== s || ms(s.place?.snoozedUntil) > now) continue;
    if (s.place?.pinned && /^(?:mapa|map)$/i.test(s.title.trim())) continue; // the thread that holds the map
    const mine = helpers.get(s.id) ?? [];
    const at = standing(s, mine.filter((c) => !c.closed), now);
    const thread = {
      id: s.nativeId, title: short(s.title), ...at, href: link(s.place?.environmentId, s.nativeId),
      agents: mine.filter((c) => !c.closed && c.state === "working").length, reviewCut: reviewCut(mine),
      old: at.state === "done" && now - ms(at.since) > OLD,
    };
    if (canResume && (at.state === "cut" || at.state === "quota")) {
      if (s.place?.autoResume) thread.resume = { auto: true };
      else if (!s.queued && s.reply === "now") {
        const account = s.place?.nextAccount ?? null;
        const rev = revisionOf({ ...s, moment: [s.moment, account] });
        thread.resume = { rev, quota: quotaByAccount.get(account) ?? null };
      }
    }
    totals.open++;
    if (thread.yours) totals.yours++;
    if (thread.state === "working" || thread.agents) totals.working++;
    const pid = s.place?.projectId ?? s.project, gid = s.place?.groupId ?? "";
    if (!projects.has(pid)) projects.set(pid, { id: pid, name: s.place?.projectName ?? s.project, groups: new Map() });
    const { groups } = projects.get(pid);
    if (!groups.has(gid)) groups.set(gid, { id: gid, name: s.place?.groupName ?? null, threads: [] });
    groups.get(gid).threads.push(thread);
  }
  const rank = (t) => RANK.indexOf(t.state) + (t.old ? 1 : 0);
  const best = (g) => Math.min(...g.threads.map(rank));
  const list = [...projects.values()].map((p) => {
    const groups = [...p.groups.values()];
    for (const g of groups) g.threads.sort((a, b) => rank(a) - rank(b) || ms(b.since) - ms(a.since));
    // Threads without a group go last: they are the odds and ends of the project.
    groups.sort((a, b) => !a.name - !b.name || best(a) - best(b) || a.name.localeCompare(b.name));
    return { ...p, groups };
  }).sort((a, b) => Math.min(...a.groups.map(best)) - Math.min(...b.groups.map(best)) || a.name.localeCompare(b.name));
  return { schema: SCHEMA, generatedAt: new Date(now).toISOString(), error, canResume, totals, quota: limits.map(({ account, until }) => ({ account, until })), projects: list };
}
