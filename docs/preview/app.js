// Waitdeck interface. Classic script, no dependencies. The pure functions are at the top and are exposed for the tests;
// the page only starts when there is a document. Nothing here ever turns session data into HTML: it builds nodes.
(() => {
  "use strict";
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

  /* ---------- Reading the data ---------- */

  const ms = (iso) => (iso ? Date.parse(iso) : NaN);
  const str = (x) => (typeof x === "string" ? x : "");
  const arr = (x) => (Array.isArray(x) ? x : []);

  // Two turns can start in the same second, so the time alone does not name a turn.
  function withKeys(turns) {
    const seen = {};
    return turns.map((t) => { const n = (seen[t.startedAt] = (seen[t.startedAt] ?? 0) + 1); return { ...t, key: n > 1 ? `${t.startedAt}#${n}` : `${t.startedAt}` }; });
  }

  // The server is trusted to follow the contract, but one odd session must not blank the whole page.
  function normalise(s) {
    return {
      ...s, id: String(s.id), title: str(s.title).trim() || str(s.turns?.[0]?.asked).slice(0, 80) || String(s.id),
      project: str(s.project), lastText: str(s.lastText), turns: withKeys(arr(s.turns)), tasks: arr(s.tasks), children: arr(s.children),
      counts: { commands: 0, files: 0, searches: 0, subagents: 0, ...s.counts },
      urgency: { level: null, code: "unknown", due: null, quote: "", ...s.urgency },
    };
  }

  const BLOCKED = new Set(["waiting_permission", "waiting_input"]);
  const mark = (s) => `${s.state}|${s.since ?? ""}`;

  // What the page shows for a session: the server's reading, plus two things only the page knows:
  // a helper that is stuck (its parent has to surface it) and what the person has corrected by hand.
  function reading(s, hand) {
    const stuck = !BLOCKED.has(s.state) && (s.children.find((c) => c.id === s.urgency.childId) ?? s.children.find((c) => BLOCKED.has(c.state)));
    if (stuck || (!BLOCKED.has(s.state) && s.urgency.code !== "permission" && s.urgency.code !== "input")) {
      if (stuck) return { level: 3, code: stuck.state === "waiting_permission" ? "helper_permission" : "helper_input", due: null, quote: stuck.title, blocked: true, since: stuck.since };
      const mine = hand?.[s.id];
      if (mine && mine[0] === mark(s) && s.state !== "working")
        return mine[1] === "done" ? { level: 0, code: "none", due: null, quote: "", byHand: true } : { level: 2, code: "by_hand", due: null, quote: s.urgency.quote, byHand: true };
      return s.urgency;
    }
    return { ...s.urgency, level: s.urgency.level ?? 3, blocked: true };
  }

  // waiting | working | done | closed | unknown
  function bucket(s, r) {
    if (r.blocked) return "waiting";
    if (s.state === "working") return "working";
    if (s.closed) return "closed";
    if (r.level >= 1) return "waiting";
    if (r.level === 0) return "done";
    return "unknown";
  }

  const soon = (r) => (r.level === 3 && r.due) || "9"; // a date only jumps the queue when it is what makes it urgent
  // Most urgent first; at the same level, whatever is stopped mid-task, then the nearest date, then the most recent.
  function byUrgency(a, b) {
    return (b.r.level ?? 0) - (a.r.level ?? 0) || !!b.r.blocked - !!a.r.blocked
      || soon(a.r).localeCompare(soon(b.r)) || (ms(b.s.since) || 0) - (ms(a.s.since) || 0);
  }

  const fold = (t) => str(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  function matches(s, q, appName) {
    const words = fold(q).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = fold([s.title, s.project, appName, s.model, s.branch, ...s.turns.map((t) => t.asked), ...s.children.map((c) => c.title)].filter(Boolean).join("\n"));
    return words.every((w) => hay.includes(w));
  }

  /* ---------- Time ---------- */

  const localDay = (t) => new Date(t).toLocaleDateString("en-CA");
  // The next day of the calendar: adding 24 hours skips one when the clocks change.
  const tomorrow = (t) => { const d = new Date(t); d.setDate(d.getDate() + 1); return localDay(d); };

  function big(d, T) {
    if (!Number.isFinite(d)) return ["?", ""];
    const m = Math.max(0, Math.floor(d / MIN));
    if (m < 60) return [String(m), T.min(m)];
    if (m < 1440) return [String(Math.floor(m / 60)), T.hour(m)];
    return [String(Math.floor(m / 1440)), T.day(Math.floor(m / 1440))];
  }
  // The figure on a card: "12 min", "1 h 36", "4 days"
  function figure(d, T) {
    const [n, u] = big(d, T), m = Math.floor(d / MIN);
    return [n, m >= 60 && m < 600 && m % 60 ? `${u} ${String(m % 60).padStart(2, "0")}` : u];
  }
  function dur(d, T) {
    const [n, u] = big(d, T), m = Math.floor(d / MIN);
    return m >= 60 && m < 600 && m % 60 ? `${n} ${u} ${m % 60} ${T.min(m % 60)}` : `${n} ${u}`.trim();
  }

  // One ruler for every card. Linear would squeeze the last hour into a few pixels, so time is laid out as
  // ln(1 + age / 10 min): the ruler carries its marks, and every duration is also written in figures.
  const TAU = 10 * MIN, SPANS = [3 * HOUR, 12 * HOUR, DAY, 3 * DAY, 7 * DAY, 30 * DAY];
  const spanFor = (oldestAge) => SPANS.find((s) => oldestAge <= s) ?? SPANS.at(-1);
  const place = (age, span) => 1 - Math.min(1, Math.log1p(Math.max(0, age) / TAU) / Math.log1p(span / TAU));
  function ticks(span, width) {
    const out = [];
    let last = width - 46; // room for the word "now"
    for (const age of [5 * MIN, 15 * MIN, HOUR, 3 * HOUR, 12 * HOUR, DAY, 3 * DAY, 7 * DAY]) {
      const x = place(age, span) * width;
      if (age >= span || x > last - 24 || x < 22) continue;
      out.push(age);
      last = x - 24;
    }
    return out;
  }

  /* ---------- Text ---------- */

  function safeUrl(u) {
    try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:" ? x.href : null; } catch { return null; }
  }

  // The link that opens a session in its own app: the web, or T3 Code's own scheme and nothing else.
  const appUrl = (u) => (/^t3code:\/\/threads\/[\w%.~-]+\/[\w%.~-]+$/.test(str(u)) ? u : safeUrl(u));

  // Basic Markdown to a small tree: ["tag", props|null, ...children]. Rendered with createElement, never as HTML.
  const INLINE = /(`+)([^`]+)\1|\*\*([^*\n](?:[^\n]*?[^*\n])?)\*\*|(?<![\w*])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?!\w)|(?<!\w)_([^_\s](?:[^_\n]*[^_\s])?)_(?!\w)|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()\]]+[^\s<>()\].,;:!?'"])/g;
  function inline(t) {
    const out = [];
    let i = 0;
    for (const m of t.matchAll(INLINE)) {
      if (m.index > i) out.push(t.slice(i, m.index));
      i = m.index + m[0].length;
      if (m[2] != null) out.push(["code", null, m[2]]);
      else if (m[3] != null) out.push(["strong", null, ...inline(m[3])]);
      else if (m[4] ?? m[5]) out.push(["em", null, ...inline(m[4] ?? m[5])]);
      else {
        const url = safeUrl(m[7] ?? m[8]), label = m[6] ?? m[8];
        out.push(url ? ["a", { href: url }, label] : ["span", null, label]);
      }
    }
    if (i < t.length) out.push(t.slice(i));
    return out;
  }
  function markdown(src) {
    const L = str(src).replace(/\r\n?/g, "\n").split("\n"), out = [];
    const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    const special = (l) => /^\s*(```|~~~|#{1,6}\s|>|[-*+]\s|\d+[.)]\s)/.test(l);
    for (let i = 0; i < L.length;) {
      const l = L[i];
      let m;
      if (!l.trim()) { i++; continue; }
      if ((m = l.match(/^\s*(```|~~~)/))) {
        const code = [];
        for (i++; i < L.length && !L[i].trim().startsWith(m[1]); i++) code.push(L[i]);
        i++;
        out.push(["pre", { tabindex: "0" }, ["code", null, code.join("\n")]]);
      } else if ((m = l.match(/^\s*#{1,6}\s+(.*?)\s*#*$/))) { out.push(["h5", null, ...inline(m[1])]); i++; }
      else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push(["hr", null]); i++; }
      else if (/^\s*>/.test(l)) {
        const q = [];
        for (; i < L.length && /^\s*>/.test(L[i]); i++) q.push(L[i].replace(/^\s*>\s?/, ""));
        out.push(["blockquote", null, ...inline(q.join("\n"))]);
      } else if ((m = l.match(/^\s*(?:[-*+]|(\d+)[.)])\s+/))) {
        const list = [m[1] ? "ol" : "ul", m[1] ? { start: m[1] } : null];
        for (; i < L.length && L[i].trim(); i++) {
          const li = L[i].match(/^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/);
          if (li && !li[1] && !!li[2] !== !!m[1]) break;
          if (li) list.push(["li", li[1].length > 1 ? { class: "deep" } : null, ...inline(li[3].replace(/^\[([ xX])\]\s+/, ""))]);
          else list.at(-1).push(" ", ...inline(L[i].trim()));
        }
        out.push(list);
      } else if (l.includes("|") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(L[i + 1] ?? "")) {
        const rows = [["tr", null, ...cells(l).map((c) => ["th", null, ...inline(c)])]];
        for (i += 2; i < L.length && L[i].includes("|"); i++) rows.push(["tr", null, ...cells(L[i]).map((c) => ["td", null, ...inline(c)])]);
        out.push(["div", { class: "table", tabindex: "0" }, ["table", null, ["tbody", null, ...rows]]]);
      } else {
        const p = [l];
        for (i++; i < L.length && L[i].trim() && !special(L[i]); i++) p.push(L[i]);
        out.push(["p", null, ...inline(p.join("\n"))]);
      }
    }
    return out;
  }
  const flat = (n) => (typeof n === "string" ? n : n.slice(2).map(flat).join(n[0] === "ul" || n[0] === "ol" ? " " : ""));
  const gist = (src) => { const t = markdown(src).find((n) => ["p", "ul", "ol", "blockquote"].includes(n[0])); return t ? flat(t).replace(/\s+/g, " ").trim() : ""; };
  const cut = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t);
  const baseName = (p) => str(p).split(/[\\/]/).filter(Boolean).at(-1) ?? "";

  globalThis.WaitdeckUI = { normalise, reading, bucket, byUrgency, matches, big, figure, dur, spanFor, place, ticks, safeUrl, appUrl, tomorrow, markdown, gist, mark, baseName };
  if (typeof document === "undefined") return;

  /* ---------- Building and updating nodes ---------- */

  // h("div.card", { attr, style: {}, k: key }, ...children). Falsy children are skipped.
  function h(sel, props, ...kids) {
    const [tag, ...cls] = sel.split("."), el = document.createElement(tag);
    if (cls.length) el.className = cls.join(" ");
    for (const [k, v] of Object.entries(props ?? {})) {
      if (v == null || v === false) continue;
      if (k === "style") for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
      else if (k === "class") el.className = `${el.className} ${v}`.trim();
      else if (k === "k") el.dataset.k = v;
      else if (k === "value") el._value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat(Infinity)) if (c || c === 0) el.append(c.nodeType ? c : String(c));
    if (el._value != null) el.value = el._value;
    return el;
  }
  const node = (n) => (typeof n === "string" ? n : n[0] === "a" ? h("a", { ...n[1], target: "_blank", rel: "noopener noreferrer" }, ...n.slice(2).map(node)) : h(n[0], n[1], ...n.slice(2).map(node)));

  // Makes `old` look like `fresh` touching only what differs, so that focus, selection, scroll and
  // half-written text survive every refresh. Children with a key are followed wherever they move.
  function morph(old, fresh) {
    for (const { name } of [...old.attributes]) if (name !== "style" && !fresh.hasAttribute(name)) old.removeAttribute(name);
    for (const { name, value } of fresh.attributes) if (name !== "style" && old.getAttribute(name) !== value) old.setAttribute(name, value);
    if (old.style.cssText !== fresh.style.cssText) old.style.cssText = fresh.style.cssText;
    if (old.nodeName === "TEXTAREA") return; // its text belongs to the person
    const keyed = new Map();
    for (const c of old.children) if (c.dataset.k) keyed.set(c.dataset.k, c);
    let at = old.firstChild;
    for (const n of [...fresh.childNodes]) {
      const k = n.dataset?.k;
      let c = k ? keyed.get(k) : at;
      if (!k) while (c && c.dataset?.k) c = c.nextSibling;
      if (!c || c.nodeName !== n.nodeName) { old.insertBefore(n, at); continue; }
      if (c === at) at = at.nextSibling;
      else if (old.moveBefore) old.moveBefore(c, at);
      else old.insertBefore(c, at);
      if (k) keyed.delete(k);
      if (c.nodeType === 3) { if (c.data !== n.data) c.data = n.data; } else morph(c, n);
    }
    while (at) { const x = at; at = at.nextSibling; x.remove(); }
    if ("_value" in fresh && old.value !== fresh._value) old.value = fresh._value;
  }

  /* ---------- State of the page ---------- */

  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(`waitdeck.${k}`)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(`waitdeck.${k}`, JSON.stringify(v)); } catch { /* private window: it lasts until reload */ } },
  };
  const temp = {
    get(k) { try { return sessionStorage.getItem(`waitdeck.${k}`); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(`waitdeck.${k}`, v); } catch { /* same */ } },
  };
  const demo = globalThis.WAITDECK_DEMO ?? null, opened = Date.now();
  const S = {
    data: null, problem: null, readAt: 0, token: null,
    lang: store.get("lang", null) ?? (/^es\b/i.test(navigator.language) ? "es" : "en"),
    filter: "all", project: "", agent: "", q: "",
    open: new Set(), kept: new Set(), turns: new Map(), lastOpen: null,
    drafts: new Map(Object.entries(JSON.parse(temp.get("drafts") || "{}"))), sending: new Set(), notes: new Map(), attempts: JSON.parse(temp.get("attempts") || "{}"),
    showClosed: false, allAdvice: false, muted: store.get("muted", {}), hand: store.get("hand", {}),
  };
  let T = globalThis.WAITDECK_I18N[S.lang];

  // In the static preview the clock starts when the state was made, so an old build still reads as fresh.
  // If the server stops, the clock stops with it: nothing pretends to keep running.
  const now = () => (demo ? (ms(demo.generatedAt) || opened) + Date.now() - opened : S.problem ? S.readAt : Date.now());
  const appName = (id) => S.data?.adapters?.find((a) => a.id === id)?.name ?? { t3: "T3 Code", claude: "Claude Code", codex: "Codex" }[id] ?? id;
  const ago = (iso) => dur(now() - ms(iso), T);
  const clock = (iso) => new Date(iso).toLocaleTimeString(S.lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const dayName = (iso) => new Date(iso).toLocaleDateString(S.lang, { weekday: "short", day: "numeric", month: "short" });
  const when = (iso) => (!Number.isFinite(ms(iso)) ? "" : `${localDay(iso) === localDay(now()) ? T.today : dayName(iso)}, ${clock(iso)}`);
  function dueText(r) {
    if (!r.due) return "";
    const today = localDay(now()), d = dayName(`${r.due}T12:00`);
    return r.due < today ? T.wasDue(d) : r.due === today ? T.dueToday : r.due === tomorrow(now()) ? T.dueTomorrow : T.dueOn(d);
  }
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  function reason(r, s) {
    const due = dueText(r), back = r.code === "cut_quota" ? s?.quota?.resetsAt : null;
    if (ms(back) > now()) return `${T.reason.cut_quota}, ${T.backAt(clock(back))}`;
    if (/^(overdue|due_)/.test(r.code)) return due ? cap(due) : T.reason[r.code];
    return (T.reason[r.code] ?? T.reason.needs_something) + (due ? `, ${due}` : "");
  }
  const waitStart = (s, r) => ms(r.since ?? s.since ?? s.lastActivityAt);
  const startOf = (x) => (x.b === "waiting" ? waitStart(x.s, x.r) : ms(x.s.since ?? x.s.lastActivityAt));

  function view() {
    const all = arr(S.data?.sessions).filter((s) => s && s.id != null).map((raw) => { const s = normalise(raw), r = reading(s, S.hand); return { s, r, b: bucket(s, r) }; }).sort(byUrgency);
    const near = all.filter(({ s }) => (!S.project || s.project === S.project) && (!S.agent || s.harness === S.agent) && matches(s, S.q, appName(s.harness)));
    const shown = near.filter((x) => S.filter === "all" || x.b === S.filter || (S.filter === "done" && x.b === "closed") || S.kept.has(x.s.id));
    return { all, near, shown };
  }

  /* ---------- Pieces of the page ---------- */

  const icon = (kind) => h(`i.key.${kind}`, { "aria-hidden": "true" });
  const button = (act, props, ...kids) => h("button", { type: "button", "data-act": act, ...props }, ...kids);
  const toApp = (s, cls = "") => { const u = appUrl(s.openUrl); return u && h("a", { href: u, target: /^http/.test(u) ? "_blank" : null, rel: "noopener noreferrer", class: cls }, T.openIn(appName(s.harness))); };

  function header(v) {
    const n = (b) => v.near.filter((x) => x.b === b).length;
    const tabs = [["waiting", n("waiting"), T.fWaiting], ["working", n("working"), T.fWorking], ["done", n("done"), T.fDone], ["all", v.near.filter((x) => x.b !== "closed").length, T.fAll]];
    const select = (act, label, any, list, value) => h("select", { "data-act": act, "aria-label": label, value, k: act }, h("option", { value: "" }, any), list.map(([id, name]) => h("option", { value: id }, name)));
    const projects = [...new Set(v.all.map((x) => x.s.project))].filter(Boolean).sort(), agents = [...new Set(v.all.map((x) => x.s.harness))];
    return h("header.top", { k: "top" },
      h("h1", null, T.appTitle),
      h("div.tabs", { role: "group", "aria-label": T.filterBy }, tabs.map(([id, c, label]) =>
        button("filter", { "data-v": id, "aria-pressed": String(S.filter === id), k: id }, h("b", null, c), typeof label === "function" ? label(c) : label))),
      h("div.find", null,
        h("input", { type: "search", id: "q", "data-act": "search", placeholder: T.search, "aria-label": T.search, "aria-keyshortcuts": "/", autocomplete: "off", spellcheck: "false", value: S.q }),
        projects.length > 1 && select("project", T.project, T.allProjects, projects.map((p) => [p, p]), S.project),
        agents.length > 1 && select("agent", T.agent, T.allAgents, agents.map((a) => [a, appName(a)]), S.agent),
        h("div.lang", { role: "group", "aria-label": T.language, k: "lang" }, ["en", "es"].map((l) => button("lang", { "data-v": l, "aria-pressed": String(S.lang === l), lang: l, "aria-label": l === "en" ? "English" : "Español" }, l.toUpperCase())))));
  }

  // The answer to "what do I do now?": one sign with the first in line, and the queue behind it.
  function sign(v) {
    const W = v.all.filter((x) => x.b === "waiting"), k = v.all.filter((x) => x.b === "working").length;
    if (!W.length) return h("section.sign.calm", { k: "sign", "aria-label": T.first }, h("div.first", null, h("div.say", null, h("h2", null, T.calm), h("p", null, k ? T.calmWorking(k) : T.calmIdle))));
    const [{ s, r }, ...rest] = W, [n, u] = figure(now() - waitStart(s, r), T), quote = r.quote || gist(s.lastText);
    return h("section.sign", { k: "sign", class: `l${r.level}`, "aria-label": T.first },
      h("div.first", { "data-act": "reveal", "data-id": s.id },
        h("div.since", { "aria-hidden": "true" }, h("b", null, n), h("span", null, u)),
        h("div.say", null,
          h("p.why", null, h("strong", null, reason(r, s)), h("span", null, [appName(s.harness), s.project].filter(Boolean).join(", "))),
          h("h2", null, button("reveal", { "data-id": s.id }, s.title)),
          quote && h("p.quote", null, quote),
          h("p.go", null, h("span.open", { "aria-hidden": "true" }, canReply(s) && !r.blocked ? T.replyHere : T.openCard), toApp(s), !canReply(s) && h("span", null, r.blocked ? T.answerIn(appName(s.harness)) : ""))),
        h("span.sr", null, T.waitingSince(dur(now() - waitStart(s, r), T)))),
      rest.length > 0 && h("div.then", null, h("h3", null, T.then), h("ol", null, rest.slice(0, 3).map((x) =>
        h("li", { k: x.s.id }, button("reveal", { "data-id": x.s.id }, x.s.title), h("span", null, reason(x.r, x.s))))),
        rest.length > 3 && button("filter", { "data-v": "waiting", "data-go": "1" }, T.moreWaiting(rest.length - 3))));
  }

  function adviceText(a) {
    const e = a.evidence ?? {}, one = findAny(a.sessionIds?.[0]), app = appName(one?.harness ?? String(a.sessionIds?.[0] ?? "").split(":")[0]);
    const reset = Number.isFinite(ms(e.resetsAt)) ? T.resetsAt(clock(e.resetsAt), dur(ms(e.resetsAt) - now(), T)) : "";
    return T.adv[a.code]?.({ ...e, app, reset, file: baseName(e.path), wait: dur((e.minutes ?? 0) * MIN, T), others: e.others ?? a.others ?? 0 });
  }
  function findAny(id) {
    for (const s of arr(S.data?.sessions)) { if (s.id === id) return s; const c = arr(s.children).find((c) => c.id === id); if (c) return { ...c, harness: c.harness ?? s.harness, parent: s.id }; }
    return null;
  }
  function adviceRow(a, inCard) {
    const text = adviceText(a), e = a.evidence ?? {};
    if (!text) return null;
    const who = arr(a.sessionIds).map((id, i) => {
      const s = findAny(id), t = a.code === "same_file" && e.at?.[i] ? ` (${T.editedAgo(ago(e.at[i]))})` : "";
      return h("span", null, s ? button("reveal", { "data-id": s.parent ?? id }, s.title) : T.gone, t);
    });
    return h("li", { k: a.id, class: a.severity === "act" ? "act" : "" },
      h("p", null, h("strong", null, `${text[0]}.`), " ", text[1], text[1] && " ", !inCard && h("span.who", null, who)),
      button("mute", { "data-id": a.id, "aria-label": T.muteLabel(text[0]) }, T.mute));
  }
  function adviceList(v) {
    const waiting = new Set(v.all.filter((x) => x.b === "waiting").map((x) => x.s.id));
    // The longest wait is already on the sign and in the cards, so it goes last; and it goes away if you marked it as done.
    const L = arr(S.data?.advice).filter((a) => a && T.adv[a.code] && (a.code !== "waiting_long" || waiting.has(a.sessionIds?.[0])))
      .sort((a, b) => (a.code === "waiting_long") - (b.code === "waiting_long") || (b.severity === "act") - (a.severity === "act"));
    return { live: L.filter((a) => !S.muted[a.id]), muted: L.filter((a) => S.muted[a.id]).length };
  }
  function adviceBlock(A) {
    if (!A.live.length && !A.muted) return null;
    const some = S.allAdvice ? A.live : A.live.slice(0, 2), more = A.live.length - some.length;
    return h("section.advice", { k: "advice", "aria-labelledby": "adv" },
      h("h2", { id: "adv" }, T.advice),
      h("ul", null, some.map((a) => adviceRow(a))),
      h("p.more", null,
        A.live.length > 2 && button("advice", { "aria-expanded": String(S.allAdvice), k: "more" }, S.allAdvice ? T.lessAdvice : T.moreAdvice(more)),
        A.muted > 0 && button("unmute", { k: "unmute" }, T.unmute(A.muted))));
  }

  /* The ruler and the timeline of a card */

  const pct = (x) => `${(x * 100).toFixed(2)}%`;
  function ruler(span) {
    const wide = ticks(span, 620), narrow = ticks(span, 330);
    return h("div.ruler", { k: "ruler", "aria-hidden": "true" },
      h("div.marks", { title: T.axisHint }, h("div.plot", null, [...new Set([...wide, ...narrow])].map((a) => {
        const [n, u] = big(a, T);
        return h("span", { style: { left: pct(place(a, span)) }, class: `${wide.includes(a) ? "" : "only-narrow"} ${narrow.includes(a) ? "" : "only-wide"}`.trim() }, `${n} ${u}`);
      }), h("span.now", null, T.now))));
  }
  const grid = (span) => `linear-gradient(90deg,${ticks(span, 620).reverse().map((a) => { const p = pct(place(a, span)); return `transparent calc(${p} - .5px),var(--rule) calc(${p} - .5px) calc(${p} + .5px),transparent calc(${p} + .5px)`; }).join(",")})`;

  function timeline(x, span, slim) {
    const { s, r, b } = x, N = now(), at = (t) => place(N - t, span);
    const from = b === "waiting" ? waitStart(s, r) : NaN;
    const bars = s.turns.map((t, i) => {
      const a = ms(t.startedAt), open = !t.endedAt, live = open && s.state === "working";
      let z = open ? (live ? N : ms(s.since)) : ms(t.endedAt);
      if (!Number.isFinite(a) || N - (z || a) > span) return null;
      if (!Number.isFinite(z) || z < a) z = Math.max(a, ms(s.lastActivityAt) || a);
      const l = at(a), w = at(z) - l, d = dur(z - a, T);
      return h("i.bar", { k: `t${t.key}`, "data-turn": i, class: live ? "working" : t.state === "cut" ? "cut" : "worked", style: { left: pct(l), width: pct(w) },
        title: `${when(t.startedAt)}, ${t.state === "cut" ? T.cutAfter(d) : live ? T.runningFor(d) : T.took(d)}\n${cut(str(t.asked), 220)}` });
    });
    // Above the line, the last thing you asked, tied to where it starts.
    const T1 = s.turns.at(-1), x1 = T1 ? at(ms(T1.startedAt)) : 0, late = x1 > 0.5;
    const ask = !slim && T1 && Number.isFinite(x1) && h("p.ask", { k: "ask", class: late ? "late" : "", style: { "--x": pct(x1) } }, cut(str(T1.asked).replace(/\s+/g, " "), 120));
    // Helpers hang from their session's line. We know when a working one started and when a finished one ended, and draw only that.
    const kids = slim ? [] : [...s.children].sort((a, b) => (ms(a.since) || 0) - (ms(b.since) || 0)), room = kids.length > 5 ? kids.slice(-4) : kids;
    const rows = room.map((c, i) => {
      const p = Number.isFinite(ms(c.since)) ? at(ms(c.since)) : 1, state = T.childState[c.state] ? c.state : "unknown";
      const kind = BLOCKED.has(state) ? "wait" : state === "working" ? "working" : state === "error" ? "cut" : "worked";
      return h("div.kid", { k: c.id, class: kind, style: { "--x": pct(p), "--row": i } },
        h("i.stem", { "aria-hidden": "true" }), kind === "working" || kind === "wait" ? h("i.run", { "aria-hidden": "true" }) : h("i.end", { "aria-hidden": "true" }),
        h("span.name", { class: p > 0.42 ? "before" : "after" }, h("b", null, c.title), h("span", null, [c.model, T.childState[state](ago(c.since))].filter(Boolean).join(", "))));
    });
    return h("div.time", { k: "time" }, h("div.plot", null, ask,
      h("div.lane", { role: "img", "aria-label": T.turnsLabel(s.turns.length) }, bars, Number.isFinite(from) && h("i.tail", { k: "tail", class: r.level === 1 ? "calm" : "", style: { left: pct(at(from)) } })),
      rows.length > 0 && h("div.kids", { role: "group", "aria-label": T.helpers }, rows),
      kids.length > room.length && h("p.rest", null, T.moreHelpers(kids.length - room.length))));
  }

  function facts(s) {
    return ["commands", "files", "searches", "subagents"].filter((k) => s.counts[k] > 0).map((k) => T[k](s.counts[k]));
  }
  function steps(s) {
    if (!s.tasks.length) return null;
    const done = s.tasks.filter((t) => t.status === "completed").length, cur = s.tasks.filter((t) => t.status === "in_progress").map((t) => t.text);
    return h("p.steps", null, h("span.boxes", { "aria-hidden": "true" }, s.tasks.map((t) => h("i", { class: t.status }))), h("span", null, T.steps(done, s.tasks.length)), cur.length > 0 && h("span.cur", null, T.stepNow(cur.join(", "))));
  }

  function card(x, span) {
    const { s, r, b } = x, open = S.open.has(s.id), slim = (b === "done" || b === "closed") && !open, w = b === "working";
    const [n, u] = figure(now() - startOf(x), T), id = `c-${s.id}`;
    const word = b === "waiting" ? T[`level${r.level}`] : w ? T.working : b === "unknown" ? T.unknown : T.finished;
    const said = b === "waiting" ? r.quote || gist(s.lastText) : gist(s.lastText);
    const act = w && (s.activity && T.activity[s.activity.code] ? T.activity[s.activity.code](s.activity.detail) : T.working);
    const draft = !open && str(S.drafts.get(s.id)).trim();
    return h("article.card", { k: s.id, "data-id": s.id, class: `${b} ${b === "waiting" ? `l${r.level}` : ""} ${open ? "open" : ""} ${slim ? "slim" : ""}`, "aria-labelledby": id },
      h("div.head", { "data-act": "toggle", "data-id": s.id, k: "head" },
        h("div.stub", null, h("p", null, h("b", null, n), " ", h("span", null, u)), h("em", null, word)),
        h("div.what", null,
          h("h3", null, button("toggle", { id, "data-id": s.id, "aria-expanded": String(open), "data-card": "1" }, s.title)),
          slim ? h("p.said", null, said)
            : [b === "waiting" ? h("p.why", null, reason(r, s)) : w ? h("p.why", null, act) : b === "unknown" ? h("p.why", null, T.reason.unknown) : null,
              said && h("p.said", null, said), w && steps(s)],
          h("p.meta", null, [slim && s.project, appName(s.harness), s.model, ...(slim ? [] : facts(s))].filter(Boolean).map((f) => h("span", null, f)), draft && h("span.draft", null, T.draft))),
        timeline(x, span, slim)),
      open && detail(x));
  }

  function detail(x) {
    const { s, r, b } = x, last = s.turns.length - 1, seen = S.turns.get(s.id) ?? new Set([s.turns[last]?.key]);
    const convo = s.turns.map((t, i) => {
      const on = seen.has(t.key), open = !t.endedAt, live = open && s.state === "working", d = dur((open ? (live ? now() : ms(s.since)) : ms(t.endedAt)) - ms(t.startedAt), T);
      const more = i === last && t.answer && s.lastText.startsWith(t.answer.slice(0, 200)) && s.lastText.length > t.answer.length ? s.lastText : str(t.answer);
      return h("li", { k: `t${t.key}`, "data-turn": i, class: `${on ? "on" : ""} ${live ? "working" : t.state === "cut" ? "cut" : ""}` },
        button("turn", { "data-id": s.id, "data-v": t.key, "aria-expanded": String(on) },
          h("span.at", null, `${when(t.startedAt)}, ${t.state === "cut" ? T.cutAfter(d) : live ? T.runningFor(d) : T.took(d)}`, !on && h("u", null, T.showAnswer)),
          h("span.asked", null, str(t.asked))),
        on && h("div.answer", null, more ? markdown(more).map(node) : h("p", null, open ? T.noAnswerYet : T.noAnswer)));
    });
    const done = s.tasks.filter((t) => t.status === "completed").length, q = s.quota;
    const mine = adviceList({ all: [x] }).live.filter((a) => arr(a.sessionIds).includes(s.id) && a.code !== "waiting_long");
    const so = [...facts(s), s.compactions > 0 && T.compactions(s.compactions)].filter(Boolean);
    const quota = q && [q.usedPercent != null && T.quotaUsed(q.usedPercent), Number.isFinite(ms(q.resetsAt)) && ms(q.resetsAt) > now() && T.quotaResets(clock(q.resetsAt), dur(ms(q.resetsAt) - now(), T))].filter(Boolean).join(", ");
    const canMark = !r.blocked && b !== "working" && b !== "unknown" && b !== "closed";
    return h("div.detail", { k: "detail" }, h("div.inner", null,
      h("section.convo", null, h("h4", null, T.conversation), convo.length ? h("ol", null, convo) : h("p", null, T.noTurns)),
      h("aside", null,
        mine.length > 0 && h("section.advice.in", { k: "adv" }, h("ul", null, mine.map((a) => adviceRow(a, true)))),
        s.tasks.length > 0 && h("section", { k: "tasks" }, h("h4", null, T.tasks(done, s.tasks.length)), h("ul.tasks", null, s.tasks.map((t) => h("li", { class: t.status }, h("i", { "aria-hidden": "true" }), h("span", null, t.text, h("span.sr", null, `, ${T.task[t.status] ?? ""}`)))))),
        s.children.length > 0 && h("section", { k: "kids" }, h("h4", null, T.helpers), h("ul.plain", null, s.children.map((c) => h("li", null, h("b", null, c.title), h("span", null, [c.model, (T.childState[c.state] ?? T.childState.unknown)(ago(c.since))].filter(Boolean).join(", ")))))),
        so.length > 0 && h("section", { k: "so" }, h("h4", null, T.soFar), h("p", null, cap(so.join(", ")))),
        (s.cwd || s.branch) && h("section", { k: "where" }, h("h4", null, T.where), h("p.path", null, s.cwd, s.cwd && s.branch && ", ", s.branch && T.branch(s.branch))),
        quota && h("section", { k: "quota" }, h("h4", null, T.quota), h("p", null, quota))),
      h("footer", null, replyBox(x), h("div.acts", null, toApp(s), canMark && button("hand", { "data-id": s.id, "data-v": b === "waiting" ? "done" : "mine" }, b === "waiting" ? T.markDone : T.markMine)))));
  }

  const MAX_REPLY = 20_000; // what the server takes
  const canReply = (s) => !!S.data?.repliesEnabled && !!s.reply && s.reply !== "none";
  function replyBox({ s, r }) {
    const app = appName(s.harness);
    if (!canReply(s)) return h("p.where", { k: "no" }, s.reply && s.reply !== "none" ? [`${T.repliesOff} `, h("code", null, "--allow-replies"), "."] : T.answerThere(app));
    const text = str(S.drafts.get(s.id)), busy = S.sending.has(s.id), note = S.notes.get(s.id);
    const hint = note ? note.text : text.length >= MAX_REPLY ? T.tooLong : BLOCKED.has(s.state) && s.state === "waiting_permission" ? T.permissionElsewhere(app) : s.queued ? (s.state === "working" ? T.queuedWaiting : T.queuedUnsent) : "";
    return h("form.reply", { "data-act": "send", "data-id": s.id, k: "reply" },
      h("textarea", { "data-act": "draft", "data-id": s.id, rows: "2", maxlength: String(MAX_REPLY), "aria-label": `${T.reply}: ${s.title}`, placeholder: s.reply === "queued" || s.state === "working" ? T.replyQueued : T.replyNow, readonly: busy, value: text }),
      h("div", null, h("p", { role: "status", class: note?.bad ? "bad" : "" }, hint,
        !note && !text && /^cut/.test(r.code) && button("continue", { "data-id": s.id }, T.putContinue)),
        h("button.send", { type: "submit", disabled: busy || !text.trim() }, busy ? T.sending : T.send)));
  }

  function deck(v, span) {
    const out = [], live = v.shown.filter((x) => ["waiting", "working", "unknown"].includes(x.b)), groups = new Map();
    const rank = { waiting: 0, working: 1, unknown: 2 };
    for (const x of [...live].sort((a, b) => rank[a.b] - rank[b.b])) groups.has(x.s.project) ? groups.get(x.s.project).push(x) : groups.set(x.s.project, [x]);
    for (const [p, xs] of groups) {
      const c = (b) => xs.filter((x) => x.b === b).length;
      out.push(h("h2.group", { k: `g:${p}` }, p || T.noProject, h("span", null, T.projectCount(c("waiting"), c("working")))), ...xs.map((x) => card(x, span)));
    }
    const recent = (a, b) => (ms(b.s.since) || 0) - (ms(a.s.since) || 0);
    const done = v.shown.filter((x) => x.b === "done").sort(recent), closed = v.shown.filter((x) => x.b === "closed").sort(recent);
    if (done.length) out.push(h("h2.group", { k: "done" }, T.finishedTitle, h("span", null, T.finishedNote)), ...done.map((x) => card(x, span)));
    if (closed.length) {
      const forced = !!S.q || S.showClosed;
      out.push(S.q ? h("h2.group", { k: "closed" }, T.closedTitle) : h("p.closed", { k: "closed" }, button("closed", { "aria-expanded": String(S.showClosed) }, S.showClosed ? T.hideClosed : T.showClosed(closed.length))));
      out.push(...closed.filter((x) => forced || S.open.has(x.s.id)).map((x) => card(x, span)));
    }
    return out;
  }

  function bottom(v) {
    const W = v.all.filter((x) => x.b === "working");
    return W.length > 0 && h("nav.bar", { k: "bar", "aria-label": T.workingNow(W.length) }, h("b", null, T.workingNow(W.length)), h("ul", null, W.map(({ s }) => h("li", { k: s.id }, button("reveal", { "data-id": s.id }, h("span.name", null, s.title), h("span", null, [ago(s.since), s.activity && T.activity[s.activity.code]?.(s.activity.detail)].filter(Boolean).join(", ")))))));
  }

  function message(k, title, ...body) { return h("section.message", { k, role: k === "loading" ? null : "alert" }, h("h2", null, title), body); }
  function trouble() {
    if (S.problem === "token") return message("token", T.tokenTitle, h("p", null, T.token));
    if (S.problem === "stopped") return message("stopped", T.stoppedTitle, h("p", null, T.stopped, " ", h("code", null, "waitdeck")), S.data && h("p", null, T.stoppedSince(clock(S.readAt))));
    if (S.problem === "bad") return message("bad", T.badTitle, h("p", null, T.bad));
    return null;
  }
  function empty() {
    const A = arr(S.data.adapters), found = A.filter((a) => a.found);
    if (found.length) return message("none", T.noSessionsTitle, h("p", null, T.noSessions(found.map((a) => a.name).join(", "))));
    return message("none", T.emptyTitle, h("p", null, T.emptyLooked), h("ul", null, A.map((a) => h("li", null, h("b", null, a.name), " ", h("span", null, a.detail || T.notFound)))), h("p", null, T.emptyHint));
  }
  function adapterErrors() {
    const E = arr(S.data.adapters).filter((a) => a.error);
    return E.length > 0 && h("ul.errors", { k: "errors", role: "status" }, E.map((a) => h("li", { k: a.id }, (T.adapterError[a.error] ?? T.adapterError.other)(a.name), E.length < S.data.adapters.length && ` ${T.othersFine}`)));
  }

  /* ---------- Painting ---------- */

  const root = document.getElementById("app"), live = document.getElementById("live");
  const cardEl = (id) => [...root.querySelectorAll(".card")].find((c) => c.dataset.id === id);
  let said = "";

  function render() {
    document.documentElement.lang = S.lang;
    const page = h("div", { id: "app", class: S.problem && S.data ? "stale" : "" });
    if (!S.data) page.append(trouble() ?? message("loading", T.loading));
    else {
      const v = view(), W = v.all.filter((x) => x.b === "waiting").length;
      const ages = v.all.filter((x) => x.b !== "closed").flatMap((x) => x.s.turns.map((t) => now() - (ms(t.endedAt) || ms(t.startedAt)))).filter(Number.isFinite), span = spanFor(Math.max(0, ...ages));
      const cards = deck(v, span), parts = [demo || S.data.demo ? h("p.demo", { k: "demo" }, T.demo) : null, trouble(), v.all.length > 0 && header(v), adapterErrors()];
      if (!v.all.length) parts.push(empty());
      else parts.push(sign(v), adviceBlock(adviceList(v)),
        h("main.deck", { k: "deck", style: { "--grid": grid(span) } }, cards.length ? [ruler(span), cards] : h("p.nomatch", { k: "nomatch" }, T.noMatch, " ", button("clear", null, T.clearFilters))),
        h("footer.foot", { k: "foot" },
          h("p.legend", null, h("span", null, icon("worked"), T.keyWorked), h("span", null, icon("working"), T.keyWorking), h("span", null, icon("wait"), T.keyWaiting), h("span", null, icon("cut"), T.keyCut)),
          h("p.shortcuts", null, [["j k", T.keyMove], ["Enter", T.keyOpen], ["r", T.keyReply], ["Esc", T.keyEsc], ["/", T.keySearch]].map(([k, t]) => h("span", null, h("kbd", null, k), " ", t)))), bottom(v));
      page.append(...parts.filter(Boolean));
      document.title = W ? `(${W}) ${T.appTitle}` : T.appTitle;
      if (T.liveWaiting(W) !== said) live.textContent = said = T.liveWaiting(W);
    }
    // Whatever you were looking at stays where it was, even if cards above it come, go or grow.
    const a = document.activeElement, held = scrollY > 8 ? (a?.closest?.(".card") ?? [...root.querySelectorAll(".card")].find((c) => c.getBoundingClientRect().bottom > 60)) : null;
    const inSight = held && held.getBoundingClientRect().bottom > 0 && held.getBoundingClientRect().top < innerHeight ? held : null, top = inSight?.getBoundingClientRect().top;
    morph(root, page);
    if (inSight?.isConnected) { const d = inSight.getBoundingClientRect().top - top; if (Math.abs(d) > 0.5) scrollBy({ top: d, behavior: "instant" }); }
    if (a && a !== document.body && a !== document.activeElement && a.isConnected) a.focus({ preventScroll: true });
  }

  /* ---------- What the person does ---------- */

  const glide = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth");
  const headOf = (id) => cardEl(id)?.querySelector("[data-card]");
  function toggle(id, on = !S.open.has(id)) {
    if (on) { S.open.add(id); S.lastOpen = id; } else { S.open.delete(id); S.kept.delete(id); S.turns.delete(id); if (S.lastOpen === id) S.lastOpen = [...S.open].at(-1) ?? null; }
    render();
  }
  function reveal(id) {
    if (!view().shown.some((x) => x.s.id === id)) Object.assign(S, { filter: "all", project: "", agent: "", q: "" });
    toggle(id, true);
    headOf(id)?.focus({ preventScroll: true });
    cardEl(id)?.scrollIntoView({ block: "start", behavior: glide() });
  }
  function setFilter(patch) { Object.assign(S, patch); S.kept.clear(); render(); }
  function step(d) {
    const B = [...root.querySelectorAll("[data-card]")], cur = document.activeElement?.closest?.(".card")?.querySelector("[data-card]"), i = B.indexOf(cur);
    const b = B[i < 0 ? (d > 0 ? 0 : B.length - 1) : Math.max(0, Math.min(B.length - 1, i + d))];
    if (!b) return;
    b.focus({ preventScroll: true });
    b.closest(".head").scrollIntoView({ block: "nearest", behavior: "instant" });
  }
  function forgetAttempt(id) { delete S.attempts[id]; temp.set("attempts", JSON.stringify(S.attempts)); }
  function setDraft(id, text) {
    if (S.attempts[id] && text !== S.drafts.get(id)) forgetAttempt(id);
    text ? S.drafts.set(id, text) : S.drafts.delete(id);
    temp.set("drafts", JSON.stringify(Object.fromEntries(S.drafts)));
  }
  const box = (id) => cardEl(id)?.querySelector("textarea");
  function writeBox(id, text) { setDraft(id, text); const t = box(id); if (t) t.value = text; }

  async function send(id) {
    const text = str(S.drafts.get(id)), s = arr(S.data?.sessions).find((x) => x.id === id);
    if (!text.trim() || !s || !canReply(s) || S.sending.has(id)) return;
    const app = appName(s.harness), note = (t, bad) => S.notes.set(id, { text: t, bad, mark: mark(s), t: Date.now() });
    if (demo) { note(T.sendDemo); return render(); }
    S.sending.add(id); S.notes.delete(id); render();
    // One number per try, kept with the draft: if the page reloads halfway, asking again gives the same answer instead of a second message.
    const attempt = (S.attempts[id] ??= crypto.randomUUID());
    temp.set("attempts", JSON.stringify(S.attempts));
    let res = null, code = 0;
    try {
      const r = await fetch("api/send", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${S.token ?? ""}` }, body: JSON.stringify({ id, text, attempt }), signal: AbortSignal.timeout(60_000) });
      code = r.status; res = await r.json().catch(() => null);
    } catch { /* told below */ }
    S.sending.delete(id);
    if (code) forgetAttempt(id);
    const ok = code === 200 && (res?.result === "delivered" || res?.result === "queued");
    if (ok) {
      if (str(S.drafts.get(id)) === text) writeBox(id, ""); // unless you kept writing in the meantime
      note(res.result === "queued" ? T.queuedOk(cut(text, 90)) : T.sent(cut(text, 90)));
    } else if (code === 401) { S.problem = "token"; note(T.token, true); }
    else if (code === 403) note(T.sendForbidden, true);
    else if (!code || (code === 200 && !res?.result) || res?.detail === "check_thread_before_retry") note(T.sendUnknown(app), true);
    else if (res?.result === "unsupported") note(T.sendUnsupported(app), true);
    else note(T.sendFailed, true);
    render();
    if (ok) load();
  }

  const ACT = {
    toggle: (d, ev) => {
      const i = ev.target.closest(".bar")?.dataset.turn, s = i != null && arr(S.data.sessions).find((x) => x.id === d.id);
      if (s) S.turns.set(d.id, (S.turns.get(d.id) ?? new Set()).add(withKeys(arr(s.turns))[i]?.key)); // pressing a bar opens that turn
      toggle(d.id, s ? true : undefined);
      headOf(d.id)?.focus({ preventScroll: true });
      if (s) cardEl(d.id)?.querySelector(`li[data-turn="${i}"]`)?.scrollIntoView({ block: "nearest", behavior: glide() });
    },
    reveal: (d) => reveal(d.id),
    filter: (d) => { setFilter({ filter: d.v }); if (d.go) root.querySelector(".deck")?.scrollIntoView({ block: "start", behavior: glide() }); },
    clear: () => setFilter({ filter: "all", project: "", agent: "", q: "" }),
    lang: (d) => { S.lang = d.v; T = globalThis.WAITDECK_I18N[d.v]; store.set("lang", d.v); render(); },
    turn: (d) => {
      const s = arr(S.data.sessions).find((x) => x.id === d.id), seen = S.turns.get(d.id) ?? new Set([withKeys(arr(s?.turns)).at(-1)?.key]);
      seen.has(d.v) ? seen.delete(d.v) : seen.add(d.v);
      S.turns.set(d.id, seen); render();
    },
    mute: (d, ev) => {
      const list = ev.target.closest("ul"), i = [...list.children].indexOf(ev.target.closest("li"));
      // Old ones are forgotten after a month: their ids only live as long as the situation does.
      S.muted = Object.fromEntries(Object.entries(S.muted).filter(([, t]) => Date.now() - t < 30 * DAY)); S.muted[d.id] = Date.now();
      store.set("muted", S.muted); render();
      (list.isConnected && list.children[Math.min(i, list.children.length - 1)]?.querySelector("[data-act=mute]") || root.querySelector("[data-act=unmute]"))?.focus({ preventScroll: true });
    },
    unmute: () => { for (const a of arr(S.data.advice)) delete S.muted[a.id]; store.set("muted", S.muted); render(); root.querySelector("[data-act=mute]")?.focus({ preventScroll: true }); },
    advice: () => { S.allAdvice = !S.allAdvice; render(); },
    closed: () => { S.showClosed = !S.showClosed; render(); },
    hand: (d) => {
      const s = arr(S.data.sessions).find((x) => x.id === d.id); if (!s) return;
      const known = new Set(S.data.sessions.map((x) => x.id));
      S.hand = Object.fromEntries(Object.entries(S.hand).filter(([id]) => known.has(id))); S.hand[d.id] = [mark(s), d.v];
      store.set("hand", S.hand); S.kept.add(d.id); if (d.v === "done") S.open.delete(d.id); render(); headOf(d.id)?.focus({ preventScroll: true });
    },
    continue: (d) => { writeBox(d.id, T.continueWord); render(); box(d.id)?.focus(); },
  };

  document.addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-act]");
    if (!el || ev.target.closest("a") || /^(INPUT|SELECT|TEXTAREA|FORM)$/.test(el.nodeName)) return;
    if (!String(getSelection()).trim() || el.nodeName === "BUTTON") ACT[el.dataset.act]?.(el.dataset, ev);
  });
  document.addEventListener("submit", (ev) => { ev.preventDefault(); send(ev.target.dataset.id); });
  document.addEventListener("input", (ev) => {
    const { act, id } = ev.target.dataset;
    if (act === "search") setFilter({ q: ev.target.value });
    else if (act === "draft") { setDraft(id, ev.target.value); if (!S.sending.has(id)) S.notes.delete(id); render(); }
    else if (act === "project" || act === "agent") setFilter({ [act]: ev.target.value });
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return;
    const t = ev.target, area = t.nodeName === "TEXTAREA", id = t.closest?.(".card")?.dataset.id;
    if (area) {
      if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); if (!ev.repeat) send(id); } // holding Enter does not send twice
      else if (ev.key === "Escape") headOf(id)?.focus({ preventScroll: true }); // first out of the box, then closes the card
      return;
    }
    if (t.id === "q") {
      if (ev.key === "Escape") { ev.preventDefault(); if (S.q) setFilter({ q: "" }); else t.blur(); }
      else if (ev.key === "Enter" || ev.key === "ArrowDown") { ev.preventDefault(); root.querySelector("[data-card]")?.focus(); }
      return;
    }
    if (t.nodeName === "SELECT" || !S.data) return;
    if (ev.key === "j") step(1);
    else if (ev.key === "k") step(-1);
    else if (ev.key === "/") { const q = document.getElementById("q"); q?.focus(); q?.select(); }
    else if (ev.key === "r" && id) { if (!S.open.has(id)) toggle(id, true); box(id)?.focus(); }
    else if (ev.key === "Escape") { const x = id && S.open.has(id) ? id : S.lastOpen; if (!x || !S.open.has(x)) return; toggle(x, false); headOf(x)?.focus({ preventScroll: true }); headOf(x)?.scrollIntoView({ block: "nearest" }); }
    else return;
    ev.preventDefault();
  });

  /* ---------- Reading the server ---------- */

  function takeToken() {
    const t = new URLSearchParams(location.hash.slice(1)).get("t");
    if (t) { S.token = t; temp.set("token", t); history.replaceState(null, "", location.pathname + location.search); }
    else S.token ??= temp.get("token");
    return !!t;
  }
  let asked = 0, used = 0, flying = 0;
  async function load() {
    const n = ++asked, old = () => n < used || !(used = n); // a slow answer never overwrites a newer one
    if (!S.token) { S.problem = "token"; return render(); }
    let problem = null, data = null;
    flying++;
    try {
      const r = await fetch("api/state", { headers: { Authorization: `Bearer ${S.token}` }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
      if (r.status === 401) problem = "token";
      else if (!r.ok) problem = "bad";
      else { data = await r.json().catch(() => null); if (!Array.isArray(data?.sessions)) problem = "bad"; }
    } catch { problem = "stopped"; } finally { flying--; }
    if (old()) return;
    S.problem = problem;
    if (!problem) accept(data);
    render();
  }
  function accept(data) {
    if (S.data) for (const { s } of view().shown) if (S.open.has(s.id)) S.kept.add(s.id); // an open card does not vanish under your hands
    S.data = data; S.readAt = Date.now();
    for (const [id, n] of S.notes) { const s = data.sessions.find((x) => x.id === id); if (!n.bad && (!s || mark(s) !== n.mark || Date.now() - n.t > MIN)) S.notes.delete(id); }
  }

  if (demo) { accept(demo); render(); setInterval(() => document.hidden || render(), 5000); }
  else {
    takeToken(); render(); load();
    addEventListener("hashchange", () => takeToken() && load());
    let idle = 0; // with a wrong key there is no hurry
    setInterval(() => { if (!document.hidden && !flying && (S.problem !== "token" || ++idle % 6 === 0)) load(); }, 2500);
    document.addEventListener("visibilitychange", () => document.hidden || load());
  }
})();
