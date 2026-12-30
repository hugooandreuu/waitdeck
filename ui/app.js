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
      project: str(s.nav ? s.nav.project : s.project), lastText: str(s.lastText), turns: withKeys(arr(s.turns)), tasks: arr(s.tasks), children: arr(s.children),
      asks: arr(s.asks).filter((a) => a && str(a.text)).map((a) => ({ ...a, options: arr(a.options) })),
      counts: { commands: 0, files: 0, searches: 0, subagents: 0, ...s.counts },
      urgency: { level: null, code: "unknown", due: null, quote: "", ...s.urgency },
    };
  }

  const BLOCKED = new Set(["waiting_permission", "waiting_input"]);
  const mark = (s) => s.rev || `${s.state}|${s.since ?? ""}`;

  // What the page shows for a session: the server's reading, plus two things only the page knows:
  // a helper that is stuck (its parent has to surface it) and what the person has corrected by hand.
  function reading(s, hand) {
    const stuck = s.children.find((c) => c.id === s.urgency.childId && BLOCKED.has(c.state))
      ?? (!BLOCKED.has(s.state) && s.children.find((c) => BLOCKED.has(c.state)));
    if (stuck || (!BLOCKED.has(s.state) && s.urgency.code !== "permission" && s.urgency.code !== "input")) {
      if (stuck) return { level: 3, code: stuck.state === "waiting_permission" ? "helper_permission" : "helper_input", due: s.urgency.due, quote: stuck.title, blocked: true, since: stuck.since };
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
  const blocker = r => !r.blocked ? 0 : r.code === "permission" || r.code === "helper_permission" ? 2 : 1;
  // Resolve blockers and deadlines first. Within a tie, finish the answer already started.
  function byUrgency(a, b) {
    return (b.r.level ?? 0) - (a.r.level ?? 0) || blocker(b.r) - blocker(a.r)
      || soon(a.r).localeCompare(soon(b.r)) || !!b.resume - !!a.resume || (ms(b.s.since) || 0) - (ms(a.s.since) || 0);
  }

  // Whose questions go in the round and in what order: by urgency, and inside each one as they were written.
  // `first` is the session the person starts from; `skip` leaves out the ones already answered.
  function roundOf(list, { first = null, skip = () => false } = {}) {
    const Q = list.filter((x) => x.b === "waiting" && x.s.asks.length && !skip(x.s)).sort(byUrgency);
    return [...Q.filter((x) => x.s.id === first), ...Q.filter((x) => x.s.id !== first)];
  }

  const fold = (t) => str(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  function matches(s, q, appName) {
    const words = fold(q).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = fold([s.title, s.project, s.nav?.folder, appName, s.model, s.branch, s.lastText, ...s.asks.map((q) => q.text), ...s.turns.map((t) => t.asked), ...s.children.flatMap((c) => [c.title, c.model])].filter(Boolean).join("\n"));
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
    const L = str(src).replace(/\r\n?|[\u2028\u2029]/g, "\n").split("\n"), out = [];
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
          const cls = li && [li[1].length > 1 && "deep", m[1] && !li[2] && "dot"].filter(Boolean).join(" "); // a bullet among numbers does not count
          if (li) list.push(["li", cls ? { class: cls } : null, ...inline(li[3].replace(/^\[([ xX])\]\s+/, ""))]);
          else if (list.length > 2) list.at(-1).push(" ", ...inline(L[i].trim()));
          else list.push(["li", null, ...inline(L[i].trim())]);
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

  globalThis.WaitdeckUI = { normalise, reading, bucket, byUrgency, roundOf, matches, big, figure, dur, spanFor, place, ticks, safeUrl, appUrl, tomorrow, markdown, gist, mark, baseName };
  if (typeof document === "undefined") return;
  const privateCopy = document.documentElement.dataset.snapshot != null;
  const liveMode = document.documentElement.dataset.live != null;
  const memoryOnly = privateCopy || liveMode;

  /* ---------- Building and updating nodes ---------- */

  // h("div.card", { attr, style: {}, k: key }, ...children). Falsy children are skipped.
  function h(sel, props, ...kids) {
    const [tag, ...cls] = sel.split("."), el = document.createElement(tag);
    if (memoryOnly && tag === "textarea") el.setAttribute("autocomplete", "off");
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
  const node = (n) => (typeof n === "string" ? n : n[0] === "a" ?
    memoryOnly ? h("span", null, ...n.slice(2).map(node)) : h("a", { ...n[1], target: "_blank", rel: "noopener noreferrer" }, ...n.slice(2).map(node)) : h(n[0], n[1], ...n.slice(2).map(node)));

  // Makes `old` look like `fresh` touching only what differs, so that focus, selection, scroll and
  // half-written text survive every refresh. Children with a key are followed wherever they move.
  function morph(old, fresh) {
    for (const { name } of [...old.attributes]) if (name !== "style" && !fresh.hasAttribute(name)) old.removeAttribute(name);
    for (const { name, value } of fresh.attributes) if (name !== "style" && old.getAttribute(name) !== value) old.setAttribute(name, value);
    if (old.style.cssText !== fresh.style.cssText) old.style.cssText = fresh.style.cssText;
    if (old.nodeName === "TEXTAREA") { // its text belongs to the person, but the reply of a round always shows exactly what would go out
      if ((["final","workerText"].includes(fresh.dataset.act) || fresh.hasAttribute("readonly")) && old.value !== fresh._value) old.value = fresh._value;
      return;
    }
    if (["guide-slot","map-links","chat-body"].includes(fresh.dataset.k)) return; // content owned by a nested view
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

  const store = memoryOnly ? { get: (_, fallback) => fallback, set() {} } : {
    get(k, d) { try { return JSON.parse(localStorage.getItem(`waitdeck.${k}`)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(`waitdeck.${k}`, JSON.stringify(v)); } catch { /* private window: it lasts until reload */ } },
  };
  const temp = {
    get(k) { if (memoryOnly && k !== "token" && !(liveMode && k === "liveReceipt")) return null; try { return sessionStorage.getItem(`waitdeck.${k}`); } catch { return null; } },
    set(k, v) { if (memoryOnly && k !== "token" && !(liveMode && k === "liveReceipt")) return true; try { sessionStorage.setItem(`waitdeck.${k}`, v); return true; } catch { return false; } },
    read(k) { try { return Object(JSON.parse(this.get(k) || "{}")); } catch { return {}; } },
    // What the person has written. While something cannot be kept the page says so, even if something else is kept later.
    keep(k, v) { const ok = this.set(k, JSON.stringify(v)); S.unsaved[ok ? "delete" : "add"](k); return ok; },
  };
  const demo = globalThis.WAITDECK_DEMO ?? null, opened = Date.now();
  const LANGS = globalThis.WAITDECK_LANGS;
  const S = {
    data: null, problem: null, readAt: 0, token: null,
    lang: LANGS.known(store.get("lang", null) ?? document.documentElement.dataset.lang ?? navigator.language) ?? "en", // chosen here, or the one of the person's tools, or the browser's
    filter: "all", project: "", agent: "", q: "",
    layout: null, folded: new Set(),
    map: { focus: null, project: null, folder: null, scope: null, limit: 6, history: false, expanded: new Set(),
      prepare: false, role: "review", briefs: 5, samples: {}, copied: null,
      trace: null, plan: null, leads: new Map(), criteria: new Map() },
    open: new Set(), kept: new Set(), turns: new Map(), lastOpen: null,
    drafts: new Map(), sending: new Set(), notes: new Map(), attempts: temp.read("attempts"), unsaved: new Set(),
    clients: new Map(),
    absent: new Map(), // session -> the try that the person says did not arrive
    guided: new Set(), review: new Set(), requests: new Map(),
    draftRevs: {}, // the moment of the session each draft was started on
    draftScopes: new Map(), recoveredDrafts: new Map(),
    round: null, said: temp.read("round"), // the round in progress, and what has been answered in it
    filters: false, queueOpen: false, fullQueue: false, notesOpen: false, barOpen: false,
    showClosed: false, allAdvice: false, muted: store.get("muted", {}), hand: store.get("hand", {}),
  };
  // Kept together: a draft without its moment would pass for one written to whatever the session says now.
  for (const [id, d] of Object.entries(temp.read("drafts"))) {
    if (Array.isArray(d?.recovered)) S.recoveredDrafts.set(id,d.recovered.filter(text => typeof text === "string"));
    if (!d?.text && !(d?.guided && d.review && d.text === "")) continue;
    S.drafts.set(id, str(d.text)); S.draftRevs[id] = d.rev;
    if (d.scope) S.draftScopes.set(id,d.scope);
    if (d.guided) S.guided.add(id);
    if (d.guided && d.review) S.review.add(id);
  }
  const draftScope = s => s?.chatScope ?? s?.chatKey;
  function keepDrafts() {
    const ids = new Set([...S.drafts.keys(), ...S.recoveredDrafts.keys()]);
    return temp.keep("drafts", Object.fromEntries([...ids].map(id => [id, {
      text: S.drafts.get(id), rev: S.draftRevs[id], guided: S.guided.has(id) || undefined,
      review: S.review.has(id) || undefined, scope:S.draftScopes.get(id), recovered:S.recoveredDrafts.get(id),
    }])));
  }
  // An ID can be reused under a different project. Never put the old draft
  // in the new editor. Its owner can still recover the writing by hand.
  function separateDrafts(data) {
    let changed = false, roundChanged = false;
    const recover = (id, text) => {
      if (text) S.recoveredDrafts.set(id,[...new Set([...(S.recoveredDrafts.get(id) ?? []),text])]);
    };
    for (const s of data.sessions) {
      const id = s.id, scope = draftScope(s), rec = S.said[id];
      if (rec && rec.scope !== scope && !S.round?.busy) {
        for (const {a} of unsentAnswers(rec,true)) recover(id,a);
        delete S.said[id];
        roundChanged = true;
      }
      if (!S.drafts.has(id) || S.draftScopes.get(id) === scope) continue;
      recover(id,S.drafts.get(id));
      S.drafts.delete(id); S.draftScopes.delete(id);
      delete S.draftRevs[id]; S.guided.delete(id); S.review.delete(id);
      changed = true;
    }
    if (S.round && !S.round.busy && S.round.queue.some(e => {
      const s = sessionOf(e.id);
      return s && e.scope !== draftScope(s);
    })) {
      activeGuide?.close(false);
      S.round = null;
    }
    if ((changed || roundChanged) && keepDrafts() && roundChanged) keepSaid();
  }
  let T = globalThis.WAITDECK_I18N[S.lang] ?? globalThis.WAITDECK_I18N.en;
  const use = LANGS.latest(), speak = (lang) => use(lang, (l) => {
    const changed = S.lang !== l;
    S.lang = l;
    T = globalThis.WAITDECK_I18N[l];
    if (changed) activeGuide?.translate();
    render();
  });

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
    if (needsCheck(s)) return T.stopClient.check;
    if (!r.blocked && s?.pendingSteer) return T.reason.pendingSteer;
    if (!r.blocked && s?.stopped) return T.t3Stopped;
    if (!r.blocked && s?.queueHeld) return T.queueHeld;
    const due = dueText(r), back = r.code === "cut_quota" ? s?.quota?.resetsAt : null;
    if (ms(back) > now()) return `${T.reason.cut_quota}, ${T.backAt(clock(back))}`;
    if (/^(overdue|due_)/.test(r.code)) return due ? cap(due) : T.reason[r.code];
    return (T.reason[r.code] ?? T.reason.needs_something) + (due ? `, ${due}` : "");
  }
  const waitStart = (s, r) => ms(r.since ?? s.since ?? s.lastActivityAt);
  const startOf = (x) => (x.b === "waiting" ? waitStart(x.s, x.r) : ms(x.s.since ?? x.s.lastActivityAt));

  const filtered = () => !!(S.project || S.agent || S.map.scope || str(S.q).trim());
  const inScope = (s) => (!S.project || s.project === S.project) && (!S.agent || s.harness === S.agent) && matches(s, S.q, appName(s.harness));
  const editorIds = list => new Set(list.flatMap(({s}) => [s.id, ...s.children.map(c => c.id)]));
  function view() {
    const all = arr(S.data?.sessions).filter((s) => s && s.id != null).map((raw) => {
      const s = normalise(raw), r = reading(s, S.hand), b = bucket(s, r);
      // The original question can still be in the next snapshot. A receipt belongs to
      // just that revision, never to a permission request or a waiting child.
      const how = b === "waiting" && !r.blocked && !r.byHand && s.state === "done" &&
        s.harness === "t3" && !demoMode() && told(s);
      const answered = how === "sent" || how === "queued" ? how : null;
      const resume = b === "waiting" && !answered && !!pendingWriting(recordOf(s));
      return { s, r, b: answered ? "answered" : b, answered, resume };
    }).sort(byUrgency);
    const candidates = all.filter(({ s }) => inScope(s));
    const groups = S.map.scope && WaitdeckExplorer.projects(candidates, T);
    const selected = groups && WaitdeckExplorer.scope(groups, S.map);
    const near = selected?.items ?? candidates;
    const shown = near.filter((x) => S.filter === "all" || x.b === S.filter || (S.filter === "done" && x.b === "closed") || S.kept.has(x.s.id));
    return { all, near, shown, groups, label: selected?.label };
  }

  /* ---------- Pieces of the page ---------- */

  const icon = (kind) => h(`i.key.${kind}`, { "aria-hidden": "true" });
  const button = (act, props, ...kids) => h("button", { type: "button", "data-act": act, ...props }, ...kids);
  const toApp = (s, cls = "") => { const u = appUrl(s.openUrl); return u && h("a", { href: u, target: /^http/.test(u) ? "_blank" : null, rel: "noopener noreferrer", class: cls }, T.openIn(appName(s.harness))); };

  const mode = () => !demoMode() && (S.data?.subagentsEnabled
    ? h("span.mode", {title:T.worker.risk}, T.worker.menu)
    : S.data?.repliesEnabled === false && h("span.mode", null, T.readOnly));
  // Older exports can mix bare project labels with CLI directory hashes.
  // Their label-only filter remains local to this page and is never restored.
  const keyedProjects = () => S.map.scope || S.data.sessions.every(s => s?.nav?.key) ||
    S.data.sessions.some(s => s?.harness === "t3" && s.nav?.key);
  function header(v) {
    const n = (b) => v.near.filter((x) => x.b === b).length;
    const tabs = [["waiting", n("waiting"), T.fWaiting], ["working", n("working"), T.fWorking], ["done", n("done"), T.fDone], ["all", v.near.filter((x) => x.b !== "closed").length, T.fAll]];
    const select = (act, label, any, list, value) => h("select", { "data-act": act, "aria-label": label, value, k: act }, h("option", { value: "" }, any), list.map(([id, name]) => h("option", { value: id }, name)));
    // What is chosen stays in its list even when its last session is gone, or there would be no way back to the rest.
    const agents = [...new Set([...v.all.map((x) => x.s.harness), S.agent])].filter(Boolean);
    const selected = S.map.scope ? S.map.project : S.project;
    const projects = keyedProjects() ? WaitdeckExplorer.projects(v.all, T).map(g => [g.key, g.name])
      : [...new Set(v.all.map(x => x.s.project))].filter(Boolean).sort().map(p => [p, p]);
    if (selected && !projects.some(([id]) => id === selected)) projects.push([selected, S.project || T.noMatch]);
    return h("header.top", { k: "top" },
      h("h1", null, T.appTitle, " ", mode()),
      h("div.tabs", { role: "group", "aria-label": T.filterBy }, tabs.map(([id, c, label]) =>
        button("filter", { "data-v": id, "aria-pressed": String(S.filter === id), k: id }, h("b", null, c), typeof label === "function" ? label(c) : label))),
      button("filters", { class: "only-narrow fold", "aria-expanded": String(S.filters) },
        WaitdeckGuide.words(S.lang).filter, filtered() && " •"),
      h("div.find", { class: S.filters ? "expanded" : "" },
        h("input", { type: "search", id: "q", "data-act": "search", placeholder: T.search, "aria-label": T.search, "aria-keyshortcuts": "/", autocomplete: "off", spellcheck: "false", value: S.q }),
        (projects.length > 1 || selected) && select("project", T.project, T.allProjects, projects, selected),
        (agents.length > 1 || S.agent) && select("agent", T.agent, T.allAgents, agents.map((a) => [a, appName(a)]), S.agent),
        languages()),
      filtered() && h("div.scope", { k: "scope" },
        h("span", { role: "status" }, [v.label || S.project, S.agent && appName(S.agent), str(S.q).trim(), T.destinations(v.near.length)].filter(Boolean).join(" · ")),
        button("clear", null, T.clearFilters, " ×")));
  }
  const languages = () => h("select.lang", { "data-act": "lang", "aria-label": T.language, value: S.lang, k: "lang" }, Object.entries(LANGS.names).map(([l, name]) => h("option", { value: l, lang: l }, name)));
  let first = null, exploring = false;
  const lessonAvailable = () => !memoryOnly && !!S.data?.demo && !!S.data.firstSteps && !S.round;
  const inLesson = () => lessonAvailable() && !exploring;
  // One location per tab. Keep only the explicit scope, never the branch the
  // map picked to illustrate the latest question. No thread, free text or action.
  let navigationDirty = false, savedLocation = null, navigationPause = null;
  const knownView = layout => WaitdeckExplorer.has(layout) || ["list", "team", "activity"].includes(layout);
  const knownFilters = (agent, filter) => ["", "t3", "claude", "codex"].includes(agent) && ["all", "working", "waiting", "done"].includes(filter);
  const branchId = k => typeof k === "string" && /^[\w-]{20}$/.test(k);
  const projectId = k => branchId(k) || (typeof k === "string" && /^dir:[\w-]{16}$/.test(k));
  function navigationContext() {
    const { run, repliesEnabled, terminalEnabled, startOnYes, firstSteps } = S.data;
    const instance = demo ? "preview" : (typeof run === "string" && /^[\w-]{12}$/.test(run) ? run : null);
    // Compare with the current server. None of these flags are assigned back to it.
    return instance && instance + "." + [demoMode(), firstSteps, repliesEnabled, terminalEnabled, startOnYes].map(v => +!!v).join("") +
      (S.data.subagentsEnabled ? "w" : "");
  }
  function saveLocation(value) {
    if (savedLocation === value) return;
    if (!temp.set("navigation", value)) {
      // A full store must not bring back the previous project on reload.
      temp.set("navigation", "!");
      savedLocation = null;
    } else savedLocation = value;
  }
  function rememberNavigation() {
    if (!navigationDirty || memoryOnly || S.problem || navigationPause) return;
    // Polls must not silently transfer a preference to a new server or mode.
    navigationDirty = false;
    const context = navigationContext();
    if (!context) return;
    const {scope, project, folder} = S.map;
    const key = scope ? project : null;
    const group = scope === "folder" ? folder : null;
    if (S.project || !knownView(S.layout) || !knownFilters(S.agent, S.filter) ||
        (scope && !projectId(key)) || (scope === "folder" && group !== "" && !branchId(group))) return saveLocation("!");
    saveLocation(JSON.stringify([context, S.layout, key, group, S.agent, S.filter, !!S.q.trim()]));
  }
  function validScope(project, folder, agent) {
    if (project === null && !agent) return folder === null;
    if (project === null && folder !== null) return false;
    if (project !== null && !projectId(project)) return false;
    if (folder !== null && folder !== "" && !branchId(folder)) return false;
    const names = new Set(), folders = new Set();
    let found = false;
    for (const s of S.data.sessions) {
      if (!s || (project !== null && s.nav?.key !== project)) continue;
      if (project !== null) names.add(s.nav.project);
      if (folder !== null) {
        if (s.nav.folderKey !== folder) continue;
        folders.add(s.nav.folder);
      }
      if (!agent || agent === s.harness) found = true;
    }
    return found && names.size <= 1 && folders.size <= 1;
  }
  function checkNavigation(initial) {
    if (initial) savedLocation = temp.get("navigation");
    const raw = savedLocation;
    if (!raw || (!initial && (raw === "!" || S.round || navigationPause === "stale"))) return;
    let record;
    try { record = JSON.parse(raw); } catch { /* a stale marker or damaged value */ }
    const [context, layout, project, folder, agent, filter, search] = Array.isArray(record) ? record : [];
    if (!context || context !== navigationContext() || record.length !== 7 ||
        !knownView(layout) || !knownFilters(agent, filter) ||
        typeof search !== "boolean" || !validScope(project, folder, agent)) {
      navigationPause = "stale";
      activeGuide?.close(false);
      return saveLocation("!");
    }
    if (!initial) return;
    exploring = true;
    Object.assign(S, {layout, agent, filter});
    Object.assign(S.map, {project, folder, history:null, scope: project === null ? null : folder === null ? "project" : "folder"});
    if (search) navigationPause = "search";
  }
  function navigationNotice() {
    const search = navigationPause === "search", L = T.explorer;
    return h("main.navigation-reset", { k:"navigation-reset" },
      h("h1", null, T.appTitle, " ", mode()),
      search && h("strong", null, view().label || T.allProjects),
      h("p", {role:"status"}, search ? L.searchOmitted : L.scopeLost),
      button("navReset", { class:"map-action", disabled:!!S.problem }, search ? L.continueView : T.allProjects));
  }

  function fromSampleMap() {
    if (!lessonAvailable()) return;
    const hash = location.hash;
    if (hash === "#inbox") exploring = navigationDirty = true;
    else {
      const id = new URLSearchParams(hash.slice(1)).get("question");
      if (!id || hash !== "#question=" + encodeURIComponent(id) ||
          !pending(view()).some(x => x.s.id === id && !x.r.blocked)) return;
      exploring = true;
      startRound(id);
    }
    // Keep the map in browser history. Reloading cannot repeat the navigation.
    try { history.replaceState(null, "", location.pathname + location.search); } catch { /* local file */ }
    return hash !== "#inbox";
  }
  // Only the built-in exercise can offer this shortcut. Use a typed example
  // with an older report, never a project title, URL parameter or live chat.
  const teamExample = () => lessonAvailable() && S.data.sessions.find(s =>
    s.trace?.status === "previous" && s.nav?.key && s.nav.folderKey && s.children.length);
  function lessonAction(value) {
    if (!lessonAvailable()) return;
    if (value === "team" && inLesson()) {
      const sample = teamExample();
      if (!sample || S.problem || navigationPause || worker) return;
      exitMapCard();
      exploring = navigationDirty = true;
      Object.assign(S, {layout:"map", project:"", agent:"", q:"", filter:"all"});
      Object.assign(S.map, {project:sample.nav.key, folder:sample.nav.folderKey, scope:"folder",
        trace:sample.id, plan:null, helpers:null, history:null});
      reveal(sample.id);
      chat.toggle("details");
      root.querySelector("[data-act=chatDetails]")?.focus({preventScroll:true});
      scrollTo(0,0);
    } else if (value === "all" || value === "start") {
      activeGuide?.close(false);
      exploring = value === "all";
      navigationDirty = exploring;
      if (!exploring) saveLocation("");
      render();
      root.querySelector(exploring ? ".lesson-start" : "#lesson-focus")?.focus({ preventScroll: true });
      scrollTo(0, 0);
    } else if (inLesson() && first.choose(value, T)) {
      render();
      const target = value === "help" ? first.help && ".lesson-setup h2" : value === "review" ? ".lesson-draft" :
        ["t3", "claude", "codex", "room3"].includes(value) ? null : "#lesson-focus";
      if (target) root.querySelector(target)?.focus();
    }
  }

  // The answer to "what do I do now?": one sign with the first in line, and the queue behind it.
  /** What waits behind the first one, three at most, and the way to the rest. */
  const thenList = (title, rest) => h("div.then", null, h("h3", null, title), h("ol", null, rest.slice(0, 3).map((x) =>
    h("li", { k: x.s.id }, button("reveal", { "data-id": x.s.id }, x.s.title), h("span", null, reason(x.r, x.s))))),
    rest.length > 3 && button("filter", { "data-v": "waiting", "data-go": "1" }, T.moreWaiting(rest.length - 3)));

  function sign(v) {
    if (!v.near.length) return null;
    const W = v.near.filter((x) => x.b === "waiting" && (x.r.blocked || (!S.sending.has(x.s.id) && !told(x.s)))), k = v.near.filter((x) => x.b === "working").length;
    // The local handoff settles a question, not the agent's work. Its next
    // snapshot decides whether there is anything running.
    if (!W.length) return v.near.some((x) => x.b === "waiting" || x.answered) ? null : h("section.sign.calm", { k: "sign", "aria-label": T.first }, h("div.first", null, h("div.say", null, h("h2", null, T.calm), h("p", null, k ? T.calmWorking(k) : T.calmIdle))));
    const [{ s, r }, ...rest] = W, [n, u] = figure(now() - waitStart(s, r), T), quote = !r.blocked && turnNotice(s) ? turnNotice(s) : r.quote || gist(s.lastText);
    return h("section.sign", { k: "sign", class: `l${r.level}`, "aria-label": T.first },
      h("div.first", { "data-act": "reveal", "data-id": s.id },
        h("div.since", { "aria-hidden": "true" }, h("b", null, n), h("span", null, u)),
        h("div.say", null,
          h("p.why", null, h("strong", null, reason(r, s)), h("span", null, [appName(s.harness), s.project].filter(Boolean).join(", "))),
          h("h2", null, button("reveal", { "data-id": s.id }, s.title)),
          quote && h("p.quote", null, quote),
          h("p.go", null, h("span.open", { "aria-hidden": "true" }, canReply(s) && !r.blocked ? T.replyHere : T.openCard), toApp(s), !canReply(s) && h("span", null, r.blocked ? T.answerIn(appName(s.harness)) : ""))),
        h("span.sr", null, T.waitingSince(dur(now() - waitStart(s, r), T)))),
      rest.length > 0 && thenList(T.then, rest));
  }

  function adviceText(a) {
    const e = a.evidence ?? {}, one = findAny(a.sessionIds?.[0]), app = appName(one?.harness ?? String(a.sessionIds?.[0] ?? "").split(":")[0]);
    const reset = Number.isFinite(ms(e.resetsAt)) ? T.resetsAt(clock(e.resetsAt), dur(ms(e.resetsAt) - now(), T)) : "";
    // The total for other long waits covers all projects. Omit it when the inbox is filtered.
    const others = a.code === "waiting_long" && filtered() ? 0 : e.others ?? a.others ?? 0;
    return T.adv[a.code]?.({ ...e, app, reset, file: baseName(e.path), wait: dur((e.minutes ?? 0) * MIN, T), others });
  }
  function findAny(id) {
    for (const s of arr(S.data?.sessions)) { if (s.id === id) return s; const c = arr(s.children).find((c) => c.id === id); if (c) return { ...c, harness: c.harness ?? s.harness, parent: s.id }; }
    return null;
  }
  function collisionHead(lead, file) {
    const line = `${lead}.`;
    if (!file) return [line];
    const at = line.indexOf(file);
    return at < 0 ? [line, " ", h("code.col-file", null, file)]
      : [line.slice(0, at), h("code.col-file", null, file), line.slice(at + file.length)];
  }
  function collisionRow(a, text, scope) {
    const e = a.evidence ?? {}, file = baseName(e.path), ats = arr(e.at);
    const scoped = filtered();
    if (!scope && scoped) scope = editorIds(view().near);
    const items = [];
    let outside = 0;
    arr(a.sessionIds).forEach((id, i) => {
      const editor = findAny(id), root = editor?.parent ? sessionOf(editor.parent) : editor;
      const at = ats[i], edited = Number.isFinite(ms(at)) ? T.editedAgo(ago(at)) : "";
      if (root && (!scope || scope.has(id))) {
        const rootTitle = normalise(root).title, name = str(editor.title).trim();
        const label = editor.parent && name && name !== rootTitle ? `${name} · ${rootTitle}` : rootTitle;
        const harness = editor.harness ?? root.harness;
        const meta = [harness && appName(harness), edited].filter(Boolean).join(" · ");
        items.push(button("reveal", { k: `${id}:${i}`, "data-id": root.id, class: "ed" },
          h("span.ed-name", null, label),
          meta && " ", meta && h("span.ed-meta", null, meta)));
      } else if (scoped) {
        outside++;
      } else {
        const harness = String(id).includes(":") ? String(id).split(":")[0] : "";
        const meta = [harness && appName(harness), edited].filter(Boolean).join(" · ");
        items.push(h("span.ed-gone", { k: `${id}:${i}` },
          h("span.ed-name", null, T.gone),
          meta && " ", meta && h("span.ed-meta", null, meta)));
      }
    });
    if (outside > 0) items.push(h("span.ed-out", { k: "out" }, T.otherEditors(outside)));
    return h("li.act.collision", { k: a.id },
      h("div.col-body", null,
        h("p.col-head", null, h("strong", null, ...collisionHead(text[0], file))),
        h("p.col-note", null, text[1], text[1] && " ", T.oneWriter),
        items.length > 0 && h("div.editors", null, items)),
      button("mute", { "data-id": a.id, "aria-label": T.muteLabel(text[0]) }, T.mute));
  }
  function adviceRow(a, inCard, scope) {
    const text = adviceText(a);
    if (!text) return null;
    if (a.code === "same_file") return collisionRow(a, text, scope);
    const who = arr(a.sessionIds).map((id) => {
      const s = findAny(id);
      return h("span", null, s ? button("reveal", { "data-id": s.parent ?? id }, s.title) : T.gone);
    });
    return h("li", { k: a.id, class: a.severity === "act" ? "act" : "" },
      h("p", null, h("strong", null, `${text[0]}.`), " ", text[1], text[1] && " ", !inCard && h("span.who", null, who)),
      button("mute", { "data-id": a.id, "aria-label": T.muteLabel(text[0]) }, T.mute));
  }
  function adviceList(v) {
    const list = v.near;
    const near = editorIds(list);
    const waiting = new Set(list.filter((x) => x.b === "waiting").map((x) => x.s.id));
    // The longest wait is already on the sign and in the cards, so it goes last; and it goes away if you marked it as done.
    const L = arr(S.data?.advice).filter((a) => a && T.adv[a.code]
      && (!arr(a.sessionIds).length || arr(a.sessionIds).some((id) => near.has(id)))
      && (a.code !== "waiting_long" || waiting.has(a.sessionIds?.[0])))
      .sort((a, b) => (a.code === "waiting_long") - (b.code === "waiting_long")
        || (b.code === "same_file") - (a.code === "same_file")
        || (b.severity === "act") - (a.severity === "act"));
    return { live: L.filter((a) => !isMuted(a.id)), muted: L.filter((a) => isMuted(a.id)), near };
  }
  function adviceBlock(A) {
    if (!A.live.length && !A.muted.length) return null;
    const some = S.allAdvice ? A.live : A.live.slice(0, 2), more = A.live.length - some.length;
    const hasCollision = A.live.some((a) => a.code === "same_file");
    return h("section.advice", { k: "advice", class: [S.notesOpen && "expanded", hasCollision && "has-collision"].filter(Boolean).join(" "), "aria-labelledby": "adv" },
      h("h2", { id: "adv", tabindex: "-1" }, h("span.only-wide", null, T.advice),
        button("notesOpen", { class: "only-narrow fold", "aria-expanded": String(S.notesOpen) }, T.advice, " · ", A.live.length)),
      h("ul", null, some.map((a) => adviceRow(a, false, A.near))),
      h("p.more", null,
        A.live.length > 2 && button("advice", { "aria-expanded": String(S.allAdvice), k: "more" }, S.allAdvice ? T.lessAdvice : T.moreAdvice(more)),
        A.muted.length > 0 && button("unmute", { k: "unmute" }, T.unmute(A.muted.length))));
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

  const helperStatus = c => [c.model, c.linkedPending ? T.reason.pendingSteer :
    (T.childState[c.state] ?? T.childState.unknown)(ago(c.since))].filter(Boolean).join(", ");
  const unnamedHelpers = s => h("p.agent-unnamed", null, T.subagents(s.activeHelpers), " · ", T.explorer.unnamed);
  const sharedFile = s => s.coach?.collisions?.some(key => !isMuted(key));
  // The team view uses only the inbox snapshot. A helper has no independent reply target.
  function relations({ s, r }, team) {
    const list = [], target = { "data-id": s.id, "data-rev": s.rev };
    const question = team.queue.get(s.id);
    if (question && !r.blocked && !turnNotice(s)) {
      list.push(button("teamAsk", { ...target, k: "question", class: "team-ask" },
        h("b", null, T.round.asks(question.asks.length)), h("span", { dir: "auto" }, nextPrompt(question).prompt),
        h("i", { "aria-hidden": "true" }, "→")));
    }
    if (sharedFile(s)) {
      const peers = WaitdeckCoach.peers(s, team.visible);
      const label = [WaitdeckGuide.words(S.lang).collision, ...peers].join(" · ");
      list.push(turnNotice(s) || S.sending.has(s.id) || doubtOf(s.id) || r.blocked
        ? h("p.team-file", null, label)
        : button("teamConflict", { ...target, k: "file", class: "team-file" }, label, h("i", { "aria-hidden": "true" }, "→")));
    }
    if (s.activeHelpers) list.push(unnamedHelpers(s));
    const kids = [...s.children].sort((a, b) => Number(BLOCKED.has(b.state)) - Number(BLOCKED.has(a.state)));
    if (kids.length) list.push(h("ul", { "aria-label": T.helpers }, kids.slice(0, 4).map(c =>
      h("li", { k: c.id, class: BLOCKED.has(c.state) ? "blocked" : "" }, h("b", null, c.title), h("span", null, helperStatus(c)))),
      kids.length > 4 && h("li", null, button("reveal", { "data-id": s.id }, T.moreHelpers(kids.length - 4)))));
    return list.length > 0 && h("div.relations", { k: "links" }, list);
  }
  function card(x, span, team, showFolder = false) {
    const { s, r, b } = x, open = S.open.has(s.id), slim = (b === "done" || b === "closed") && !open, w = b === "working";
    const [n, u] = figure(now() - startOf(x), T), id = `c-${s.id}`;
    const word = x.answered ? T.round.how[x.answered] : b === "waiting" ? T[`level${r.level}`] : w ? T.working : b === "unknown" ? T.unknown : T.finished;
    const said = !r.blocked && turnNotice(s) ? "" : b === "waiting" ? r.quote || gist(s.lastText) : gist(s.lastText);
    const act = w && (s.activity && T.activity[s.activity.code] ? T.activity[s.activity.code](s.activity.detail) : T.working);
    const draft = !open && str(S.drafts.get(s.id)).trim();
    const dealt = !open && b === "waiting" && !r.blocked && told(s);
    const compact = S.layout !== "activity";
    const why = b === "waiting" ? reason(r, s) : w ? turnNotice(s) ?? act : b === "unknown" ? turnNotice(s) ?? T.reason.unknown : "";
    const preview = open || team ? "" : compact && said && s.asks.length && !r.blocked && b === "waiting" ? nextPrompt(s).prompt : said;
    // On a narrow list replace only the generic label. Keep dates, permissions and delivery warnings.
    const showQuestion = preview && s.asks.length && !r.blocked && why === T.reason.question;
    const folder = showFolder && (s.nav?.folder || (s.nav?.folderKey ? T.unknown : T.explorer.loose));
    const label = folder ? s.title + " · " + [s.project, folder].filter(Boolean).join(" / ") : null;
    const meta = [slim && s.project, folder, appName(s.harness), s.model, b === "waiting" && s.asks.length > 1 && T.round.asks(s.asks.length)];
    if (!open && !slim && !compact) meta.push(...facts(s));
    return h("article.card", { k: s.id, "data-id": s.id, class: `${b} ${b === "waiting" ? `l${r.level}` : ""} ${open ? "open" : ""} ${slim ? "slim" : ""}`, "aria-labelledby": id },
      h("div.head", { "data-act": "toggle", "data-id": s.id, k: "head" },
        h("div.stub", null, h("p", null, h("b", null, n), " ", h("span", null, u)), h("em", null, word)),
        h("div.what", null,
          h("h3", null, button("toggle", { id, title: label || s.title, "aria-label": label, "data-id": s.id, "aria-expanded": String(open), "data-card": "1" }, s.title)),
          (why || preview) && h("div.summary", { class: showQuestion ? "show-question" : "" }, why && h("p.why", null, why), preview && h("p.said", {dir:"auto"}, preview)),
          w && !compact && !open && steps(s),
          h("p.meta", null, meta.filter(Boolean).map((f) => h("span", null, f)),
            S.sending.has(s.id) ? h("span", null, T.sending) : dealt && h("span", null, T.round.how[dealt]), draft && h("span.draft", null, T.draft))),
        !compact && timeline(x, span, slim)),
      team && !open && relations(x, team),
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
          h("span.asked", null, str(t.asked).trim() || T.noText)),
        on && h("div.answer", null, more ? markdown(more).map(node) : h("p", null, open ? T.noAnswerYet : T.noAnswer)));
    });
    const first = singleInbox(x), composer = controls(x);
    return h("div.detail", { k: "detail" }, h("div.inner", { class: first ? "reply-first" : "" }, asksOfCard(x),
      first && composer, details(x),
      h("section.convo", null, h("h4", null, T.conversation), convo.length ? h("ol", null, convo) : h("p", null, T.noTurns)),
      !first && composer));
  }

  function controls(x, chatView = false) {
    const {s, r, b} = x;
    const canMark = !r.blocked && b !== "working" && b !== "unknown" && b !== "closed" && !x.answered;
    return h("footer", { k: "composer", class: chatView && "chat-compose" }, leftover(s), requestReceipt(s), workerReceipt(s),
      chatView && chat.matchesLast() && asksOfCard(x,true), cardReply(x),
      h("div.acts", null,
        !chatView && !liveMode && !privateCopy && button("chatOpen", replyTarget(s), T.chat.open),
        !chatView && toApp(s), (!chatView || chat.canAct()) && canLaunch(s) && button("workerFor",replyTarget(s),T.worker.new),
        canMark && button("hand", { "data-id": s.id, "data-v": b === "waiting" ? "done" : "mine" }, b === "waiting" ? T.markDone : T.markMine)));
  }

  function details(x) {
    const {s} = x;
    const done = s.tasks.filter((t) => t.status === "completed").length, q = s.quota;
    const mine = adviceList({ near: [x] }).live.filter((a) => a.code === "same_file" || (arr(a.sessionIds).includes(s.id) && a.code !== "waiting_long"));
    const so = [...facts(s), s.compactions > 0 && T.compactions(s.compactions)].filter(Boolean);
    const quota = q && [q.usedPercent != null && T.quotaUsed(q.usedPercent), Number.isFinite(ms(q.resetsAt)) && ms(q.resetsAt) > now() && T.quotaResets(clock(q.resetsAt), dur(ms(q.resetsAt) - now(), T))].filter(Boolean).join(", ");
    return h("aside", null,
        mine.length > 0 && h("section.advice.in", { k: "adv" }, h("ul", null, mine.map((a) => adviceRow(a, true)))),
        s.tasks.length > 0 && h("section", { k: "tasks" }, h("h4", null, T.tasks(done, s.tasks.length)), h("ul.tasks", null, s.tasks.map((t) => h("li", { class: t.status }, h("i", { "aria-hidden": "true" }), h("span", null, t.text, h("span.sr", null, `, ${T.task[t.status] ?? ""}`)))))),
        (s.children.length > 0 || s.activeHelpers > 0) && h("section", { k: "kids" }, h("h4", null, T.helpers),
          s.activeHelpers > 0 && unnamedHelpers(s),
          s.children.length > 0 && h("ul.plain", null, s.children.map((c) => h("li", null, h("b", null, c.title), h("span", null, helperStatus(c)))))),
        so.length > 0 && h("section", { k: "so" }, h("h4", null, T.soFar), h("p", null, cap(so.join(", ")))),
        (s.cwd || s.branch) && h("section", { k: "where" }, h("h4", null, T.where), h("p.path", null, s.cwd, s.cwd && s.branch && ", ", s.branch && T.branch(s.branch))),
        quota && h("section", { k: "quota" }, h("h4", null, T.quota), h("p", null, quota)));
  }

  const MAX_REPLY = 20_000; // what the server takes
  // A live chat takes less, in UTF-16 units as the server counts them. No maxlength there: it would cut what is pasted.
  const liveWordsForChat = () => S.data?.live?.harness === "codex" ? { ...T.liveChat, ...T.codexLive } : T.liveChat;
  const limit = () => liveMode ? S.data.live.maxReply ?? 9900 : MAX_REPLY;
  const maxLength = () => (liveMode ? null : String(MAX_REPLY));
  const overLimit = (text) => liveMode && text.length > limit() && h("p.link-over", { k: "over", role: "alert" }, liveWordsForChat().over(text.length));
  // In the demo you can write to it too: it is only pretended, and it says so.
  const receiptOf = (s) => s?.turnReceipt === "delivered" ? "sent" : s?.turnReceipt === "queued" ? "queued" : null;
  function terminalNotice() {
    if (S.data.terminalStarted) return T.cli.started;
    if (!S.terminalDraft || S.terminalDraft.key !== S.data.terminalKey) return T.cli.busy;
    return S.terminalDraft.copied ? T.cli.paste : T.cli.manual;
  }
  function terminalStatus() {
    const draft = S.terminalDraft;
    return h("div.changed", { k: "terminal", role: "status" }, h("p", null, terminalNotice()),
      draft && draft.key === S.data.terminalKey && !draft.copied && h("textarea", { readonly: true, rows: "3", "aria-label": T.reply, value: draft.text }));
  }
  function turnNotice(s) {
    if (s?.resumeBlock === "check") return T.resumeCheck;
    if (s && S.data?.terminalId === s.id) return terminalNotice();
    if (s?.stopped) return T.t3Stopped;
    if (s?.pendingSteer) return T.reason.pendingSteer;
    if (s?.queueHeld) return T.queueHeld;
    if (s?.queued || receiptOf(s) === "queued") return T.queuedUnsent;
    return receiptOf(s) === "sent" ? T.turnSent : null;
  }
  // A local turn with an uncertain receipt is held even before the next poll.
  // An older draft must not be mistaken for an attempt on a newer question.
  function needsCheck(s) {
    if (!native(s) || S.sending.has(s.id) || receiptOf(s) || told(s) === "sent") return false;
    return s.resumeBlock === "check" || (doubtOf(s.id) === "check" && S.attempts[s.id].rev === sigOf(s));
  }
  const heldDraft = s => needsCheck(s) && S.attempts[s.id]?.rev === sigOf(s);
  function heldCopy(s) {
    return button("copyHeld", { "data-id": s.id, "data-v": S.attempts[s.id].n },
      S.copiedAttempt === S.attempts[s.id].n ? T.round.how.copied : T.round.copyOnly);
  }
  async function copyHeld({ id, v }) {
    const t = S.attempts[id];
    if (!t?.cli || t.n !== v || !t.doubt || !heldDraft(sessionOf(id))) return;
    // This is a manual fallback only. Preserve the receipt and every send guard.
    try {
      await navigator.clipboard.writeText(t.text);
      if (S.attempts[id] !== t) return;
      S.copiedAttempt = t.n;
      render();
      live.textContent = T.round.how.copied;
    } catch {
      const area = S.round ? root.querySelector(".reply2 textarea") : box(id);
      if (S.attempts[id] === t && area?.value === t.text) { area.focus(); area.select(); }
      live.textContent = T.round.copyFailed;
    }
  }
  // A helper can start waiting without changing the parent's revision.
  const requestPending = s => arr(s.children).some(c => BLOCKED.has(c.state)) ||
    (inExplorer() && (BLOCKED.has(s.state) || ["permission","input"].includes(s.urgency?.code)));
  const canReply = (s) => !requestPending(s) && S.data?.terminalId !== s.id && !receiptOf(s) && !s.stopped && !s.pendingSteer && !s.queueHeld && !(s.queued && S.attempts[s.id]?.doubt) && (demoMode() || !!S.data?.repliesEnabled) && !!s.reply && s.reply !== "none";
  const native = (s) => !liveMode && (s?.harness === "claude" || s?.harness === "codex");
  const checkResume = (s, prompt = T.resumeHere) => !native(s) || globalThis.confirm([prompt, "", appName(s.harness), s.cwd, s.nativeId, s.title].join("\n"));
  const cliHint = (s) => native(s) && !demoMode() ? T.cli[s.resumeBlock] ?? (canReply(s) ? T.cli.limited : "") : "";
  function disabledHint(s) {
    return [s?.harness === "t3" && T.entryHints.enable + " ", T.repliesOff + " ", h("code", null, "--allow-replies"), "."];
  }
  function replyHint(s, e, can) {
    if (privateCopy) return "";
    if (liveMode) return liveWordsForChat().permissions;
    if (demoMode()) return T.round.demoHint;
    if (can || cliHint(s)) return cliHint(s);
    if (e.reply && e.reply !== "none") return disabledHint(e);
    return T.round.pasteIn(appName(e.harness));
  }
  const canOpen = s => native(s) && S.data?.terminalEnabled && !S.data.terminalId && !demoMode() && !S.problem && canReply(s) && !doubtOf(s.id) && !S.sending.has(s.id);
  const canStart = (s, e, ask) => S.data.startOnYes && canOpen(s) && ask?.kind === "yesno" && isDirect(e) && singleYes(s.lastText, s.asks) &&
    !changed(e) && !str(answerOf(e, ask).text).trim() && !record(e).lost?.length && !S.drafts.get(s.id);
  const terminalButton = (s, disabled) => canOpen(s) && button("terminal", { "data-id": s.id, disabled, class: "move-alt" }, T.cli.open);
  const unknown = (s) => native(s) ? T.resumeCheck : T.sendUnknown(appName(s.harness));
  function cardReply(x) {
    // The more specific receipt replaces only the ordinary success message.
    const {s} = x;
    if (S.requests.has(s.id) && turnNotice(s) === T.turnSent && !requestPending(s) &&
      !doubtOf(s.id) && !S.drafts.get(s.id)) return null;
    const trigger = guideButton(x.s), reply = replyBox(x, trigger);
    // Keep the draft editor outside the send form, including on read-only cards.
    return [reply, reply.nodeName !== "FORM" && trigger, trigger && h("div.guide-slot", { id: `guide-${x.s.id}`, k: "guide-slot" })];
  }
  function replyBox({ s, r }, trigger) {
    if (privateCopy) return h("p.sr", null, T.readOnly);
    const app = appName(s.harness), reading = S.map.focus === s.id && !chat.canAct();
    if (S.data.terminalId === s.id) return terminalStatus();
    // A try in doubt, from here or from a round, takes the place of the draft until it is settled.
    const own = str(S.drafts.get(s.id)), t = S.attempts[s.id], text = t?.doubt ? t.text : own, busy = S.sending.has(s.id), doubt = !busy && doubtOf(s.id), note = S.notes.get(s.id);
    if (requestPending(s) && !busy && !doubt && !needsCheck(s)) {
      return h("div.where.map-blocked", {k: "request", role:"status"},
        h("p", null, [app, r.quote && s.children.some(c => c.title === r.quote) && r.quote, reason(r, s)].filter(Boolean).join(" · ")),
        h("p", null, T.explorer.checkInApp),
        text && h("textarea", {readonly:true, "aria-label":T.draft, value:text}));
    }
    if (turnNotice(s) && !canReply(s) && !(doubt && heldDraft(s))) {
      return h("div.where", { k: "held" }, h("p", null, turnNotice(s)),
        doubt && t.rev !== sigOf(s) && h("p", null, T.round.older),
        text && h("textarea", { readonly: true, "aria-label": T.reply, value: text }));
    }
    if (!canReply(s) && !(native(s) && (text || busy || note))) return h("div.where", { k: "no" },
      h("p", null, doubt ? unknown(s) : s.reply && s.reply !== "none" ? disabledHint(s) : cliHint(s) || T.answerThere(app)),
      text && h("textarea", { readonly: true, "aria-label": T.draft, value: text }));
    const ask = asksForHelper(s, text), unavailable = !doubt && ask && !idleParent(s);
    const older = !doubt && own && S.draftRevs[s.id] !== sigOf(s);
    const repeat = older && S.map.focus === s.id && chat.repeats(s.id,own);
    const hint = note ? (repeat && note.text === T.sendChanged ? "" : note.text) : unavailable ? T.explorer.noneReady : doubt ? unknown(s) : !canReply(s) ? cliHint(s) || T.answerThere(app) : text.length >= MAX_REPLY ? T.tooLong : BLOCKED.has(s.state) && s.state === "waiting_permission" ? T.permissionElsewhere(app) : s.queued ? T.queuedUnsent : cliHint(s);
    return h("form.reply", { "data-act": "send", "data-id": s.id, k: "reply" },
      older && h("p.review-note", { k: "older", role: "status" }, repeat ? T.chat.repeated : T.round.older),
      h("textarea", { k: text === own ? "own:" + (draftScope(s) || "") : `try:${t.n}`, "data-act": "draft", "data-id": s.id, rows: "2", maxlength: String(MAX_REPLY), "aria-label": `${T.reply}: ${s.title}`, placeholder: s.reply === "queued" || s.state === "working" ? T.replyQueued : T.replyNow, readonly: busy || !!doubt, value: text }),
      h("div.reply-tools", null, reviewButton(s), trigger, h("p", { role: "status", class: note?.bad ? "bad" : "" }, hint,
        !note && !text && !s.queued && /^cut/.test(r.code) && button("continue", { "data-id": s.id }, T.putContinue)),
        doubt && [button("cardArrived", { "data-id": s.id }, T.round.arrived), needsCheck(s) ? heldCopy(s) : button("cardAbsent", { "data-id": s.id }, T.round.absent)],
        terminalButton(s, !text.trim()),
        canReply(s) && doubt !== "check" && h("button.send", { type: "submit", disabled: reading || busy || unavailable || !text.trim() }, busy ? T.sending : doubt ? (t.requireIdle ? T.stopClient.check : T.round.askAgain) : ask ? T.explorer.ask : native(s) && !demoMode() ? T.round.sendTo(app) : T.send)),
      S.review.has(s.id) && !!text && !unavailable && !doubt && !busy && h("p.review-note", { role: "status" }, ask ? T.explorer.beforeAsk : T.review.draft));
  }

  // What was written in a round about questions that are no longer asked: without a round to show it, it is here.
  function unsentAnswers(rec, includeCurrent) {
    const lost = arr(rec?.lost).filter(pair => str(pair?.a).trim());
    if (!rec || !includeCurrent) return lost;
    for (const q of arr(rec.asks)) {
      if (!q?.id || !rec.a?.[q.id] || usedUp(rec, q)) continue;
      const a = answerText(q, rec.a[q.id], rec.lang);
      if (a) lost.push({ q: q.text, a });
    }
    if (rec.text && rec.text !== rec.spent && !DONE.has(rec.how)) lost.push({ q: T.round.yourReply, a: rec.text });
    return lost;
  }
  function leftover(s) {
    const lost = unsentAnswers(S.said[s.id], !s.asks.length || recordOf(s)?.cardHow || receiptOf(s));
    return lost.length > 0 && lostList(lost, s.id);
  }

  // Only material already kept by this tab and only for an adapter still selected.
  // Missing threads have no destination. No form, action, thread identifier or automatic clipboard access.
  function missingDrafts(v) {
    S.missing = null;
    if (memoryOnly || demoMode() || filtered() || S.filter !== "all") return null;
    const present = new Set(v.all.map(x => x.s.id)), enabled = new Set(arr(S.data.adapters).map(a => a.id));
    const ids = new Set([...S.drafts.keys(), ...Object.keys(S.said), ...Object.keys(S.attempts)]);
    const rows = [];
    for (const [id, texts] of S.recoveredDrafts) {
      const harness = id.split(":")[0];
      if (enabled.has(harness) && texts.length) rows.push({id,harness,texts});
    }
    for (const id of ids) {
      const harness = id.split(":")[0];
      if (present.has(id) || !enabled.has(harness) || S.sending.has(id)) continue;
      const rec = S.said[id], t = S.attempts[id], texts = new Set();
      const add = text => { if (str(text).trim()) texts.add(text); };
      add(S.drafts.get(id));
      if (t?.doubt) add(t.text);
      for (const pair of unsentAnswers(rec, true)) add(pair.a);
      if (texts.size) rows.push({ id, harness, check: !!t?.doubt, texts });
    }
    if (!rows.length) return null;
    const key = JSON.stringify(rows.map(x => x.id));
    const expanded = S.recovery === key;
    S.missing = key;
    return h("section.recovery", { k: "recovery" },
      button("recovery", { "aria-expanded": String(expanded) }, T.recovery[0], " · ", rows.length),
      expanded && [h("p", null, T.recovery[1]), rows.map(({ harness, texts, check }, i) => {
        const label = (i + 1) + " · " + appName(harness);
        return h("div", { k: "row" + i }, h("b", null, label), check && h("p", null, T.sendUnknown(appName(harness))),
          [...texts].map((value, j) => h("textarea", { k: "text" + j, readonly: true, autocomplete: "off", "aria-label": label + " · " + (j + 1), value })));
      })]);
  }

  // A single, explainable next step. It can only navigate, never answer a prompt or grant a permission.
  function attention(v) {
    const active = v.shown.filter(x => !x.s.closed && !S.sending.has(x.s.id));
    const check = active.find(({ s }) => needsCheck(s) || (doubtOf(s.id) && !receiptOf(s)));
    if (check) return { s: check.s, kind: "check", label: T.stopClient.check };
    const blocked = active.find(x => x.r.blocked);
    if (blocked) return { s: blocked.s, kind: "block", label: reason(blocked.r, blocked.s) };
    const conflict = active.find(({ s }) => !turnNotice(s) && sharedFile(s));
    if (conflict) {
      const peers = WaitdeckCoach.peers(conflict.s, active.map(x => x.s));
      return { s: conflict.s, kind: "file", label: WaitdeckGuide.words(S.lang).collision, peers };
    }
    // A card draft is separate from the answers composed in a round.
    const card = active.find(({ s }) => str(S.drafts.get(s.id)).trim());
    if (card && !active.some(x => x.b === "waiting" && x.r.level === 3 && !handled(x.s))) {
      return { s: card.s, kind: "draft", label: S.draftRevs[card.s.id] === sigOf(card.s) ? T.draft : T.round.older };
    }
    return null;
  }
  function priority(item) {
    if (!item) return null;
    const { s, kind, label, peers } = item;
    return h("section.priority", { k: "priority", "aria-label": T.first },
      button(kind === "block" ? "reveal" : "priority", { k: s.id, "data-id": s.id, "data-v": kind, "data-rev": s.rev },
        h("span", null, label), h("b", null, [s.title, ...arr(peers)].join(" · ")),
        h("i", { "aria-hidden": "true" }, "→")));
  }
  function inspectPriority(d) {
    const item = attention(view());
    if (!item || item.s.id !== d.id || item.s.rev !== d.rev || item.kind !== d.v || S.round) return;
    if (d.v === "file") return inspectConflict(d);
    reveal(d.id);
    if (d.v === "draft" || d.v === "check") {
      const area = box(d.id) ?? cardEl(d.id)?.querySelector(".where textarea");
      area?.focus({ preventScroll: true });
      area?.scrollIntoView({ block: "center", behavior: glide() });
    }
  }
  function inspectConflict(d) {
    const x = view().shown.find(x => x.s.id === d.id && x.s.rev === d.rev);
    if (!x || S.round || !sharedFile(x.s)) return;
    reveal(d.id);
    const trigger = cardEl(d.id)?.querySelector(".guide-trigger");
    if (trigger && !trigger.disabled && activeGuide?.id !== d.id) openGuide(d.id, trigger);
  }
  function board(v, span) {
    const notices = adviceList(v);
    const ahead = attention(v), Q = pending(v);
    const timeline = S.layout === "activity";
    const team = S.layout === "team" ? { visible: v.shown.map(x => x.s), queue: new Map(Q.map(({ s }) => [s.id, s])) } : null;
    const cards = deck(v, span, team);
    const layout = (value, label) => button("layout", { "data-v": value, "aria-pressed": String(S.layout === value) }, label);
    return h("div.workbench", { k: "workbench" },
      h("div.overview", { k: "overview" },
        Q.length ? invitation(v, Q, ahead) : [ahead?.kind !== "block" && priority(ahead), sign(v)], adviceBlock(notices)),
      h("div.board", { k: "board" },
        h("div.layouts", { role: "group", "aria-label": T.inbox.view },
          h("div.layout-main", null, layout("map", T.explorer.map), layout("questions", T.explorer.questions),
            layout("agents", T.explorer.agents), layout("list", T.inbox.threads)),
          layout("team", T.team), layout("activity", T.inbox.activity),
          notices.live.length > 0 && button("showAdvice", { class: "only-wide", "aria-controls": "adv" }, T.advice, " · ", notices.live.length),
          (notices.live.length || notices.muted.length) > 0 && button("notesOpen", { class: "only-narrow fold", "aria-controls": "adv", "aria-expanded": String(S.notesOpen) }, T.advice, " · ", notices.live.length)),
        h("main.deck", { k: "deck", class: timeline ? "activity" : team ? "threads team" : "threads", style: { "--grid": grid(span) } },
          cards.length ? [timeline && ruler(span), cards] : h("p.nomatch", { k: "nomatch", role: "status" }, T.noMatch, " ", !(S.q || S.agent || S.project) && button("clear", null, T.clearFilters))),
        h("footer.foot", { k: "foot" },
          timeline && h("p.legend", null, h("span", null, icon("worked"), T.keyWorked), h("span", null, icon("working"), T.keyWorking), h("span", null, icon("wait"), T.keyWaiting), h("span", null, icon("cut"), T.keyCut)),
          h("p.shortcuts", null, [Q.length > 0 && ["a", T.round.keyStart], ["j k", T.keyMove], ["Enter", T.keyOpen], ["r", T.keyReply], ["Esc", T.keyEsc], ["/", T.keySearch]].filter(Boolean).map(([k, t]) => h("span", null, h("kbd", null, k), " ", t))))));
  }

  function deck(v, span, team) {
    // Keep the folder cue when a filter leaves just one of two identically named threads.
    const key = s => JSON.stringify([s.project, fold(s.title)]), folders = new Map();
    for (const {s} of v.all) {
      const name = key(s);
      if (!folders.has(name)) folders.set(name, new Set());
      folders.get(name).add(s.nav?.folderKey || "");
    }
    const row = (x, group) => card(x, span, group, folders.get(key(x.s)).size > 1);
    const out = [], live = v.shown.filter((x) => ["waiting", "working", "answered", "unknown"].includes(x.b)), groups = new Map();
    const rank = { waiting: 0, working: 1, answered: 2, unknown: 3 };
    for (const x of [...live].sort((a, b) => rank[a.b] - rank[b.b])) groups.has(x.s.project) ? groups.get(x.s.project).push(x) : groups.set(x.s.project, [x]);
    for (const [p, xs] of groups) {
      const c = (b) => xs.filter((x) => x.b === b).length;
      const expanded = !S.folded.has(p || "");
      out.push(h("h2.group", { k: `g:${p}` },
        button("foldProject", { "data-id": p || "", "aria-expanded": String(expanded) }, p || T.noProject,
          h("span", null, T.projectCount(c("waiting"), c("working"))))));
      if (expanded) out.push(...xs.map((x) => row(x, team)));
    }
    const recent = (a, b) => (ms(b.s.since) || 0) - (ms(a.s.since) || 0);
    const done = v.shown.filter((x) => x.b === "done").sort(recent), closed = v.shown.filter((x) => x.b === "closed").sort(recent);
    if (done.length) out.push(h("h2.group", { k: "done" }, T.finishedTitle, h("span", null, T.finishedNote)), ...done.map((x) => row(x)));
    if (closed.length) {
      const forced = !!S.q || S.showClosed;
      out.push(S.q ? h("h2.group", { k: "closed" }, T.closedTitle) : h("p.closed", { k: "closed" }, button("closed", { "aria-expanded": String(S.showClosed) }, S.showClosed ? T.hideClosed : T.showClosed(closed.length))));
      out.push(...closed.filter((x) => forced || S.open.has(x.s.id)).map((x) => row(x)));
    }
    return out;
  }

  function bottom(v) {
    const W = v.near.filter((x) => x.b === "working");
    return W.length > 0 && h("nav.bar", { k: "bar", class: S.barOpen ? "expanded" : "", "aria-label": T.workingNow(W.length) },
      h("b", null, h("span.only-wide", null, T.workingNow(W.length)), button("barOpen", { class: "only-narrow fold", "aria-expanded": String(S.barOpen) }, T.workingNow(W.length))), h("ul", null, W.map(({ s }) => h("li", { k: s.id }, button("reveal", { "data-id": s.id }, h("span.name", null, s.title), h("span", null, [ago(s.since), s.activity && T.activity[s.activity.code]?.(s.activity.detail)].filter(Boolean).join(", ")))))));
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
    if (found.length) return message("none", T.noSessionsTitle, h("p", null, T.noSessions(found.map((a) => a.name).join(", "))), languages());
    return message("none", T.emptyTitle, h("p", null, T.emptyLooked), h("ul", null, A.map((a) => h("li", null, h("b", null, a.name), " ", h("span", null, a.detail || T.notFound)))), h("p", null, T.emptyHint), languages());
  }
  function adapterErrors() {
    const E = arr(S.data.adapters).filter((a) => a.error);
    return E.length > 0 && h("ul.errors", { k: "errors", role: "status" }, E.map((a) => h("li", { k: a.id }, (T.adapterError[a.error] ?? T.adapterError.other)(a.name), E.length < S.data.adapters.length && ` ${T.othersFine}`)));
  }

  /* ---------- The round: every question of every agent, one at a time ---------- */

  const { composeReply, answerText, langOf, singleYes, splitOptions, splitLead } = globalThis.WaitdeckReply;
  const demoMode = () => !!(demo || S.data?.demo);
  // Names the exact answer the questions came from: if it changes, what was written is not sent blindly. The server works it out and checks it again.
  const sigOf = (s) => str(s.rev);
  const recordOf = (s) => { const r = S.said[s.id]; return r?.sig === sigOf(s) ? r : null; };
  // A demo starts again on every visit, but what was written in it is not lost.
  const keepSaid = () => temp.keep("round", demoMode() ? Object.fromEntries(Object.entries(S.said).map(([id, { how, ...rec }]) => [id, rec])) : S.said);
  // What was copied is used up question by question; a turn sent or queued is done with as a whole.
  const openAsks = (s) => (s.all ?? s.asks).filter((q) => !recordOf(s)?.a[q.id]?.used);
  // How the turn on screen was dealt with, or null while something in it is still to be answered.
  function handled(s) {
    if (receiptOf(s)) return receiptOf(s);
    const rec = recordOf(s);
    if (!rec) return null;
    if (rec.cardHow) return rec.cardHow;
    if (rec.how && rec.how !== "copied") return rec.how;
    const n = openAsks(s).length;
    return n === (s.all ?? s.asks).length ? rec.how ?? null : n ? null : "copied";
  }
  const told = (s) => { const how = handled(s); return DONE.has(how) ? how : null; };
  function pending(v, first) {
    const skip = (s) => {
      const how = handled(s);
      return S.sending.has(s.id) || (!!how && (s.id !== first || how === "sent" || how === "queued"));
    };
    return roundOf(v.near, { first, skip }).map((x) => ({ ...x, s: { ...x.s, all: x.s.asks, asks: openAsks(x.s) } }));
  }
  const inExplorer = () => WaitdeckExplorer.has(S.layout) && !liveMode && !privateCopy;
  const uncertain = s => needsCheck(s) || (doubtOf(s.id) && !receiptOf(s));
  const browseQueue = (v, first) => pending(v, first).filter(({s, r}) =>
    !r.blocked && !turnNotice(s) && !s.closed && !s.parentId && !uncertain(s));
  const countAsks = (list) => list.reduce((n, x) => n + (x.s ?? x).asks.length, 0);

  // The language to answer in. A long answer reaches the page cut to its start, which may be all code: its questions were read whole.
  const spokenIn = (s) => langOf(s.lastText) ?? langOf(arr(s.asks).flatMap((q) => [q.text, ...q.options.map((o) => o.text)]).join("\n"));
  function strip({ s, r }) {
    return { id: s.id, scope: draftScope(s), sig: sigOf(s), asks: openAsks(s), all: s.all ?? s.asks, text: s.lastText, lang: spokenIn(s), title: s.title, project: WaitdeckExplorer.path(s), branch: s.branch, harness: s.harness, reply: s.reply, openUrl: s.openUrl, due: r.due, since: s.since, how: null };
  }
  const liveOf = (e) => view().near.find((x) => x.s.id === e.id);
  // null | "gone" | "working" | "new" | "moved"
  function changed(e) {
    const x = liveOf(e), s = x?.s;
    if (!s || x.b === "closed") return "gone";
    if (receiptOf(s) || requestPending(s)) return "moved";
    if (sigOf(s) === e.sig) return null;
    return s.state === "working" ? "working" : s.asks.length ? "new" : "moved";
  }
  const DONE = new Set(["sent", "queued", "demo", "copied"]); // what was written has served its purpose
  // A question skipped, or left without confirming, was not in the reply: what was written in it is still the person's.
  const usedUp = (rec, q) => { const a = rec.a[q.id]; return !!a?.used || (DONE.has(rec.how) && (!a || (a.ok && !a.skip))); };
  // If the agent has written again, the same question may mean something else now: what was written is kept, but it has to be confirmed again.
  function record(e) {
    const old = S.said[e.id], rec = { scope:e.scope, sig: e.sig, a: {}, asks: e.all ?? e.asks, lang: e.lang };
    if (old?.sig === e.sig) return old;
    const lost = [...arr(old?.lost)];
    if (old) {
      for (const ask of e.asks) if (old.a[ask.id] && !usedUp(old, ask)) { rec.a[ask.id] = { ...old.a[ask.id], ok: false }; delete rec.a[ask.id].skip; }
      if (old.text != null && !DONE.has(old.how)) Object.assign(rec, { text: old.text, base: "" });
      // Its question is gone, but what was written about it is still the person's.
      lost.push(...arr(old.asks).filter((q) => !usedUp(old, q) && !e.asks.some((ask) => ask.id === q.id)).map((q) => ({ q: q.text, a: answerText(q, old.a[q.id], old.lang) })).filter((x) => x.a));
    }
    if (lost.length) rec.lost = lost; // until the person discards it
    return (S.said[e.id] = rec);
  }
  const answerOf = (e, ask) => (record(e).a[ask.id] ??= {});
  const complete = (ask, a, lang) => a?.ok && !a.skip && answerText(ask, a, lang) ? a : null;
  const answered = (e, ask) => complete(ask, answerOf(e, ask), e.lang);
  const anyAnswered = (e) => e.asks.some((ask) => answered(e, ask));
  const madeText = (e) => composeReply((e.all ?? e.asks).map((ask) => ({ ask, answer: e.asks.some((q) => q.id === ask.id) ? answered(e, ask) : null })), e.lang ?? S.lang);
  // The answers behind a text edited by hand, whatever the language of the page.
  const baseOf = (e) => JSON.stringify(e.asks.map((ask) => { const a = answered(e, ask); return a && [ask.id, a.option, a.yes, a.done, a.text]; }));
  const olderTry = (e) => { const t = S.attempts[e.id]; return !!t && t.rev !== e.sig; }; // it answered something from before
  const doubtIn = (e) => (S.round?.busy ? null : doubtOf(e.id));
  const written = (e) => e.asks.some((ask) => !!answerText(ask, record(e).a[ask.id], e.lang));
  function finalText(e) {
    const sent = S.attempts[e.id];
    return sent?.doubt ? sent.text : ownText(e); // it may be there already: neither the text nor its number changes until that is known
  }
  function ownText(e) {
    const rec = record(e);
    return rec.text != null && rec.base === baseOf(e) ? rec.text : madeText(e); // what you edited by hand lasts until you change an answer
  }
  const OVER = new Set(["sending", "sent", "queued", "demo", "gone"]); // nothing left to go back to
  // The agent has moved on: its reply can be taken by hand, but no longer sent. Unless a try is in doubt, which can still be asked about.
  const onlyCopy = (e) => privateCopy || (!S.round.busy && !!changed(e) && !doubtIn(e));
  // A try in doubt that can no longer be asked about: only the person can tell whether it arrived.
  // Stop or a queue may remove the very words that matched the search. Check
  // holds by ID, but keep navigation and positive actions within the filter.
  const holdFor = (e) => turnNotice(sessionOf(e.id));
  const onlyTold = (e) => {
    const doubt = doubtIn(e), s = liveOf(e)?.s;
    return !!holdFor(e) || (!!doubt && (doubt === "check" || !s || !canReply(s)));
  };
  // Single-question agents need no intermediate preview screen: the question card sends or copies directly.
  // An existing hand-edited message must still be reviewed: it may differ from the pick.
  const isDirect = (e) => !!e && (e.all ?? e.asks).length === 1 && record(e).text == null && !doubtIn(e) && !onlyTold(e);
  const here = () => { const R = S.round, e = R?.queue[R.at]; return { R, e, ask: e?.asks[R.pos] }; };

  const roundQueue = (v, first) => inExplorer() ? browseQueue(v, first).filter(x => !S.map.focus || x.s.id === S.map.focus)
    : pending(v, first).filter(x => !liveMode || x.s.id === L.selected);
  function startRound(first) {
    if (inExplorer() && S.map.focus && !chat.canAnswer()) return;
    if (inExplorer() && S.map.focus) first = S.map.focus;
    const v = view(), again = v.near.find((x) => x.s.id === first)?.s;
    // Answering again a turn that was copied in full is asked for by hand: everything in it opens once more.
    if (again && handled(again) === "copied") for (const a of Object.values(recordOf(again).a)) delete a.used;
    const list = roundQueue(v, first);
    if (inExplorer() && first && list[0]?.s.id !== first) return;
    if (!list.length) return;
    for (const { s } of list) {
      const rec = recordOf(s);
      if (!rec) continue;
      delete rec.how;
      // A text written by hand that was copied does not come back over what is left.
      if (rec.text != null && rec.text === rec.spent && Object.values(rec.a).some((a) => a.used)) { delete rec.text; delete rec.base; }
      for (const a of Object.values(rec.a)) delete a.skip; // a new round asks again what was skipped
    }
    S.round = { queue: list.map(strip), at: 0, pos: 0, threads: false, full: memoryOnly, note: null, hint: "", busy: null, from: first ?? null };
    goTo(0, resumeAt(S.round.queue[0]));
  }
  // The list and the round must agree even after going back and clearing a confirmed choice.
  function pendingIndex(asks, rec, reopening = false) {
    const i = asks.findIndex(q => (reopening || !rec?.a[q.id]?.skip) && !complete(q, rec?.a[q.id], rec?.lang));
    if (i >= 0) return i;
    return asks.some(q => complete(q, rec?.a[q.id], rec?.lang)) ? asks.length : 0;
  }
  function nextPrompt(s) {
    if (needsCheck(s) || doubtOf(s.id)) return { prompt: T.stopClient.check };
    const asks = s.all ? s.asks : openAsks(s);
    const ask = asks[pendingIndex(asks, recordOf(s), true)];
    return { ask, prompt: ask ? splitLead(ask, asks).point : T.round.yourReply };
  }
  function resumeAt(e) {
    if (doubtOf(e.id)) return e.asks.length; // first, what became of the last one
    if (isDirect(e)) return 0;
    return pendingIndex(e.asks, record(e));
  }
  function goTo(at, pos, note = null) {
    const R = S.round, e = R.queue[at];
    activeGuide?.close(false);
    R.threads = false;
    if (at !== R.at) R.full = false;
    if (e && !OVER.has(e.how) && e.how !== "copied") e.how = null;
    Object.assign(R, { at, pos, note, hint: "", shown: Date.now() });
    render();
    if (note) live.textContent = note.text;
    root.querySelector(".track .here")?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    scrollTo({ top: 0, behavior: "instant" });
    if (R.full) alignMessage();
    focusRound();
  }
  function focusRound() {
    const { ask } = here(), area = (ask?.kind === "open" || ask?.kind === "todo") && !matchMedia("(pointer: coarse)").matches && root.querySelector(".q textarea");
    (area || document.getElementById("rq"))?.focus({ preventScroll: true });
    if (area) area.selectionStart = area.value.length;
  }
  function nextAgent(note) {
    const R = S.round;
    // A jump can leave unfinished agents on either side. Visit each at most once.
    for (let step = 1; step <= R.queue.length; step++) {
      const i = (R.at + step) % R.queue.length, e = R.queue[i];
      if (e.how) continue;
      const c = changed(e);
      if (c && !written(e) && !record(e).lost) {
        if (c !== "new") { e.how = "gone"; continue; }
        R.queue[i] = strip(liveOf(e)); // nothing written yet: just ask what it asks now
      }
      return goTo(i, resumeAt(R.queue[i]), note);
    }
    goTo(R.queue.length, 0, note);
  }
  function forward() {
    const { R, e } = here();
    if (R.pos + 1 < e.asks.length) goTo(R.at, R.pos + 1);
    else if (anyAnswered(e)) goTo(R.at, e.asks.length);
    else { e.how = "skipped"; nextAgent(); }
  }
  const before = () => { const { R } = here(); return R.pos > 0 && R.queue[R.at] ? R.at : R.queue.findLastIndex((e, i) => i < R.at && !OVER.has(e.how)); };
  function back() {
    const { R } = here(), at = before();
    if (R.busy || at < 0) return;
    const target = R.queue[at];
    const pos = at === R.at ? R.pos - 1 : isDirect(target) ? 0 : anyAnswered(target) ? target.asks.length : target.asks.length - 1;
    goTo(at, pos);
  }
  function say(text) { S.round.hint = text; render(); live.textContent = text; }
  // Editing after Back reopens this batch only. Earlier copies in the same turn stay used.
  function reopenCopy(e) {
    if (e.how !== "copied") return;
    const rec = record(e);
    e.how = null;
    delete rec.how;
    delete rec.spent;
    for (const q of e.asks) delete answerOf(e, q).used;
  }
  function choose(v) {
    const { R, e, ask } = here();
    if (!ask || R.busy) return;
    reopenCopy(e);
    const a = answerOf(e, ask), k = { choice: "option", yesno: "yes", todo: "done" }[ask.kind], to = ask.kind === "choice" ? Number(v) : v === "yes" || v === "done";
    if (a[k] === to) delete a[k]; else a[k] = to;
    delete a.skip; R.hint = "";
    keepSaid(); render();
  }
  function confirm() {
    const { R, e, ask } = here();
    if (!ask || R.busy) return;
    const a = answerOf(e, ask);
    if (!answerText(ask, a, e.lang)) return say(T.round.nothing);
    a.ok = true; delete a.skip;
    keepSaid(); forward();
  }
  function skip() {
    const { R, e, ask } = here();
    if (!ask || R.busy) return;
    reopenCopy(e);
    Object.assign(answerOf(e, ask), { skip: true, ok: false }); // what was written stays, in case you come back
    keepSaid(); forward();
  }
  function leave() {
    const { R } = here();
    if (!R || R.busy === "send") return;
    activeGuide?.close(false);
    S.round = null;
    render();
    const card = R.from && cardEl(R.from);
    if (card) {
      const target = liveMode ? card.querySelector("[data-act=round]") ?? box(R.from) : headOf(R.from);
      target?.focus({ preventScroll: true });
      card.scrollIntoView({ block: "start", behavior: "instant" });
      return;
    }
    scrollTo({ top: 0, behavior: "instant" });
    root.querySelector(".sign button")?.focus({ preventScroll: true });
  }
  function finish(e, how, text) {
    e.how = record(e).how = how;
    if (how === "copied") {
      for (const ask of e.asks) { const a = answered(e, ask); if (a) a.used = true; }
      record(e).spent = record(e).text;
    }
    keepSaid(); nextAgent({ text });
  }
  // A try in doubt that is not what this round has written: from an earlier question, or from the box of the card.
  const apart = (e) => !!S.attempts[e.id]?.doubt && (olderTry(e) || (written(e) && finalText(e) !== ownText(e)));
  // It did arrive. If it was another one, what the agent asks now is still to be answered.
  function settled(e, how, other, t) {
    clearDraft(e.id, t);
    if (!other) return finish(e, how, how === "queued" ? T.round.queuedTo(e.title) : T.round.sentTo(e.title));
    goTo(S.round.at, resumeAt(e), { text: T.round.olderSent(e.title) });
  }
  // The second half of a double click, or of a double tap, lands on a screen nobody has read yet.
  const unread = () => Date.now() - S.round.shown < 400;

  // The only place where a round sends anything, from the explicit send button (or Ctrl+Enter).
  async function deliver() {
    const { R, e, ask } = here();
    if (!e || R.busy || unread() || S.sending.has(e.id) || onlyTold(e)) return;
    if (ask) {
      if (!isDirect(e)) return;
      const a = answerOf(e, ask);
      if (!answerText(ask, a, e.lang)) return say(T.round.nothing);
      a.ok = true; delete a.skip;
      keepSaid();
    }
    // A try in doubt can be asked again even if the agent has moved on: the server answers what became of it, or turns it away.
    const s = liveOf(e)?.s, doubt = doubtOf(e.id), other = apart(e), t = doubt && S.attempts[e.id];
    if (!s || (changed(e) && !doubt) || doubt === "check") return;
    if (!canReply(s)) return doubt ? undefined : copyReply(true);
    const text = finalText(e), app = appName(e.harness);
    if (!text.trim()) return say(T.round.emptyReply);
    if (text.length > limit()) return say(liveMode ? liveWordsForChat().over(text.length) : T.tooLong);
    if (demoMode()) return finish(e, "demo", T.round.demoSent);
    if (liveMode) return liveAction({ id: s.id, rev: e.sig, run: S.data.run }, "text", text);
    if (!checkResume(s)) return;
    const run = S.data.run;
    R.busy = "send"; R.hint = ""; keepSaid(); render();
    await load(); // a last look, so that it does not go out on top of something the agent has just said
    let got = "";
    const current = sessionOf(e.id);
    if (!S.problem && S.data.run === run && current && canReply(current) && (doubt ? doubtOf(e.id) === "retry" : !changed(e))) {
      if (native(s)) return sendCli(R, e, s, text);
      got = await post(e.id, text, e.sig, true);
    }
    if (got === "changed") await load(); // so that the page shows what it says now
    R.busy = null;
    if (got === "sent" || got === "queued") { settled(e, got, other, t); load(); return; }
    if (ask && (doubtOf(e.id) || changed(e))) R.pos = e.asks.length;
    say(doubtOf(e.id) && got !== "token" && got !== "forbidden" ? unknown(e) : got && got !== "changed" ? sendTrouble(got, app) : S.problem ? T.sendFailed : T.round.changedNow);
    document.getElementById("rq")?.focus({ preventScroll: true }); // never back on the button: an Enter still held down would press it
  }
  async function sendCli(R, e, s, text) {
    // Waiting for a CLI receipt can take an entire turn. Only this session stays busy.
    S.sending.add(e.id);
    S.notes.delete(e.id);
    const receipt = post(e.id, text, e.sig, true);
    R.busy = null;
    e.how = "sending";
    const note = { text: e.title + " · " + T.sending };
    nextAgent(note);
    const got = await receipt;
    S.sending.delete(e.id);
    const ok = got === "sent" || got === "queued";
    e.how = ok ? got : doubtOf(e.id) ? "unknown" : "left";
    if (ok && S.said[e.id]?.sig === e.sig) {
      S.said[e.id].how = got;
      keepSaid();
    }
    const message = ok ? (got === "queued" ? T.round.queuedTo(e.title) : T.round.sentTo(e.title)) : e.title + " · " + (doubtOf(e.id) ? unknown(s) : sendTrouble(got, appName(s.harness)));
    if (R.note === note) R.note = { text: message };
    if (!ok) S.notes.set(e.id, { bad: true, text: message });
    render();
    if (ok || got === "changed") load();
  }
  async function copyReply(open) {
    const { R, e, ask } = here();
    if (!e || R.busy || unread() || onlyTold(e)) return;
    if (ask) {
      if (!isDirect(e)) return;
      const a = answerOf(e, ask);
      if (!answerText(ask, a, e.lang)) return say(T.round.nothing);
      a.ok = true; delete a.skip;
      keepSaid();
    }
    const text = finalText(e);
    if (!text.trim()) return say(T.round.emptyReply);
    let ok = false;
    R.busy = "copy"; render();
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      if (S.round !== R) return;
      // The direct textarea holds only the note. Select the complete reply, also for manual Ctrl+C.
      if (ask) { R.pos = e.asks.length; render(); }
      const area = root.querySelector(".reply2 textarea");
      if (area && area.value === text) {
        area.focus(); area.select();
        try { ok = document.execCommand("copy"); } catch { /* told below */ }
      }
    }
    R.busy = null;
    if (S.round !== R) return;
    if (!ok) return say(T.round.copyFailed);
    const url = open && appUrl(e.openUrl);
    if (url) h("a", { href: url, target: /^http/.test(url) ? "_blank" : null, rel: "noopener noreferrer" }).click();
    finish(e, "copied", T.round.copiedFor(appName(e.harness)));
  }
  function resync() {
    const { R, e } = here(), x = liveOf(e);
    if (R.busy || !x?.s.asks.length || requestPending(x.s)) return;
    const fresh = (R.queue[R.at] = strip(x));
    record(fresh); keepSaid(); goTo(R.at, resumeAt(fresh));
  }

  const waitWords = (e) => (Number.isFinite(ms(e.since)) ? T.waitingSince(ago(e.since)) : "");

  // The sign when there are questions: how many, where, and the first of each agent in its own words.
  function invitation(v, Q, ahead) {
    const inRound = new Set(Q.map((x) => x.s.id)), rest = v.near.filter((x) => x.s.id !== ahead?.s.id && x.b === "waiting" && (x.r.blocked || (!inRound.has(x.s.id) && !S.sending.has(x.s.id) && !handled(x.s)))); // answering its questions does not free a stuck helper
    const n = countAsks(Q), some = S.fullQueue ? Q : Q.slice(0, 5), tools = new Map(), begun = Q.some(({ s }) => s.asks.some((q) => recordOf(s)?.a[q.id]?.ok));
    for (const { s } of Q) tools.set(s.harness, (tools.get(s.harness) ?? 0) + s.asks.length);
    return h("section.sign.asks", { k: "sign", class: [rest.length ? "" : "solo", S.queueOpen && "expanded"].filter(Boolean).join(" "), "aria-label": T.first },
      priority(ahead),
      h("div.first", null,
        h("div.lead", null, h("h2", null, `${T.round.asks(n)} · ${T.destinations(Q.length)}`),
          h("ul.tools", null, [...tools].map(([id, c]) => h("li", { k: id }, h("b", null, appName(id)), " ", T.round.asks(c)))),
          button("round", { class: "go-round" }, needsCheck(Q[0].s) ? T.stopClient.check : begun ? T.round.resume : roundLabel(n)),
          h("p.sr", null, T.round.pitch)),
        button("queueOpen", { class: "only-narrow fold", "aria-expanded": String(S.queueOpen) },
          WaitdeckGuide.words(S.lang).pendingList),
        h("ol", null, some.map(({ s, r, resume }) => {
          const { ask, prompt } = nextPrompt(s);
          const due = dueText({ due: ask?.due ?? r.due });
          return h("li", { k: s.id }, button("round", { "data-id": s.id, class: "destination", title: `${WaitdeckExplorer.path(s, true)}\n${prompt}` },
            h("span.qty", { "aria-hidden": "true" }, s.asks.length), h("b", null, s.title), h("span.sr", null, `, ${T.round.asks(s.asks.length)}`),
            h("q", null, prompt), h("span.due", null, due && cap(due)),
            h("span.where", null, resume && h("strong.draft", null, T.draft, " · "),
              [appName(s.harness), WaitdeckExplorer.path(s), s.branch && T.branch(s.branch)].filter(Boolean).join(", "))));
        })),
        Q.length > 5 && button("expandQueue", { "aria-expanded": String(S.fullQueue), class: "expand-queue" },
          S.fullQueue ? T.lessAdvice : "+" + T.destinations(Q.length - some.length))),
      rest.length > 0 && thenList(T.round.besides, rest));
  }

  // The questions of a card, loose, with the way into the round from that session.
  // Only an open parent, with a single unambiguous question and no other work
  // in progress. Never reuse a previous draft, attempt, or retry permission.
  const idleParent = s => !!s && !S.problem && !S.round && !demoMode() && !memoryOnly && !!S.data.run &&
    s.harness === "t3" && !s.parentId && !s.launch?.receipt && !s.workerBusy && !s.urgency?.childId && !s.urgency?.blocked && s.state === "done" &&
    !s.activeHelpers && !arr(s.children).some(c => c.state === "working" || BLOCKED.has(c.state)) &&
    !s.closed && !s.queued && s.reply === "now" && canReply(s);
  const canPrepare = s => idleParent(s) && !S.attempts[s.id] &&
    !S.absent.has(s.id) && !S.sending.has(s.id) && !S.drafts.get(s.id) && !handled(s) && !pendingWriting(S.said[s.id]);
  const inboxReady = s => canPrepare(s) && S.open.has(s.id);
  // A launch draft is tab-local and volatile. Never turn a recovered reply,
  // suggestion, search or navigation preference into permission to start work.
  let worker = null;
  const workerMode = () => !liveMode && !privateCopy && (demoMode() || (S.data?.subagentsEnabled && S.data.repliesEnabled));
  const canLaunch = s => !!s && workerMode() && !S.problem && !S.resuming && !S.round && !navigationPause &&
    s.harness === "t3" && !s.parentId && !s.workerOf && !s.closed && s.state === "done" &&
    !s.coach?.collisions.length && !s.coach?.input && !s.coach?.permission && !s.activeHelpers &&
    !arr(s.children).some(c => !["done","error"].includes(c.state)) &&
    (demoMode() || (!!s.launch?.key && !S.requests.has(s.id) && canPrepare(s)));
  const workerProof = s => JSON.stringify([S.data.run,demoMode(),s.id,s.rev,s.nav,s.cwd,s.title,s.branch,
    s.trace?.stamp,s.launch?.key,s.launch?.root,s.launch?.model,s.turns?.at(-1)?.asked,s.lastText]);
  function originOf(s) {
    return {id:s.id, rev:s.rev, proof:workerProof(s), path:WaitdeckExplorer.path(s), title:s.title,
      branch:s.branch, root:s.launch?.root || s.cwd, model:s.launch?.model || s.model,
      different:!!s.launch?.root && s.cwd!==s.launch.root, include:!!s.turns?.at(-1)?.asked, result:!!s.lastText};
  }
  function sameWorker(x) {
    const s = sessionOf(x?.id);
    return canLaunch(s) && x.proof === workerProof(s);
  }
  function workerReceipt(s, withTitle = false) {
    const r = s.launch?.receipt;
    if (r?.status !== "check") return null;
    return h("div.agent-receipt.worker-alert",{k:"worker:"+s.id,role:"status"},
      h("span",null,withTitle && button("mapOpen",{...replyTarget(s),class:"receipt-title"},s.title," →"),
        T.worker.check," ",h("code",{dir:"ltr"},r.tag)));
  }
  function workerIssue(j) {
    if (j.text.length > MAX_REPLY) return T.tooLong;
    if (/\bdelegate_task\b/i.test(j.text)) return T.worker.noNative;
    if (j.ref || j.text.includes("WD1-")) {
      const trail = sessionOf(j.from?.id)?.trace;
      const expected = j.ref || (trail?.version && !j.from?.different && "WD1-"+trail.task+"."+trail.version);
      if (!expected || WaitdeckCoach.reference(j.text)!==expected) return T.worker.badRef;
    }
    if (j.base && j.text.trim()===j.base) return T.worker.needed;
    return "";
  }
  function drawWorker() {
    const j = worker, s = sessionOf(j.from?.id);
    const receipt = s?.launch?.receipt;
    const linked = !j.demo && j.result && receipt?.status === "linked" && receipt.tag === j.confirmation.tag &&
      button("workerOpen",{"data-id":receipt.id,"data-v":s.id,"data-run":S.data.run,class:"worker-open"},T.explorer.open," →");
    if (j.from && !j.result && !j.busy && !sameWorker(j.from)) j.stale = true;
    return WaitdeckExplorer.workerPage({job:j,T,h,button,fold,canUse:sameWorker,linked,issue:workerIssue(j),valid:!j.confirmation ||
      Date.now()-j.confirmation.at < 90_000,native:!j.demo && !!s && canPrepare(s)});
  }
  function showWorker(edit = false) {
    render();
    const el = document.getElementById(edit ? "workerText" : "workerTitle");
    el?.focus({preventScroll:true});
    scrollTo(0,0);
  }
  function newWorker(d,origin,text="",ref=null,base="") {
    if (!workerMode() || S.problem || S.round || worker || navigationPause) return false;
    let items = view().near.map(x=>x.s);
    if (origin) {
      if (!canLaunch(origin) || !items.some(s=>s.id===origin.id && s.rev===origin.rev)) return false;
    } else if (S.layout === "map") {
      if (!d.id || d.id!==S.map.project || (S.map.folder ?? "*")!==d.v) return false;
      items = items.filter(s=>s.nav?.key===d.id && (d.v==="*" || s.nav.folderKey===d.v));
    } else if (S.layout!=="agents") return false;
    activeGuide?.close(false);
    const options = origin ? [] : items.filter(canLaunch).map(originOf);
    const names = new Map();
    for (const x of options) {
      const name = JSON.stringify([x.path,x.title,x.branch,x.model]);
      const other = names.get(name);
      if (other) other.ambiguous = x.ambiguous = true;
      names.set(name,x);
    }
    worker = {demo:demoMode(),run:S.data.run,role:"custom",text,ref,base,options,
      from:origin && originOf(origin)};
    worker.nativeOnly = !!ref && worker.from?.different;
    showWorker(!!origin);
    return true;
  }
  function leaveWorker() {
    if (!worker || worker.busy==="start") return;
    const {from,result} = worker;
    worker = null;
    if (result) { exitMapCard(); S.layout="agents"; S.map.prepare=false; navigationDirty=true; }
    render();
    const source = from && [...root.querySelectorAll("[data-act=workerFor]")].find(el=>el.dataset.id===from.id);
    (source ?? root.querySelector("[data-act=workerNew]") ?? root.querySelector(".map-nav [aria-pressed=true]"))?.focus();
  }
  async function workerPost(step,body) {
    const r = await fetch("api/subagent/"+step,{method:"POST",
      headers:{Authorization:"Bearer "+S.token,"Content-Type":"application/json"},
      body:JSON.stringify(body),signal:AbortSignal.timeout(step==="prepare" ? 35000 : 95000)});
    if (step === "start" && r.status === 409) return {result:"stale"};
    if (!r.ok) throw Error();
    return r.json();
  }
  function goodTask(j) {
    return j?.from && !j.busy && !j.stale && !j.result && sameWorker(j.from) && j.text.trim() && !workerIssue(j);
  }
  function includeContext(result) {
    const j = worker, flag = result ? "withResult" : "included";
    if (!j?.from || j.busy || j.confirmation || j[flag] || !sameWorker(j.from)) return;
    const s = sessionOf(j.from.id), visible = result ? s.lastText : s.turns?.at(-1)?.asked;
    if (!visible) return;
    j.text = (j.text.trimEnd() ? j.text.trimEnd()+"\n\n" : "")+visible;
    j[flag] = true;
    showWorker(true);
  }
  async function prepareWorker() {
    const j = worker;
    if (!goodTask(j) || j.confirmation || j.nativeOnly) return;
    const s = sessionOf(j.from.id), at = Date.now();
    j.busy="prepare";
    render();
    try {
      const prepared = j.demo ? {} : await workerPost("prepare",{run:j.run,id:s.id,rev:s.rev,key:s.launch.key,text:j.text});
      if (worker!==j) return;
      if (!sameWorker(j.from) || !j.demo && (prepared.run!==j.run || prepared.model!==j.from.model ||
          prepared.root!==j.from.root || !prepared.ticket || !/^Waitdeck-[a-f0-9]{16}$/.test(prepared.tag))) throw Error();
      j.confirmation={...prepared,at,shown:Date.now()};
    } catch { j.stale=true; }
    j.busy=null;
    if (worker===j) showWorker();
  }
  async function launchWorker() {
    const j = worker, c = j?.confirmation;
    if (!c || !goodTask(j) || j.nativeOnly || Date.now()-c.shown < 400) return;
    if (Date.now()-c.at >= 90_000) return render();
    j.busy="start";
    render();
    if (j.demo) j.result="simulated";
    else {
      j.result="check";
      try {
        const res = await workerPost("start",{run:j.run,ticket:c.ticket});
        if (res.result==="created" && res.tag===c.tag) j.result="done";
        else if (res.result==="stale") j.result="stale";
      } catch { /* No fallback, parent message or retry after uncertainty. */ }
    }
    j.busy=null;
    showWorker();
    if (!j.demo) await load();
  }
  function askParent() {
    const j = worker;
    if (!goodTask(j) || j.confirmation || j.demo) return;
    const s = sessionOf(j.from.id), text = T.worker.lead+"\n\n"+j.text;
    if (text.length>MAX_REPLY || !canPrepare(s)) return;
    worker=null;
    reveal(s.id);
    prepareReview({id:s.id,rev:s.rev,run:j.run},text);
  }
  function openWorker(d) {
    const s = sessionOf(d.id);
    if (S.round || S.problem || !s?.workerOf || s.workerOf!==d.v || S.data.run!==d.run) return;
    worker=null;
    reveal(s.id);
  }

  function pendingWriting(rec) {
    return rec && (rec.lost?.length || (rec.text && !DONE.has(rec.how)) ||
      arr(rec.asks).some(q => !usedUp(rec, q) && answerText(q, rec.a[q.id], rec.lang)));
  }
  const inboxQuick = s => inboxReady(s) && singleYes(s.lastText, s.asks);
  let quickLayout = "", quickShown = 0;
  function answerFromCard(d) {
    const s = sessionOf(d.id);
    if (inExplorer() && S.map.focus && (d.id !== S.map.focus || !chat.canAnswer())) return;
    if (!inboxQuick(s) || d.rev !== s.rev || d.run !== S.data.run || Date.now() - quickShown < 400 ||
      !["yes", "no"].includes(d.v) || !view().shown.some(x => x.s.id === d.id && x.s.rev === d.rev && x.b === "waiting" && !x.r.blocked)) return;
    // Keep a quick answer out of the editor and draft storage. post() is responsible
    // for a durable attempt on THIS revision, including an uncertain delivery.
    send(s.id, { text: quickWords(s, d.v === "yes"), rev: s.rev });
  }
  function reviewReady(s) {
    return liveMode ? liveReady(s) && !S.drafts.get(s.id) && !S.said[s.id] : inboxReady(s);
  }
  const briefText = () => S.map.samples[S.map.role] ?? (S.map.role === "compare" ? T.explorer.compareRequest : T.explorer.reviewRequest);
  // Only the visible, editable text goes to the parent. Never add anything after confirmation.
  const asksForHelper = (s, text) => s.harness === "t3" && S.review.has(s.id) && /\bdelegate_task\b/.test(text);
  function requestReceipt(s, withTitle = false) {
    if (!S.requests.has(s.id)) return null;
    return h("div.agent-receipt", { k: "request:" + s.id, role: "status" },
      h("span", null, withTitle && button("mapOpen", { ...replyTarget(s), class: "receipt-title" }, WaitdeckExplorer.path(s, true), " →"), T.explorer.requestSent),
      button("hideRequest", { "data-id": s.id }, T.explorer.hideRequest));
  }
  function prepareReview(d, text) {
    const s = sessionOf(d.id);
    text ??= s?.harness === "t3" ? T.explorer.reviewRequest : T.review.request;
    if (!reviewReady(s) || s.rev !== d.rev || S.data.run !== d.run || !text.trim() || text.length > MAX_REPLY) return;
    // The destination is fixed before the asynchronous reader can fail or
    // switch threads. Save the editable brief in its own draft slot now.
    if (!box(s.id) && !(s.chatKey && s.id === S.map.focus && !chat.child)) return;
    S.guided.add(s.id);
    S.review.add(s.id);
    S.draftRevs[s.id] = sigOf(s);
    writeBox(s.id, text);
    render();
    box(s.id)?.focus();
  }
  const reviewButton = s => reviewReady(s) && button("reviewDraft", { ...replyTarget(s), class: "review-draft" }, T.review.ask);
  const roundLabel = n => !S.data?.repliesEnabled && !demoMode() ? T.entryHints.prepare : T.round.start(n);
  const singleInbox = ({ s, b, r }) => b === "waiting" && !r.blocked && s.harness === "t3" &&
    !s.parentId && !demoMode() && !memoryOnly && s.state === "done" && singleYes(s.lastText, s.asks);
  function asksOfCard({ s, b, r }, compact = false) {
    if (b !== "waiting" || !s.asks.length || (inExplorer() && (r.blocked || uncertain(s) || turnNotice(s) || s.parentId))) return null;
    const how = handled(s), gone = how === "sent" || how === "queued";
    const ready = !compact || chat.canAnswer();
    if (singleInbox({ s, b, r }) && (inboxQuick(s) || S.drafts.get(s.id))) {
      return h("section.asklist.direct-ask", { k: "direct:" + s.rev },
        !compact && h("h4", null, T.round.showWhole),
        !compact && h("p", { dir: "auto" }, s.lastText),
        inboxQuick(s) && h("div.link-picks", null, directPicks("inboxAnswer", s, ready),
          button("customReply", { "data-id": s.id }, T.review.custom)),
        canReply(s) && !asksForHelper(s, S.drafts.get(s.id)) && h("small", null, T.review.cost));
    }
    return h("section.asklist", { k: "asks" }, !compact && h("h4", null, T.round.itAsks(s.asks.length)),
      !compact && h("ol", null, s.asks.map((ask) => h("li", { k: ask.id }, h("p", null, ask.text),
        ask.options.length > 0 && h("ul", null, ask.options.map((o) => h("li", null, o.text, o.recommended && h("em", null, ` ${T.round.recommended}`))))))),
      S.sending.has(s.id) ? h("p.told", null, T.sending) : gone ? h("p.told", null, T.round.how[how]) : button("round", { "data-id": s.id, class: "send", disabled: !ready }, needsCheck(s) ? T.stopClient.check : how ? T.round.again : roundLabel(openAsks(s).length)));
  }

  function roundTop() {
    const { R } = here(), kind = (e, ask) => (e.how === "gone" ? "out" : answerOf(e, ask).skip ? "skip" : answered(e, ask) ? "done" : e.how === "left" ? "skip" : "");
    const all = R.queue.flatMap((e) => e.asks.map((ask) => kind(e, ask))), n = (k) => all.filter((x) => x === k).length;
    const threads = T.destinations(R.queue.length);
    return h("header.rtop", { k: "rtop" },
      h("div.round-line", null, h("h1", null, T.round.name, " ", !privateCopy && mode()),
        !privateCopy && button("threads", { class: "thread-toggle", "aria-expanded": String(!!R.threads), "aria-controls": "threads" }, threads),
        h("p.count", null, R.queue[R.at] && T.round.progress(n("done"), n("skip"), n(""))),
        button("leave", { disabled: R.busy === "send" }, T.round.leave, " ", h("kbd", null, "Esc"))),
      !privateCopy && h("nav.track", { id: "threads", class: R.threads ? "expanded" : "", "aria-label": threads },
        h("h2", null, threads),
        R.queue.map((e, i) => {
          const over = OVER.has(e.how), cur = i === R.at, total = e.asks.length;
          const done = e.asks.filter(ask => kind(e, ask) === "done").length;
          const status = e.how === "sending" ? T.sending : needsCheck(sessionOf(e.id)) ? T.stopClient.check : e.how === "unknown" ? T.unknown : T.round.how[e.how];
          const meta = [e.project, appName(e.harness), e.branch, status || dueText(e)].filter(Boolean).join(" · ");
          const label = [e.title, meta, T.round.nOf(done, total)].join(" · ");
          return button("jump", { k: e.id, "data-v": i, class: cur ? "here" : null, disabled: !!R.busy || over, "aria-current": cur ? "step" : null, "aria-label": label, title: label },
            h("span", null, e.title), h("b", { "aria-hidden": "true" }, `${done}/${total}`), h("small", null, meta));
        })));
  }

  // Opening a suggestion reveals its source, without changing a manually opened message.
  const messageOpen = () => S.round.full || !!activeGuide?.showMessage;
  function roundCardHead(e, ask, badge, badgeSub) {
    const due = dueText({ due: ask?.due ?? e.due });
    const meta = !privateCopy && [appName(e.harness), e.project, e.branch && T.branch(e.branch), liveMode && sessionOf(e.id) ? T.liveChat.left + " " + timeLeft(sessionOf(e.id)) : waitWords(e)].filter(Boolean).join(" · ");
    return h("div.q-head", null,
      h("div.q-meta", null,
        h("span.q-badge", { "aria-hidden": "true" }, h("b", null, badge), " ", badgeSub),
        h("div.who2", null, h("strong", null, e.title), meta && h("span.who-sub", null, meta), due && h("strong.q-due", null, cap(due)))),
      button("full", { class: "q-tool", "aria-expanded": String(messageOpen()), k: "full" }, messageOpen() ? T.round.hideWhole : T.round.showWhole));
  }
  function changeNotice(e) {
    if (S.data.terminalId === e.id) return terminalStatus();
    if (sessionOf(e.id)?.resumeBlock === "check") return h("div.changed", { role: "status" }, T.resumeCheck);
    const c = !here().R.busy && changed(e); // while it is going out, that it starts working is the good news
    return c && h("div.changed", { k: "changed", role: "status" }, h("p", null, holdFor(e) ?? T.round.changed[c], " ", T.round.notBlind),
      c === "new" && !doubtIn(e) && button("resync", null, T.round.seeNew), here().ask && button("later", null, T.round.nextAgent));
  }
  const lostAnswers = (e) => record(e).lost && lostList(record(e).lost);
  const lostList = (lost, id) => h("section.lost", { k: "lost" }, h("p", null, T.round.lost), h("ul", null, lost.map((x) => h("li", null, h("span", null, x.q), " ", h("b", null, x.a)))), button("dropLost", { "data-id": id }, T.round.dropLost));
  // Match a single, literal passage. Never interpret a question as HTML or as a pattern.
  function messageBlocks(e) {
    const { ask } = here(), blocks = markdown(e.text);
    if (!ask) return blocks;
    const { point } = splitLead(ask, e.asks);
    const lines = blocks.flatMap(b => ["ul", "ol"].includes(b[0]) ? b.slice(2) : [b]);
    const hits = lines.filter(b => ["p", "li", "h5"].includes(b[0]) && flat(b).includes(point));
    if (point && hits.length === 1) {
      const line = hits[0], text = flat(line);
      if (text.indexOf(point) !== text.lastIndexOf(point)) return blocks;
      const i = line.findIndex((part, i) => i >= 2 && typeof part === "string" && part.includes(point));
      if (i >= 0) {
        const [before, after] = line[i].split(point);
        line.splice(i, 1, before, ["mark", null, point], after);
      } else if (text === point) line.push(["mark", null, ...line.splice(2)]);
    }
    return blocks;
  }
  function fullAnswer(e) {
    return h("section.whole", { k: "whole", "aria-labelledby": "wh" },
      h("h3", { id: "wh", tabindex: "-1" }, T.round.showWhole, h("span.sr", null, " · ", e.title)),
      h("div.answer", { tabindex: "0", "aria-labelledby": "wh" }, messageBlocks(e).map(node)),
      e.text.length >= 20_000 && h("p.cutoff", null, T.round.cutoff(appName(e.harness)), " ", toApp(e)));
  }
  // Scroll inside the source only when opening it or moving to a different question.
  function alignMessage() {
    const message = root.querySelector(".whole .answer"), mark = message?.querySelector("mark");
    if (!mark) return;
    const line = mark.getBoundingClientRect(), box = message.getBoundingClientRect();
    if (line.top < box.top || line.bottom > box.bottom)
      message.scrollTop += line.top - box.top - Math.max(0, (box.height - line.height) / 2);
  }
  function contextPane(e) {
    return h("aside.context", { k: "context" }, messageOpen() && fullAnswer(e), h("div", { id: "suggestion", k: "guide-slot" }));
  }

  // "This no longer waits for me", only where the card would take it: never over a permission, a stuck helper or news from the agent.
  const dismissible = (e) => { const x = liveOf(e); return !!x && !x.r.blocked && x.s.state !== "working" && !changed(e) && !doubtIn(e); };
  function questionCard(e, ask) {
    const { R } = here(), a = answerOf(e, ask), n = countAsks(R.queue.slice(0, R.at)) + R.pos + 1, total = countAsks(R.queue);
    const s = liveOf(e)?.s, direct = isDirect(e), app = appName(e.harness), can = !!s && canReply(s), c = R.busy ? null : changed(e);
    const row = (v, key, on, name, rest, tag) => button("pick", { "data-v": v, disabled: !!R.busy, "aria-pressed": String(!!on), k: `p${v}`, class: tag ? "agent" : null }, h("kbd", { "aria-hidden": "true" }, key), h("span", null, h("b", null, name), rest && h("span", null, rest)), tag && h("em", null, tag));
    const quick = !R.busy && canStart(s, e, ask);
    const { lead, point } = quick ? { point: s.lastText.trim() } : splitLead(ask, e.asks);
    if ((S.data.terminalStarted && S.data.terminalId === e.id) || s?.resumeBlock === "check") {
      return h("article.q", { k: "started" }, roundCardHead(e, ask, n, T.round.of(total)),
        h("div.body", null, h("h2", { id: "rq", tabindex: "-1" }, ask.text), changeNotice(e),
          button("later", { class: "send", disabled: !!R.busy }, T.round.nextAgent)), contextPane(e));
    }
    const rows = ask.kind === "choice" ? splitOptions(ask.options).map((o, i) => row(i, i + 1, a.option === i, o.name, o.rest, ask.options[i].recommended && T.agentChoice))
      : ask.kind === "yesno" ? [quick ? button("startYes", { k: "startYes", "data-id": e.id, "data-rev": e.sig, "data-run": S.data.run }, T.cli.start)
        : row("yes", T.round.yesKey, a.yes === true, T.round.yes), row("no", T.round.noKey, a.yes === false, T.round.no)]
      : null;
    const draftOut = answerText(ask, a, e.lang ?? S.lang), hasAns = !!draftOut;
    // Older drafts had a Done toggle. Expose its full text for editing instead.
    const input = ask.kind === "todo" && a.done ? draftOut : str(a.text);
    const showPreview = direct && hasAns && draftOut !== input.trim();
    const hint = R.hint || (quick ? T.cli.quick : direct && !c && !holdFor(e) ? replyHint(s, e, can) : "");
    const primary = direct
      ? (onlyCopy(e) ? button("copy", { class: "send", disabled: !!R.busy || !hasAns }, T.round.copyOnly)
        : button("deliver", { class: "send", disabled: !!R.busy || !hasAns }, R.busy === "send" ? T.sending : !can ? (appUrl(e.openUrl) ? T.round.copyOpen(app) : T.round.copyOnly) : T.round.sendTo(app)))
      : !holdFor(e) ? button("confirm", { class: "send", disabled: !hasAns }, R.pos + 1 < e.asks.length ? T.round.next : T.round.toReply) : null;
    const leftActs = [
      before() >= 0 && button("back", { class: "move-back", disabled: !!R.busy }, `← ${T.round.back}`),
      button("skip", { disabled: !!R.busy }, T.round.skip),
      !memoryOnly && dismissible(e) && button("dismiss", { class: "move-dismiss", disabled: !!R.busy }, T.markDone),
    ].filter(Boolean);
    const rightActs = [
      direct && !c && (!quick || hasAns) && terminalButton(s, !!R.busy || !hasAns),
      direct && can && !c && hasAns && button("copy", { class: "move-alt", disabled: !!R.busy }, T.round.copyInstead),
      (!quick || hasAns) && primary,
    ].filter(Boolean);
    return h("article.q", { k: `q:${e.id}:${e.sig}:${ask.id}` },
      roundCardHead(e, ask, n, T.round.of(total)),
      h("div.body", null, changeNotice(e),
        h("h2", { id: "rq", tabindex: "-1", class: point.length > 110 ? "long" : "" }, h("span.sr", null, `${T.round.at(n, total)} `), lead && h("small", null, `${lead} `), point),
        rows && h("div.picks", { role: "group", "aria-labelledby": "rq", class: ask.kind }, rows),
        h("div.ans", { class: rows ? "ans-note" : "ans-main" },
          h("label", { for: "ra" }, ask.kind === "todo" ? T.round.label.open : T.round.label[ask.kind]),
          h("textarea", { id: "ra", "data-act": "answer", readonly: !!R.busy, rows: rows ? "1" : "3", maxlength: maxLength(), dir: liveMode ? "auto" : null, "aria-labelledby": !rows ? "rq" : null, value: input }),
          guideButton(s)),
        showPreview && h("p.preview-out", { k: "preview" }, h("span", { "aria-hidden": "true" }, "→ "), draftOut),
        overLimit(str(a.text)), hint && h("p.hint", { k: "hint" }, hint), lostAnswers(e)),
      contextPane(e),
      h("div.moves", null, h("div.moves-left", null, leftActs), h("div.moves-right", null, rightActs)));
  }

  function replyCard(e) {
    const { R } = here(), s = liveOf(e)?.s, app = appName(e.harness), c = R.busy ? null : changed(e), can = !!s && canReply(s), text = finalText(e), n = e.asks.filter((ask) => answered(e, ask)).length, rec = record(e), doubt = doubtIn(e);
    const remade = !doubt && !R.busy && rec.text != null && rec.base !== baseOf(e) && rec.text !== text; // an answer changed after editing by hand
    const hint = holdFor(e) ? "" : R.hint || (doubt ? `${olderTry(e) ? `${T.round.older} ` : ""}${unknown(e)}` : c ? "" : remade ? T.round.remade : replyHint(s, e, can));
    const main = onlyTold(e) ? null : onlyCopy(e) ? button("copy", { class: "send", disabled: !!R.busy }, T.round.copyOnly) : button("deliver", { class: "send", disabled: !!R.busy || !text.trim() || !!overLimit(text) },
      R.busy === "send" ? T.sending : !can ? (appUrl(e.openUrl) ? T.round.copyOpen(app) : T.round.copyOnly) : doubt ? T.round.askAgain : T.round.sendTo(app));
    const leftActs = [
      before() >= 0 && button("back", { class: "move-back", disabled: !!R.busy }, `← ${T.round.back}`),
      button("later", { disabled: !!R.busy }, T.round.later),
      remade && button("mine", null, T.round.useMine),
    ].filter(Boolean);
    const rightActs = [
      doubt && (!holdFor(e) || heldDraft(s)) && [button("arrived", null, T.round.arrived), heldDraft(s) ? heldCopy(s) : button("absent", null, T.round.absent)],
      !c && terminalButton(s, !!R.busy || !text.trim()),
      can && !c && !doubt && button("copy", { class: "move-alt", disabled: !!R.busy }, T.round.copyInstead),
      main,
    ].filter(Boolean);
    return h("article.q.reply2", { k: `r:${e.id}:${e.sig}` },
      roundCardHead(e, null, n, T.round.answers(n)),
      h("div.body", null, changeNotice(e),
        h("h2", { id: "rq", tabindex: "-1" }, doubt && olderTry(e) ? T.round.older : needsCheck(s) ? T.stopClient.check : T.round.yourReply),
        h("div.ans.ans-main", null, h("textarea", { "data-act": "final", rows: "4", dir: liveMode ? "auto" : null, "aria-labelledby": "rq", readonly: !!R.busy || !!doubt, value: text }), guideButton(s)),
        overLimit(text), hint && h("p.hint", { k: "hint" }, hint), lostAnswers(e)),
      contextPane(e),
      h("div.moves", null, h("div.moves-left", null, leftActs), h("div.moves-right", null, rightActs)));
  }

  function roundEnd() {
    const { R } = here(), many = (...hows) => R.queue.filter((e) => hows.includes(e.how)).length;
    const skipped = R.queue.filter((e) => e.how !== "gone").flatMap((e) => e.asks.filter((ask) => !answered(e, ask))).length, open = countAsks(roundQueue(view()));
    const parts = [[many("sent"), T.round.nSent], [many("queued"), (n) => T.round.how.queued + " (" + n + ")"], [many("demo"), T.round.nDemo], [many("copied"), T.round.nCopied], [many("left"), T.round.nLeft], [skipped, T.round.nSkipped], [many("gone"), T.round.nGone]].filter(([n]) => n).map(([n, f]) => f(n));
    return h("section.over", { k: "over" }, h("h2", { id: "rq", tabindex: "-1" }, T.round.over), h("p", null, parts.length ? `${cap(parts.join(", "))}.` : "", many("demo") > 0 && ` ${T.round.demoSent}`),
      h("ol.pile", null, R.queue.map((e) => h("li", { k: e.id, class: `was-${e.how}` }, h("span.stub", null, e.how === "sending" ? T.sending : e.how === "unknown" ? T.unknown : T.round.how[e.how] ?? ""), h("b", null, e.title),
        h("span", null, e.how === "gone" ? "" : T.round.nOf(e.asks.filter((ask) => answered(e, ask)).length, e.asks.length))))),
      h("div.moves", null, button("leave", { class: "send" }, T.round.toBoard), open > 0 && button("round", null, T.round.stillOpen(open))));
  }

  function roundPage() {
    const { R, e, ask } = here();
    const direct = isDirect(e), s = e && liveOf(e)?.s;
    const actionHint = e && !onlyTold(e) && ["Ctrl Enter", canReply(s ?? e) && !onlyCopy(e) ? T.send : T.round.copyOnly];
    return [h("div.round-space", { k: "workspace" }, roundTop(),
      h("main.round", { k: "round" }, R.note && h("p.said2", { k: "note" }, R.note.text),
      !e ? roundEnd() : ask ? questionCard(e, ask) : replyCard(e),
      e && h("p.shortcuts", { k: "keys" }, (ask ? [ask.kind === "choice" && [`1-${ask.options.length}`, T.round.keyPick], ask.kind === "yesno" && [`${T.round.yesKey} ${T.round.noKey}`, T.round.keyPick],
        direct ? actionHint : ["Enter", T.round.keyConfirm], ["← →", T.round.keyMove], ["r", T.round.keyWrite], ["v", T.round.showWhole], ["Esc", T.round.keyLeave]]
        : [actionHint, ["←", T.round.back], ["v", T.round.showWhole], ["Esc", T.round.keyLeave]]).filter(Boolean).map(([k, t]) => h("span", null, h("kbd", null, k), " ", t)))))];
  }

  // Enter that only accepts a word of an input method. Safari says it with the old code.
  const composing = (ev) => ev.isComposing || ev.keyCode === 229;
  function roundKey(ev) {
    const t = ev.target, area = t.nodeName === "TEXTAREA", { R, e, ask } = here(), k = ev.key.toLowerCase(), act = t.closest?.("[data-act]")?.dataset.act;
    const direct = isDirect(e);
    if (composing(ev) || R.busy) return;
    if (k === "enter" && ev.repeat && !(area && !ev.ctrlKey && !ev.metaKey && (!ask || direct || ev.shiftKey))) return ev.preventDefault(); // held down, it only writes new lines
    if (k === "enter" && (ev.ctrlKey || ev.metaKey) && e) {
      ev.preventDefault();
      if (!ask || direct) return onlyCopy(e) ? copyReply(false) : deliver();
      return confirm();
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const move = { arrowleft: back, arrowright: () => { if (ask) (!direct && answerText(ask, answerOf(e, ask), e.lang)) ? confirm() : skip(); } }[k];
    if (area) {
      if (k === "escape") document.getElementById("rq")?.focus({ preventScroll: true }); // first out of the box, then out of the round
      else if (k === "enter" && !ev.shiftKey && ask && !direct) confirm();
      else if (move && !t.value && ask) { if (!ev.repeat) move(); } // in an empty box the arrows have nothing else to do
      else return;
      return ev.preventDefault();
    }
    if (k === "enter") {
      if (direct) return; // activate only the focused button, never implicitly send a pick
      if (t.closest("button, a") && !(act === "pick" && t.closest("button").getAttribute("aria-pressed") === "true")) return; // the button does its own thing
      if (ask) confirm();
      else if (!e) leave();
    } else if (ev.repeat) return;
    else if (k === "escape") leave();
    else if (move) move();
    else if (k === "v" && e) ACT.full();
    else if (k === "r") root.querySelector(".q textarea")?.focus();
    else if (ask?.kind === "choice" && /^[1-6]$/.test(k) && ask.options[k - 1]) choose(k - 1);
    else if (ask?.kind === "yesno" && (/^[syn]$/.test(k) || [T.round.yesKey, T.round.noKey].includes(k.toUpperCase()))) {
      if (k === "n" || k.toUpperCase() === T.round.noKey) choose("no");
      else if (root.querySelector("[data-act=startYes]")) root.querySelector("[data-act=startYes]").focus();
      else choose("yes");
    }
    else return;
    ev.preventDefault();
  }

  /* ---------- Painting ---------- */

  const root = document.getElementById("app"), live = document.getElementById("live");
  const chat = WaitdeckChat({S, root, h, button, morph, render, when, format: text => markdown(text).map(node),
    appName, reason, helperStatus, target: s => replyTarget(s), toApp, details, compose: x => controls(x,true),
    activity({s,r,b},writing,changed) {
      const notice = ((b === "working" || writing) && turnNotice(s)) ||
        ((r.blocked || b === "unknown" || s.state === "error") && reason(r,s));
      if (notice) return {note:notice};
      if (writing) return {note:T.activity.writing(),typing:true};
      if (changed) return {note:!S.problem && s.chatKey && T.chat.loading};
      return {note:b === "working" && (T.activity[s.activity?.code]?.(s.activity?.detail) || T.working)};
    },
  });
  let priorLayout = null;
  const cardEl = (id) => [...root.querySelectorAll(".card")].find((c) => c.dataset.id === id);
  let said = "";

  const unsaved = () => S.unsaved.size > 0 && h("p.demo", { k: "unsaved", role: "alert" }, T.unsaved);

  function snapshotForm() {
    const w = T.snapshot;
    return h("main.snapshot", { k: "snapshot" },
      h("div.snapshot-bar", null, h("b", null, T.appTitle), h("span.mode", null, T.readOnly), languages()),
      h("h1", null, w.title), h("p", null, w.detail),
      h("form.snapshot-form", { autocomplete: "off" },
        h("label", null, T.agent, h("select", { id: "source", disabled: S.submitting }, ["t3", "claude", "codex"].map(id => h("option", { value: id }, appName(id))))),
        h("label", null, w.label, h("textarea", { id: "excerpt", rows: "7", required: true, disabled: S.submitting, spellcheck: "false",
          autocomplete: "off", autocapitalize: "off", "aria-describedby": "copy-error" })),
        h("label.consent", null, h("input", { id: "consent", type: "checkbox", required: true, disabled: S.submitting }), w.allowed),
        h("p", { id: "copy-error", role: "alert" }, S.copyError && (S.copyError === "invalid" ? w.invalid : T.stopped)),
        h("button.send", { type: "submit", disabled: S.submitting, "aria-busy": String(!!S.submitting) }, w.open)));
  }

  async function reviewSnapshot() {
    if (!privateCopy || S.data || S.submitting) return;
    const message = root.querySelector("#excerpt").value, authorized = root.querySelector("#consent").checked;
    if (!authorized || !globalThis.WaitdeckReply.safeExcerpt(message)) {
      S.copyError = "invalid"; render(); return;
    }
    const harness = root.querySelector("#source").value;
    S.submitting = true; S.copyError = null; render();
    try {
      const response = await fetch("api/snapshot", { method: "POST", cache: "no-store", signal: AbortSignal.timeout(15_000),
        headers: { Authorization: "Bearer " + S.token, "content-type": "application/json" },
        body: JSON.stringify({ harness, message, authorized }) });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (data.repliesEnabled !== false || data.demo || data.sessions?.length !== 1) throw Error();
      accept(data);
    } catch { S.copyError = "stopped"; }
    S.submitting = false;
    if (S.data) {
      const [s] = S.data.sessions;
      S.open.add(s.id);
      if (s.asks.length) return startRound();
    }
    render();
    root.querySelector(".excerpt-message")?.focus();
  }

  /* ---------- Only open chats linked in this run ---------- */

  // shown: when the list under the pointer last changed. seen and lost live in memory only, never in storage.
  const L = { manual: false, selected: null, status: null, checked: null, busy: false, copied: false, lastAction: 0, shown: 0, ids: "", seen: new Map(), lost: [], n: 0 };
  const timeLeft = s => {
    const n = Math.max(0, Math.ceil((s.liveUntil - Date.now()) / 1000));
    return Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");
  };
  const liveReady = s => liveMode && s && !S.problem && !L.busy && !S.sending.has(s.id) && canReply(s) &&
    s.liveUntil > Date.now() && s.id === L.selected && L.checked !== s.id && !doubtOf(s.id);
  const liveQuick = s => singleYes(s.lastText, s.asks) && !S.drafts.get(s.id) && !S.said[s.id];
  const quickWords = (s, yes) => answerText(s.asks[0], { yes }, spokenIn(s) ?? S.lang);
  const replyTarget = s => ({ "data-id": s.id, "data-rev": s.rev, "data-run": S.data.run });
  const directPicks = (action, s, ready) => [true, false].map(yes => button(action,
    { ...replyTarget(s), class: yes ? "send" : "", "data-v": yes ? "yes" : "no", disabled: !ready },
    T.send, " «", h("b", { dir: "auto" }, quickWords(s, yes)), "»"));
  const liveLabel = s => [s.project, s.title.split(" · ")[0]].filter(Boolean).join(" · ");

  /** What was written for a question that is gone, or has changed: only to be read and copied, never sent from here. */
  function keepLost(id) {
    const rec = S.said[id];
    // A changed answer supersedes an older manual edit. Retain unfinished answers as well.
    const edited = rec?.text != null && rec.base === baseOf({ id, sig: rec.sig, asks: rec.asks, lang: rec.lang });
    const round = rec && (edited ? rec.text : composeReply(arr(rec.asks).map(ask => ({ ask, answer: rec.a[ask.id] ?? null })), rec.lang ?? S.lang));
    const about = L.seen.get(id);
    for (const text of [S.drafts.get(id), round])
      if (text?.trim() && !L.lost.some(x => x.id === id && x.text === text)) L.lost.push({ key: String(++L.n), id, label: about?.label ?? "", question: about?.question ?? "", text });
    setDraft(id, "");
    delete S.said[id];
  }

  function liveLost() {
    const w = T.liveChat;
    return L.lost.length > 0 && h("section.link-lost", { k: "lost" }, h("h2", null, w.lostTitle), h("p", null, w.lostNote),
      L.lost.map(x => h("div.link-kept", { k: x.key },
        h("h3", null, h("bdi", null, x.label)), x.question && h("p", { dir: "auto" }, x.question),
        h("textarea", { readonly: true, rows: "3", dir: "auto", "aria-label": w.lostTitle + " · " + x.label, value: x.text }),
        h("div.reply-tools", null, button("liveLostCopy", { "data-v": x.key }, L.copied === x.key ? T.site.copied : T.site.copy),
          button("liveLostDrop", { "data-v": x.key }, w.lostDrop)))));
  }

  function liveInbox() {
    const w = liveWordsForChat(), { command, lastSeen, tag } = S.data.live, chats = S.data.sessions;
    const s = sessionOf(L.selected);
    const top = h("header.link-top", { k: "link-top" },
      h("h1", null, T.appTitle, " ", h("span", null, w.title, tag && " · #" + tag,
        S.data.live.harness === "codex" && " · " + T.entryHints.experimental)), languages());
    const link = h("div.link-command", { k: "command" }, h("code", { dir: "ltr" }, command),
      button("liveCopy", { class: "send", "aria-label": T.site.copy + " " + command }, L.copied === true ? T.site.copied : T.site.copy));
    const label = L.status?.previous || L.status?.kind === "ok"
      ? [w.previous, L.status.label].filter(Boolean).join(" · ") : L.status?.label;
    const status = L.status && h("p.link-status", { k: "status", role: "status", class: L.status.kind === "unknown" ? "bad" : "" },
      label && h("bdi", null, label, " · "), w[L.status.kind]);
    const why = { limit: w.stopLimit, long: w.stopLong }[lastSeen?.reason];
    const stop = why && h("p.link-stop", { k: "stop", role: "status" }, h("bdi", null, lastSeen.project, " · #", lastSeen.tag), " · ", why);
    const signal = h("p.link-seen", { k: "seen", class: lastSeen ? "on" : "" }, w.signal, ": ",
      lastSeen ? h("bdi", null, lastSeen.project, " · #", lastSeen.tag, " · ", when(lastSeen.at)) : w.noSignal);
    const setup = h("section.link-intro", { k: "intro" }, h("h2", null, w.link), link, h("p", null, w.help),
      h("ul", null, [w.does, w.esc, w.limits, w.permissions, w.reload].map((t, i) => h("li", { k: String(i) }, t))));
    if (!chats.length) return h("div.link-page", { k: "chat" }, top,
      h("main.link-empty", null, status, stop, liveLost(), lastSeen && !why && h("h2", { k: "waiting" }, w.waiting), signal, setup));
    const rail = h("nav.link-rail", { "aria-label": T.inbox.threads, k: "rail" },
      h("h2", null, T.inbox.threads, " · ", chats.length),
      chats.map(t => button("liveChat", { k: t.id, "data-id": t.id, "aria-current": t.id === L.selected ? "true" : null, disabled: L.busy },
        h("strong", null, h("bdi", null, liveLabel(t))), h("time", null, timeLeft(t)),
        h("span", { dir: "auto" }, cut(t.asks[0]?.text ?? t.lastText, 100)), S.drafts.has(t.id) && h("small", null, T.draft))));
    return h("div.link-page", { k: "chat" }, top,
      h("details.link-more", { k: "more" }, h("summary", null, w.more), setup, signal),
      status, stop,
      h("div.link-grid", { k: "grid" }, rail, h("main", null, s ? liveConversation(s) : h("p.link-choose", null, w.choose))),
      liveLost());
  }

  function liveConversation(s) {
    const w = liveWordsForChat(), ready = liveReady(s), target = replyTarget(s), draft = str(S.drafts.get(s.id));
    const ask = s.asks[0], quick = liveQuick(s), over = overLimit(draft);
    // A new question gets a new box: the text of the old one must not stay in it.
    return h("article.card.link-chat", { k: s.id + " " + s.rev, "data-id": s.id },
      h("header", null, h("h2", null, h("bdi", null, liveLabel(s))), h("time", { title: when(new Date(s.liveUntil).toISOString()) }, w.left, " ", timeLeft(s))),
      h("div.convo", null, h("div.answer", { tabindex: "0", dir: "auto" }, markdown(s.lastText).map(node))),
      quick && h("div.link-picks", { k: "picks" }, directPicks("liveAnswer", s, ready)),
      !draft && s.asks.length === 1 && ask.kind === "choice" && h("div.link-options", { k: "options" },
        ask.options.map((o, i) => button("liveOption", { ...target, k: "o" + i, "data-v": i, dir: "auto", disabled: !ready }, o.text))),
      !draft && s.asks.length > 1 && h("div.link-picks", { k: "round" }, button("round", { class: "send", "data-id": s.id, disabled: !ready }, T.round.start(s.asks.length))),
      h("form.reply", { "data-act": "send", "data-id": s.id, k: "reply" },
        h("textarea", { k: "draft", "data-act": "draft", "data-id": s.id, rows: "2", dir: "auto",
          "aria-label": T.reply, placeholder: T.replyNow, readonly: !ready, value: draft }),
        over,
        h("div.reply-tools", null, reviewButton(s), guideButton(s), button("liveRelease", { ...target, disabled: !ready }, w.release),
          draft && h("button.send", { type: "submit", disabled: !ready || !draft.trim() || !!over }, L.busy ? T.sending : T.round.sendTo(appName(s.harness))))),
      h("div.guide-slot", { id: "guide-" + s.id, k: "guide-slot" }),
      h("p.link-note", { k: "note" }, S.review.has(s.id) && T.review.draft, " ", w.esc, " ", w.permissions));
  }

  function selectLive(id) {
    if (!liveMode || L.busy || !sessionOf(id) || id === L.selected) return;
    activeGuide?.close(false);
    L.selected = id; L.manual = false; L.shown = Date.now();
    render();
  }

  async function liveAction(d, action, typed = "") {
    const s = sessionOf(d.id);
    // A click aimed at what was there a moment ago must not answer what has taken its place.
    if (!liveReady(s) || d.rev !== s.rev || d.run !== S.data.run || Date.now() - L.lastAction < 400 || Date.now() - L.shown < 400) return;
    let text = typed;
    if (action === "yes" || action === "no") {
      if (!liveQuick(s)) return;
      text = quickWords(s, action === "yes");
    }
    const release = action === "release";
    if (!release && (!text.trim() || text.length > limit())) return;
    if (release && S.drafts.get(s.id) && !globalThis.confirm(T.liveChat.discard)) return;
    L.lastAction = Date.now(); L.busy = true; L.status = null;
    activeGuide?.close(false);
    S.sending.add(s.id);
    if (S.round) S.round.busy = "send";
    render();
    let status;
    if (release) {
      try {
        const res = await fetch("api/release", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${S.token}` },
          body: JSON.stringify({ id: s.id, rev: s.rev, run: d.run }), signal: AbortSignal.timeout(6000) });
        status = res.ok ? "released" : "expired";
      } catch { status = "checkRelease"; }
    } else {
      const result = await post(s.id, text, s.rev, !!S.round);
      status = result === "sent" ? "ok" : result === "unknown" ? "unknown" : "expired";
    }
    S.sending.delete(s.id);
    if (status !== "checkRelease") L.checked = s.id;
    if (status !== "unknown" && !release) temp.set("liveReceipt", "");
    // Only what was handed over is forgotten; the rest stays in the box, or is kept when its question goes.
    if (status === "ok") { writeBox(s.id, ""); delete S.said[s.id]; }
    L.status = { kind: status, label: liveLabel(s) };
    if (S.round) S.round = null;
    await load();
    L.busy = false;
    render();
  }

  // Retain only the opaque receipt identifiers across a reload. Looking up
  // a result can never generate a reply, even after the hook has gone.
  async function liveReceipt() {
    const ref = temp.read("liveReceipt");
    if (!ref.attempt || ref.run !== S.data.run) return;
    L.checked = ref.id;
    // Keep a receipt and its label together. A delayed result can update only its
    // own notice, even after another question expires or a new answer is sent.
    const notice = L.status = { kind: "unknown", previous: true };
    try {
      const res = await fetch("api/receipt", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${S.token}` },
        body: JSON.stringify(ref), signal: AbortSignal.timeout(6000) });
      if (res.ok && (await res.json()).result === "delivered") notice.kind = "ok";
    } catch { /* still uncertain */ }
    render();
  }

  function syncLive(first) {
    const { sessions } = S.data;
    const previous = L.selected;
    if (!sessionOf(previous)) {
      if (previous && !L.busy && L.checked !== previous) {
        L.status = { kind: "expired", label: L.seen.get(previous)?.label };
      }
      if (!L.busy) { activeGuide?.close(false); S.round = null; }
      // Never replace a disappearing question with a clickable answer for a
      // different chat under the pointer. Select when coming from an empty inbox.
      if (!sessions.length) L.manual = false;
      else if (previous || L.busy) L.manual = true;
      L.selected = L.manual ? null : sessions[0]?.id;
    }
    for (const id of new Set([...S.drafts.keys(), ...Object.keys(S.said)])) {
      const now = sessionOf(id), was = L.seen.get(id);
      if (S.sending.has(id) || (now && (!was || was.rev === now.rev))) continue;
      if (S.round && id === L.selected) { activeGuide?.close(false); S.round = null; }
      keepLost(id);
    }
    const seen = new Map(sessions.map(t => [t.id, { rev: t.rev, label: liveLabel(t), question: cut(t.asks[0]?.text ?? t.lastText, 160) }]));
    // The question can disappear from /state while its receipt is still on the way.
    for (const id of S.sending) if (L.seen.has(id)) seen.set(id, L.seen.get(id));
    L.seen = seen;
    const ids = sessions.map(t => t.id + " " + t.rev).join("|");
    if (ids !== L.ids) { L.ids = ids; L.shown = Date.now(); }
    if (first) liveReceipt();
  }

  function render() {
    chat.begin();
    if (S.round?.busy) activeGuide?.close(false);
    document.documentElement.lang = S.lang;
    const page = h("div", { id: "app", class: S.problem && S.data ? "stale" : "" });
    for (const [id, client] of S.clients) {
      if (privateCopy || demoMode() || S.attempts[id] !== client.t) continue;
      page.append(h("div.inflight", { k: "pending:" + client.t.n },
        h("p", { role: "status" }, sessionOf(id)?.title || id, " · ", client.note || T.sending),
        button("stopClient", { "data-id": id, "data-v": client.t.n, disabled: !!client.note }, T.stopClient.action)));
    }
    if (privateCopy && S.data) page.append(h("div.snapshot-bar", { k: "private" },
      h("span.mode", null, T.readOnly), h("p", null, T.snapshot.notice), languages(), button("forgetSnapshot", {}, T.snapshot.close)));
    if (!S.data) page.append(trouble() ?? (privateCopy ? snapshotForm() : message("loading", T.loading)));
    else if (worker) page.append(...[trouble(),drawWorker()].filter(Boolean));
    else if (navigationPause) {
      page.append(...[trouble(), navigationNotice()].filter(Boolean));
      document.title = T.appTitle;
    }
    else if (inLesson()) {
      first ??= WaitdeckFirst({ h, button, languages });
      page.append(first.draw(T,!!teamExample()));
      document.title = T.firstTask.name + " · " + T.appTitle;
    }
    else if (S.round) page.append(...[demoMode() && h("p.demo", { k: "demo" }, T.demo,
      S.data.firstSteps && h("a", { href: "map.html" }, T.practice.mapLink)), unsaved(), trouble(), ...roundPage()].filter(Boolean));
    else if (liveMode) page.append(...[trouble(), liveInbox()].filter(Boolean));
    else if (privateCopy) {
      const [x] = view().all;
      page.append(h("main.snapshot", { k: "copy" }, h("h1", null, x.s.title),
        h("article.card.open", { "data-id": x.s.id }, asksOfCard(x),
          h("section.convo", null, h("h2", null, T.round.showWhole),
            h("div.answer.excerpt-message", { tabindex: "-1" }, markdown(x.s.lastText).map(node))),
          cardReply(x))));
    }
    else {
      const v = view(), W = v.near.filter((x) => x.b === "waiting").length;
      const ages = v.near.filter((x) => x.b !== "closed").flatMap((x) => x.s.turns.map((t) => now() - (ms(t.endedAt) || ms(t.startedAt)))).filter(Number.isFinite), span = spanFor(Math.max(0, ...ages));
      // Older self-contained exercises only ship the inbox.
      const demoBar = demoMode() && h("p.demo", { k: "demo" }, T.demo,
        lessonAvailable() && button("lesson", { class: "lesson-start", "data-v": "start" }, T.firstTask.name),
        (!demo || demo.practice) && h("a", { href: "map.html" }, T.practice.mapLink));
      if (v.all.length && !S.layout) S.layout = S.data.firstSteps || v.all.length > 4 || v.all.some(x => x.s.harness === "t3" && x.s.nav) ? "map" : "list";
      rememberNavigation();
      const map = (v.all.length || S.map.focus || filtered()) && inExplorer() && WaitdeckExplorer.draw(v, {
        S, T, h, button, appName, mode, languages, pending: browseQueue, turnNotice, nextPrompt, reason, ago,
        canTrace, traceGuide: activeGuide?.trace ? activeGuide.id : null,
        workerMode:workerMode(), workerReceipt, canLaunch,
        attention, canPrepare, requestReceipt, helperStatus, unnamedHelpers, chat: (x,list,trail) => chat.view(x,list,T,trail), roundLabel, uncertain, briefText, limit: MAX_REPLY, fold,
      });
      const parts = [demoBar, unsaved(), trouble(), map ? map.head : (v.all.length > 0 || filtered()) && header(v), adapterErrors(), missingDrafts(v)];
      if (S.missing !== S.recovery) S.recovery = null;
      if (map) parts.push(map.body);
      else if (!v.all.length) parts.push(empty());
      else parts.push(board(v, span), bottom(v));
      page.append(...parts.filter(Boolean));
      document.title = W ? `(${W}) ${T.appTitle}` : T.appTitle;
      if (T.liveWaiting(W) !== said) live.textContent = said = T.liveWaiting(W);
    }
    // Whatever you were looking at stays where it was, even if cards above it come, go or grow.
    const a = document.activeElement, held = scrollY > 8 ? (a?.closest?.(".card") ?? [...root.querySelectorAll(".card")].find((c) => c.getBoundingClientRect().bottom > 60)) : null;
    const inSight = held && held.getBoundingClientRect().bottom > 0 && held.getBoundingClientRect().top < innerHeight ? held : null, top = inSight?.getBoundingClientRect().top;
    morph(root, page);
    chat.sync(T);
    if (inExplorer()) WaitdeckExplorer.connect(root);
    // Buttons may move under a pointer when threads arrive, disappear or change.
    const layout = [...root.querySelectorAll(".card")].map(c => [c.dataset.id,
      c.querySelector("[data-act=inboxAnswer]")?.dataset.rev, c.className]);
    const ahead = root.querySelector(".priority button")?.dataset;
    const next = JSON.stringify([S.data?.run, S.lang, S.layout, layout, ahead?.id, ahead?.v, S.missing, S.recovery]);
    if (next !== quickLayout) { quickLayout = next; quickShown = Date.now(); }
    if (activeGuide) {
      if (!activeGuide.host.isConnected) activeGuide = null;
      else activeGuide.panel.update(guideSnapshot(activeGuide.id, activeGuide.trace));
    }
    if (inSight?.isConnected) { const d = inSight.getBoundingClientRect().top - top; if (Math.abs(d) > 0.5) scrollBy({ top: d, behavior: "instant" }); }
    if (a && a !== document.body && a !== document.activeElement && a.isConnected) a.focus({ preventScroll: true });
  }

  /* ---------- What the person does ---------- */

  const glide = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth");
  const headOf = (id) => cardEl(id)?.querySelector("[data-card]");
  function exitMapCard() {
    const id = S.map.focus;
    if (id) {
      S.open.delete(id);
      if (S.lastOpen === id) S.lastOpen = null;
      S.map.focus = null;
      chat.choose();
      if (priorLayout) { S.layout = priorLayout; priorLayout = null; }
    }
    return id;
  }
  function backToMap() {
    const id = exitMapCard();
    render();
    const source = [...root.querySelectorAll("[data-act=mapOpen]")].find(el => el.dataset.id === id);
    (source ?? headOf(id) ?? root.querySelector(".map-nav [aria-pressed=true]"))?.focus();
  }
  function selectBranch(key, value) {
    navigationDirty = true;
    if (key === "project") { S.map.folder = null; S.map.expanded.delete("mapFolder"); }
    Object.assign(S.map, { [key]: value, scope: key, history: null, helpers: null, trace: null, plan: null, limit: 6, briefs: 5 });
    render();
  }
  function mapOpen(d, prepare) {
    if (!inExplorer() || S.round || S.map.focus) return;
    const x = view().near.find(x => x.s.id === d.id);
    if (!x || x.s.rev !== d.rev || (S.data.run ?? "") !== (d.run ?? "")) return;
    if (prepare && (S.layout !== "agents" || !S.map.prepare || S.map.role !== d.v || !canPrepare(x.s) ||
      !briefText().trim() || briefText().length > MAX_REPLY)) return;
    reveal(d.id);
    if (prepare) { S.map.prepare = false; prepareReview(d,briefText()); }
  }
  function toggle(id, on = !S.open.has(id)) {
    if (!on && S.map.focus === id) return backToMap();
    if (on) { S.open.add(id); S.lastOpen = id; } else { S.open.delete(id); S.kept.delete(id); S.turns.delete(id); if (S.lastOpen === id) S.lastOpen = [...S.open].at(-1) ?? null; }
    render();
  }
  function switchChat(d, kind) {
    if (S.round || (kind !== "open" && !inExplorer())) return;
    const list = view().near, s = list.find(x => x.s.id === d.id)?.s;
    if (!s || d.rev !== s.rev || (S.data.run ?? "") !== (d.run ?? "")) return;
    if (kind === "child" && !s.children.some(c => c.id === d.v && !c.linked && (c.chatKey || c.turns))) return;
    if (kind === "child" && S.map.focus === s.id && chat.child === d.v) return chat.toggle("");
    if (kind === "peer") {
      const current = list.find(x => x.s.id === S.map.focus);
      if (!current || !chat.peers(current.s,list).some(x => x.s === s)) return;
      if (current.s.id === s.id && !chat.child) return chat.toggle("");
    }
    if (!inExplorer()) { priorLayout = S.layout; S.layout = "map"; }
    reveal(s.id,kind === "child" ? d.v : null);
  }

  function toParent() {
    if (!chat.child || !S.map.focus) return;
    chat.choose();
    render();
    headOf(S.map.focus)?.focus({ preventScroll:true });
  }

  function reveal(id, child = null) {
    const v = view();
    if (inExplorer()) {
      if (S.map.focus && S.map.focus !== id) S.open.delete(S.map.focus);
      chat.choose(child);
      S.map.focus = id;
    }
    if (!v.near.some(x => x.s.id === id)) S.map.scope = null;
    if (!v.shown.some((x) => x.s.id === id)) Object.assign(S, v.near.some((x) => x.s.id === id) ? { filter: "all" } : { filter: "all", project: "", agent: "", q: "" });
    S.folded.delete(sessionOf(id)?.project || "");
    toggle(id, true);
    headOf(child ?? id)?.focus({ preventScroll: true });
    cardEl(child ?? id)?.scrollIntoView({ block: "start", behavior: glide() });
  }
  function setFilter(patch, key = null) {
    navigationDirty = true;
    exitMapCard();
    if ("project" in patch) Object.assign(S.map, {scope: key ? "project" : null, project: key, folder: null, history: null, helpers: null, limit: 6, expanded:new Set()});
    S.fullQueue = false; Object.assign(S, patch); S.folded.clear(); S.kept.clear(); render();
  }
  function step(d) {
    const map = inExplorer() && !S.map.focus;
    const B = [...root.querySelectorAll(map ? ".map-thread" : "[data-card]")];
    const i = B.indexOf(map ? document.activeElement : document.activeElement?.closest?.(".card")?.querySelector("[data-card]"));
    const b = B[i < 0 ? (d > 0 ? 0 : B.length - 1) : Math.max(0, Math.min(B.length - 1, i + d))];
    if (!b) return;
    b.focus({ preventScroll: true });
    (map ? b : b.closest(".head")).scrollIntoView({ block: "nearest", behavior: "instant" });
  }
  // A try that may have arrived. "retry": asking the server again with the same number settles it. "check": only the person can, looking at the app.
  // A server that has started again does not remember the tries of the one before, so asking it settles nothing.
  function doubtOf(id) {
    const t = S.attempts[id];
    if (!t?.doubt) return null;
    return !t.cli && (t.run ?? null) === (S.data?.run ?? null) ? t.doubt : "check";
  }
  function forgetAttempt(id) { delete S.attempts[id]; temp.keep("attempts", S.attempts); }
  // Only a doubt that this server had already answered when they looked can be written over: a try still on its way proves nothing.
  function didNotArrive(id) {
    const t = S.attempts[id];
    t?.doubt === "check" && (t.run ?? null) === (S.data?.run ?? null) ? S.absent.set(id, t.n) : S.absent.delete(id);
    forgetAttempt(id);
  }
  // The draft that has gone out is done with; one that says something else stays.
  function clearDraft(id, t) { if (t && !t.round && str(S.drafts.get(id)) === t.text) writeBox(id, ""); }
  // From the card: what a round had sent is not left there as if it were still to be sent.
  function arrivedFromCard(id, t, how = "sent") {
    clearDraft(id, t);
    if (!t.round) {
      // The card answered this revision, but an independent draft from the round still belongs to the person.
      const x = view().all.find(({ s }) => s.id === id);
      if (x?.s.asks.length && sigOf(x.s) === t.rev) {
        record(strip(x)).cardHow = how;
        keepSaid();
      }
      return;
    }
    const rec = S.said[id];
    // What was changed after it went out did not go with it.
    if (rec?.sig === t.rev && ownText({ id, sig: rec.sig, all: arr(rec.asks), asks: arr(rec.asks).filter((q) => !rec.a[q.id]?.used), lang: rec.lang }) === t.text) { rec.how = how; keepSaid(); }
  }
  function setDraft(id, text, editing = false) {
    if (!text) {
      // Cutting before pasting is still editing the same review. Clearing
      // the box after delivery, on the other hand, ends that review.
      if (!editing || !S.review.has(id)) {
        delete S.draftRevs[id]; S.draftScopes.delete(id); S.guided.delete(id); S.review.delete(id);
      }
    } else if (!S.drafts.get(id)) {
      S.draftRevs[id] ??= sigOf(sessionOf(id) ?? {});
      const scope = draftScope(sessionOf(id));
      if (scope) S.draftScopes.set(id,scope);
    }
    // Keep only an empty marker (never the cut text) through a tab reload.
    if (text || (editing && S.review.has(id))) S.drafts.set(id, text);
    else S.drafts.delete(id);
    keepDrafts();
  }
  const sessionOf = (id) => arr(S.data?.sessions).find((x) => x.id === id);
  const box = (id) => cardEl(id)?.querySelector("[data-act=draft]");
  function writeBox(id, text) { setDraft(id, text); const t = box(id); if (t) t.value = text; }

  // Allow for CLI startup and the 30-minute turn limit. After a reload, only look up a receipt.
  const CLI_WAIT = 33 * MIN;
  // Long generations must not occupy every HTTP/1 connection to the local server.
  async function receipt(id, t) {
    const signal = AbortSignal.timeout(CLI_WAIT);
    const body = JSON.stringify({ id, attempt: t.n, rev: t.rev, run: t.run });
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${S.token}`, Prefer: "respond-async" };
    const pause = () => new Promise(resolve => setTimeout(resolve, 2500));
    let dropped = false;
    try {
      for (;;) {
        let r;
        try { r = await fetch("api/receipt", { method: "POST", headers, body, signal }); }
        catch (error) {
          // One lost poll of a known live client must not remove its stop button.
          if (dropped || signal.aborted || S.clients.get(id)?.t !== t) throw error;
          dropped = true;
          await pause();
          continue;
        }
        if (r.status !== 202) return r;
        const info = await r.json();
        dropped = false;
        if ((info.canStop || info.stopping) && !S.clients.has(id)) {
          S.clients.set(id, { t, note: info.stopping ? T.stopClient.wait : "" });
          render();
        }
        await pause();
      }
    } finally { if (S.clients.get(id)?.t === t) S.clients.delete(id); }
  }
  async function stopClient({ id, v }) {
    const client = S.clients.get(id), t = client?.t;
    if (!t?.cli || t.n !== v || client.note || S.attempts[id] !== t || t.run !== S.data?.run || demoMode() || privateCopy) return;
    if (!globalThis.confirm([T.stopClient.confirm, "", sessionOf(id)?.title, id].join("\n"))) return;
    client.note = T.stopClient.wait;
    render();
    try {
      const body = JSON.stringify({ id, attempt: t.n, rev: t.rev, run: t.run });
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${S.token}` };
      const r = await fetch("api/cancel", { method: "POST", headers, body, signal: AbortSignal.timeout(10000) });
      if (r.status !== 202) throw Error();
    } catch {
      client.note = T.stopClient.failed;
      if (S.clients.get(id) === client) render();
    }
  }
  async function recoverReceipt(id, t) {
    S.sending.add(id);
    let delivered = false, declined = false;
    try {
      const r = await receipt(id, t);
      const res = await r.json();
      delivered = r.ok && res?.result === "delivered";
      declined = (r.status === 404 && res?.error === "unknown_session") || (r.status === 409 && res?.detail === "not_sent") ||
        (r.ok && (res?.detail === "send_failed" || res?.result === "unsupported"));
    } catch { /* An unknown receipt stays in doubt. */ }
    S.sending.delete(id);
    if (delivered || declined) {
      if (delivered) arrivedFromCard(id, t);
      else S.notes.set(id, { bad: true, text: T.sendFailed });
      forgetAttempt(id);
    } else {
      t.doubt = "check";
      temp.keep("attempts", S.attempts);
    }
    render();
  }

  // Sends one text to one session. There is one try per session, from the card or from a round, and until it is settled
  // nothing else goes out to it. One number per try, kept with its text, so that if the page reloads
  // or the connection drops halfway, asking again gives the same answer instead of a second message. Until there is an answer
  // it is in doubt, and only a clear one takes the doubt away. `rev` = the moment of the session it answers, and it stays the
  // same however many times it is asked. A try that cannot be noted down does not go out: a reload would forget it.
  // -> "sent" | "queued" | "token" | "forbidden" | "changed" | "unknown" | "unsupported" | "unkept" | "failed"
  async function post(id, text, rev, round, requireIdle) {
    S.requests.delete(id); // a subsequent card or round supersedes the earlier notice
    const t = S.attempts[id] ??= { n: crypto.randomUUID(), text, rev, run: S.data?.run ?? null, round, requireIdle, cli: native(sessionOf(id)), over: S.absent.get(id) }, before = t.doubt;
    const settle = (doubt) => { if (!doubt) return forgetAttempt(id), true; t.doubt = doubt; return temp.keep("attempts", S.attempts); };
    if (!settle(before ?? "retry")) {
      if (before) t.doubt = before; else delete S.attempts[id];
      return "unkept";
    }
    if (liveMode) temp.set("liveReceipt", JSON.stringify({ id, attempt: t.n, rev: t.rev, run: t.run }));
    let res = null, code = 0;
    try {
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${S.token ?? ""}` };
      if (t.cli) headers.Prefer = "respond-async";
      // A lost response to a delegation may only be looked up, never sent a second time.
      const check = t.requireIdle && before;
      const body = JSON.stringify({ id, attempt: t.n, rev: t.rev, run: t.run ?? undefined,
        ...(!check && { text: t.text, over: t.over, requireIdle: t.requireIdle }) });
      let r = await fetch(check ? "api/receipt" : "api/send", { method: "POST", headers, body, signal: AbortSignal.timeout(60_000) });
      if (check && !r.ok && r.status !== 409) { settle("check"); return "unknown"; }
      if (t.cli && r.status === 202) {
        await r.json();
        r = await receipt(id, t);
        if (!r.ok && r.status !== 409) {
          const problem = await r.json();
          if (r.status !== 404 || problem?.error !== "unknown_session") return "unknown";
          settle(null);
          return "changed";
        }
      }
      code = r.status; res = await r.json().catch(() => null);
    } catch { /* told below */ }
    if (!code || (code === 200 && !res?.result)) return "unknown";
    if (typeof res?.text === "string") t.text = res.text; // what is in doubt is what another tab sent: this one never went out
    if (res?.detail === "check_thread_before_retry" || res?.error === "attempt_reused") { settle("check"); return "unknown"; }
    if (code === 200) { settle(null); return { delivered: "sent", queued: "queued", unsupported: "unsupported" }[res.result] ?? "failed"; }
    // The server did not take this one, which says nothing of an earlier one that was already in doubt. Unless it is the same
    // server, which remembers every try that may have gone out: then this one never did.
    settle(res?.detail === "not_sent" && t.run ? null : before);
    if (code === 401) { S.problem = "token"; return "token"; }
    return code === 403 ? "forbidden" : res?.error === "changed" ? "changed" : "failed";
  }
  const sendTrouble = (got, app) => ({ token: T.token, forbidden: T.sendForbidden, changed: T.sendChanged, unknown: T.sendUnknown(app), unsupported: T.sendUnsupported(app), unkept: T.sendUnkept })[got] ?? T.sendFailed;

  // A warning is not a permanent change of the draft's addressee. Keep the original revision on disk.
  // A second click only confirms that one action, in this tab, on this exact turn.
  function reviewedDraft(s, action, force = false) {
    const last = S.notes.get(s.id), elapsed = Date.now() - last?.t;
    if (!force && last?.look && elapsed >= 0 && elapsed < 1000) return false;
    if (!force && (S.draftRevs[s.id] === sigOf(s) || (last?.look === action && last.mark === mark(s) &&
      last.run === S.data.run && elapsed >= 1000 && elapsed < 5 * MIN))) return true;
    S.notes.set(s.id, { bad: true, text: T.sendChanged, look: action, mark: mark(s), run: S.data.run, t: Date.now() });
    render();
    return false;
  }
  async function send(id, quick) {
    if (S.problem || S.resuming || document.hidden) return;
    if (inExplorer() && S.map.focus && (!chat.canAct() || id !== S.map.focus)) return;
    const t = S.attempts[id]?.doubt ? S.attempts[id] : null, text = t?.text ?? quick?.text ?? str(S.drafts.get(id)), s = sessionOf(id);
    if (!text.trim() || !s || !canReply(s) || S.sending.has(id) || doubtOf(id) === "check") return;
    if (liveMode) {
      if (s.rev !== S.draftRevs[id] || (S.guided.has(id) && !globalThis.confirm([T.round.sendTo(appName(s.harness)), s.title, "", text].join("\n")))) return;
      return liveAction({ id, rev: s.rev, run: S.data.run }, "text", text);
    }
    const note = (t, bad) => S.notes.set(id, { text: t, bad, mark: mark(s), t: Date.now() });
    if (demoMode()) { note(T.sendDemo); return render(); }
    const request = !t && asksForHelper(s, text);
    if (request && !idleParent(s)) return;
    const rev = quick?.rev ?? t?.rev ?? sigOf(s);
    if (!t && (quick ? rev !== sigOf(s) : !reviewedDraft(s, "send"))) return;
    if (S.guided.has(id) && !native(s) && !t && !globalThis.confirm([T.round.sendTo(appName(s.harness)), WaitdeckExplorer.path(s, true), "", text].join("\n"))) return;
    if (!checkResume(s)) return;
    const baseline = request && { run: S.data.run, before: new Set(s.children.map(c => c.id)) };
    S.sending.add(id); S.notes.delete(id); render();
    const got = await post(id, text, rev, undefined, request || undefined), ok = got === "sent" || got === "queued";
    S.sending.delete(id);
    if (ok) {
      // Receipt for the message only. Never count it as a helper or use it to authorize a retry.
      if (baseline && got === "sent") S.requests.set(id, baseline);
      arrivedFromCard(id, t ?? { text, rev }, got);
      note(got === "queued" ? T.queuedOk(cut(text, 90)) : T.sent(cut(text, 90)));
    } else note(got === "unknown" ? unknown(s) : sendTrouble(got, appName(s.harness)), true);
    render();
    if (ok) load();
    // The next press answers what the page shows by then, so it has to be showing it.
    if (got !== "changed") return;
    await load();
    if (doubtOf(id)) { S.notes.delete(id); render(); }
    else if (!S.problem && sessionOf(id)) reviewedDraft(sessionOf(id), "send", true);
  }
  function cardDoubt(id, arrived) {
    const t = S.attempts[id];
    arrived ? forgetAttempt(id) : didNotArrive(id);
    S.notes.delete(id);
    if (arrived && t) arrivedFromCard(id, t);
    render(); box(id)?.focus();
  }

  async function toTerminal({ id, rev, run }, startYes = false) {
    const s = sessionOf(id), { R, e, ask } = here();
    if (!canOpen(s) || (R && (R.busy || unread() || e?.id !== id || changed(e) || (ask && !isDirect(e))))) return;
    if (!R && !reviewedDraft(s, "terminal")) return;
    const text = !R ? str(S.drafts.get(id)) : ask ? answerText(ask, answerOf(e, ask), e.lang ?? S.lang) : finalText(e);
    if (startYes) {
      if (!R || !canStart(s, e, ask) || rev !== s.rev || run !== S.data.run) return;
    } else if (!text.trim() || !checkResume(s, T.cli.ask)) return;
    const body = JSON.stringify({ id, rev: s.rev, run: S.data.run, startYes: startYes || undefined });
    if (R) R.busy = "terminal";
    S.sending.add(id); render();
    let opened = false;
    try {
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${S.token}` };
      const r = await fetch("api/terminal", { method: "POST", headers, body, signal: AbortSignal.timeout(25_000) });
      const reply = r.ok && await r.json();
      if (reply?.opened === true && reply.terminalKey) {
        opened = true;
        S.data.terminalId = id;
        S.data.terminalKey = reply.terminalKey;
        S.data.terminalStarted = startYes;
        if (!startYes) {
          // A competing request must never replace the first project's clipboard.
          const draft = S.terminalDraft = { key: reply.terminalKey, text, copied: false };
          await navigator.clipboard.writeText(text);
          draft.copied = true;
        }
      }
    } catch { /* Check the terminal before trying again. Never fall back to sending. */ }
    S.sending.delete(id);
    if (R) { R.busy = null; R.hint = opened ? "" : startYes ? T.resumeCheck : T.cli.failed; }
    else if (!opened) S.notes.set(id, { bad: true, text: T.cli.failed });
    else S.notes.delete(id);
    render(); load();
  }

  const ONCE = new Set(["inboxAnswer", "reviewDraft", "liveAnswer", "liveRelease", "startYes", "terminal", "deliver", "copy", "arrived", "absent", "later", "confirm", "skip", "pick", "resync", "mine", "dismiss"]); // a double click is still one
  const isMuted = key => Date.now() - S.muted[key] < 30 * DAY;
  let activeGuide = null;
  function guideButton(s) {
    if (!s?.coach || s.closed || turnNotice(s)) return null;
    return button("guide", { class: "guide-trigger", disabled: !guideSnapshot(s.id), "data-id": s.id,
      "aria-controls": S.round ? "suggestion" : `guide-${s.id}`, "aria-expanded": String(!activeGuide?.trace && activeGuide?.id === s.id) }, WaitdeckGuide.words(S.lang).guide);
  }
  // Evidence stays in the panel. As in the inbox warning, omit paths and count filtered editors anonymously.
  function guideEditors(s) {
    if (!s.coach.collisions.length) return [];
    const near = view().near.map(x => x.s), authors = new Map();
    for (const root of near) {
      authors.set(root.id, root.title);
      for (const c of root.children) authors.set(c.id, [c.title, root.title].filter(Boolean).join(" · "));
    }
    const keys = new Set(s.coach.collisions);
    const files = arr(S.data.advice).filter(a => a.code === "same_file" && keys.has(a.id));
    if (!files.length) return WaitdeckCoach.peers(s, near);
    const lines = files.slice(0, 3).map(a => {
      let outside = 0;
      const editors = [];
      arr(a.sessionIds).forEach((id, i) => {
        if (!authors.has(id)) { outside++; return; }
        const at = a.evidence?.at?.[i];
        editors.push(authors.get(id) + (Number.isFinite(ms(at)) ? " (" + T.editedAgo(ago(at)) + ")" : ""));
      });
      return [baseName(a.evidence?.path), ...editors.slice(0, 4), editors.length > 4 && "+" + (editors.length - 4),
        outside > 0 && T.otherEditors(outside)].filter(Boolean).join(" · ");
    });
    if (files.length > lines.length) lines.push("+" + (files.length - lines.length));
    return lines;
  }
  const traceOpen = id => S.map.focus ? S.map.focus === id && chat.teamOpen(id) : S.map.trace === id;
  function traceTarget(d) {
    if (!inExplorer() || S.round || worker || S.problem ||
      (S.map.focus ? d.team !== "chat" || !traceOpen(d.id) : d.team || !["map","agents"].includes(S.layout)) ||
      (S.data.run ?? "") !== (d.run ?? "")) return null;
    const s = view().near.find(x => x.s.id === d.id)?.s;
    return s?.trace && s.rev === d.rev && s.trace.stamp === d.v ? s : null;
  }
  function canTrace(s) {
    return s?.trace && (!S.map.focus || (S.map.focus === s.id && chat.canReview())) &&
      s.coach && !s.coach.input && !s.coach.permission && !s.coach.blocked &&
      !s.closed && !turnNotice(s) && !S.sending.has(s.id) && !doubtOf(s.id) && !S.problem;
  }
  function guideSnapshot(id, trace = false) {
    const s = sessionOf(id), { R, e, ask } = here();
    if (!s?.coach || turnNotice(s) || S.problem || s.closed || S.sending.has(id) || doubtOf(id) || (R && (R.busy || e?.id !== id || changed(e)))) return null;
    if (trace && (R || !traceOpen(id) || !canTrace(s))) return null;
    const muted = s.coach.collisions.filter(isMuted);
    const question = trace ? ["trace", S.data.run, s.trace.stamp, s.launch?.key, s.coach.writers, ...s.coach.collisions] : R ? ["round", ask?.id ?? null] : null;
    return { id, question, title: s.title, rev: s.rev, stateLabel: T.childState[s.state]?.(ago(s.since)),
      agents: arr(s.children).filter(c => c.state === "working").length, muted,
      peers: guideEditors(s), coach: s.coach };
  }
  function openGuide(id, trigger, trace = false) {
    // The conversation can have a review brief and a separate reply composer.
    const host = trace ? trigger.nextElementSibling :
      trigger.closest(".chat-compose, .q, .card")?.querySelector('[data-k="guide-slot"]') ?? trigger.nextElementSibling;
    if (activeGuide) {
      const same = activeGuide.host === host;
      activeGuide.close(same);
      if (same) return;
    }
    const initial = guideSnapshot(id, trace);
    if (!initial) return;
    function close(restore = true) {
      activeGuide = null;
      host.replaceChildren();
      trigger.setAttribute("aria-expanded", "false");
      if (restore) {
        if (S.round || trace) render();
        trigger.focus({ preventScroll: true });
        trigger.scrollIntoView({ block: "nearest" });
      }
    }
    function use(text) {
      const { R, e, ask } = here();
      if (guideSnapshot(id)?.rev !== initial.rev || text.length > MAX_REPLY) return false;
      const area = R ? root.querySelector(ask ? "#ra" : "[data-act=final]") : box(id);
      if (!area || area.readOnly) return false;
      const a = ask && answerOf(e, ask);
      const picked = a && (a.yes != null || a.option != null || a.done);
      if ((picked || area.value) && !globalThis.confirm(picked ? T.replyHelp.replacePick : WaitdeckGuide.words(S.lang).replace)) return false;
      if (R) {
        reopenCopy(e);
        if (ask) {
          // A proposal never carries an earlier yes, done or option along with it.
          record(e).a[ask.id] = { text };
        } else {
          const rec = record(e);
          rec.base = baseOf(e);
          rec.text = text;
        }
        R.hint = "";
        keepSaid();
      } else {
        S.guided.add(id);
        S.review.delete(id);
        S.draftRevs[id] = initial.rev;
        writeBox(id, text);
      }
      area.value = text;
      close(false);
      render();
      area.focus();
      return true;
    }
    trigger.setAttribute("aria-expanded", "true");
    const { R, ask } = here();
    const questions = arr(sessionOf(id).asks);
    const kind = R ? ask?.kind ?? "review" : questions.length > 1 ? "multiple" : questions[0]?.kind;
    const transfer = !trace && (R || canReply(sessionOf(id))) ? use : null;
    // A trace can only transfer the visible text into a separate draft.
    // It has no launch or send capability of its own.
    const trail = trace && sessionOf(id).trace, review = trace && WaitdeckExplorer.reviewable(sessionOf(id));
    const workerDraft = trace && canLaunch(sessionOf(id)) ? text => {
      const current = guideSnapshot(id,true);
      if (current?.rev!==initial.rev || JSON.stringify(current.question)!==JSON.stringify(initial.question)) return false;
      return newWorker(null,sessionOf(id),text,review ? "WD1-"+trail.task+"."+trail.version : null,
        suggestion(false).text.trim());
    } : null;
    function suggestion(quiet) {
      if (!trace) return { quiet, adjust:T.replyHelp.adjust, text:kind ? T.replyHelp[kind] ?? T.replyHelp.open : null };
      const w = T.explorer.trace, end = WaitdeckGuide.words(S.lang).scope;
      const ref = review && "WD1-" + trail.task + "." + trail.version;
      const text = review ? [w.check, w.format, end, ref] : [w.consult, end];
      return { quiet, trace, review, adjust:T.replyHelp.adjust, text:text.join("\n\n"),
        hint:workerDraft ? (demoMode() ? T.firstTask.badge : T.worker.context) : review ? w.paste : w.verify,
        valid:value => value.trim() && (!ref || WaitdeckCoach.reference(value) === ref) };
    }
    const mount = (quiet) => WaitdeckGuide.mount(host, initial, {
      lang: S.lang, close, use: workerDraft || transfer, useLabel: workerDraft && T.worker.new,
      reply: suggestion(quiet),
      mute(ids, on) {
        for (const key of ids) { if (on) S.muted[key] = Date.now(); else delete S.muted[key]; }
        store.set("muted", S.muted);
        render();
      },
    });
    activeGuide = { id, host, trace, panel: mount(false), close, showMessage: !!R,
      translate() {
        // Use the original revision. A language change cannot authorise an obsolete draft.
        const area = host.querySelector("textarea"), editing = document.activeElement === area;
        const expanded = host.querySelector("details").open, stale = this.panel.stale;
        this.panel = mount(true);
        if (stale) this.panel.update(null);
        host.querySelector("details").open = expanded;
        if (editing) {
          const next = host.querySelector("textarea");
          next.focus({ preventScroll: true });
          next.setSelectionRange?.(area.selectionStart, area.selectionEnd, area.selectionDirection);
        }
      },
    };
    if (!trace && !R && S.turns.has(id)) {
      const latest = withKeys(arr(sessionOf(id).turns)).at(-1);
      if (latest) S.turns.get(id).add(latest.key);
    }
    render();
    if (R) alignMessage();
    // Fit the relevant passage and draft actions together, even with the inbox bar pinned.
    const source = trace ? host : R ? host.closest(".context") : [...host.closest(".card").querySelectorAll(".convo .answer")].at(-1) ?? host;
    const top = source.getBoundingClientRect().top - 10;
    const bar = root.querySelector("nav.bar")?.getBoundingClientRect();
    const edge = bar && bar.bottom === innerHeight ? bar.top : innerHeight;
    const bottom = host.querySelector(".guide-actions").getBoundingClientRect().bottom + 12 - edge;
    if (bottom > 0 || top < 0) {
      // A long conversation ends at the reply box. In a round the source has its own scroll.
      const offset = R ? Math.min(top, Math.max(bottom, 0)) : Math.max(bottom, Math.min(top, 0));
      scrollBy({ top: offset, behavior: "instant" });
    }
  }
  const ACT = {
    liveCopy: async () => {
      if (!liveMode || !S.data) return;
      try { await navigator.clipboard.writeText(S.data.live.command); L.copied = true; }
      catch { L.status = { kind: "copyFailed" }; }
      render();
    },
    liveLostCopy: async d => {
      const x = L.lost.find(x => x.key === d.v);
      if (!x) return;
      try { await navigator.clipboard.writeText(x.text); L.copied = x.key; }
      catch { L.status = { kind: "copyFailed" }; }
      render();
    },
    liveLostDrop: d => { L.lost = L.lost.filter(x => x.key !== d.v); render(); },
    liveChat: d => selectLive(d.id),
    liveAnswer: d => liveAction(d, d.v),
    inboxAnswer: answerFromCard,
    customReply: d => box(d.id)?.focus(),
    reviewDraft: d => prepareReview(d),
    lesson: (d, ev) => { if (ev.detail <= 1) lessonAction(d.v); },
    liveRelease: d => liveAction(d, "release"),
    liveOption: d => {
      const s = sessionOf(d.id), o = s?.asks[0]?.options[d.v];
      if (!liveReady(s) || d.rev !== s.rev || !o || S.drafts.get(d.id)) return;
      writeBox(d.id, o.text); render(); box(d.id)?.focus();
    },
    forgetSnapshot: () => { if (privateCopy) location.reload(); },
    workerNew: d => newWorker(d),
    workerFor: d => {
      const s=sessionOf(d.id);
      if (s && s.rev===d.rev && (S.data.run??"")===(d.run??"") && S.open.has(d.id)) newWorker(d,s);
    },
    workerPick: d => {
      const j = worker, x = j?.options.find(x=>x.id===d.id);
      if (!x || j.from || !sameWorker(x)) return;
      j.from=x;
      showWorker(true);
    },
    workerRole: d => {
      const j = worker;
      if (!j?.from || j.busy || j.ref || j.confirmation || !["review","compare","custom"].includes(d.v) || j.role===d.v) return;
      if (j.text.trim() && j.text.trim()!==j.base && !globalThis.confirm(WaitdeckGuide.words(S.lang).replace)) return;
      j.role=d.v; j.included=false; j.withResult=false;
      j.base=d.v==="custom" ? "" : T.worker[d.v];
      j.text=j.base ? j.base+"\n\n" : "";
      showWorker(true);
    },
    workerInclude: () => includeContext(false),
    workerResult: () => includeContext(true),
    workerEdit: () => {
      if (!worker?.confirmation || worker.busy || worker.result) return;
      worker.confirmation=null;
      showWorker(true);
    },
    workerClose: leaveWorker, workerOpen:openWorker, workerNative:askParent,
    workerPrepare:prepareWorker, workerStart:launchWorker,
    guide: (d, ev) => openGuide(d.id, ev.target.closest("button")),
    toggle: (d, ev) => {
      const i = ev.target.closest(".bar")?.dataset.turn, s = i != null && arr(S.data.sessions).find((x) => x.id === d.id);
      const current = sessionOf(d.id);
      if (!s && !S.open.has(d.id) && current?.chatKey && S.layout === "list") {
        return switchChat({id:d.id, rev:current.rev, run:S.data.run}, "open");
      }
      if (s) S.turns.set(d.id, (S.turns.get(d.id) ?? new Set()).add(withKeys(arr(s.turns))[i]?.key)); // pressing a bar opens that turn
      toggle(d.id, s ? true : undefined);
      headOf(d.id)?.focus({ preventScroll: true });
      if (s) cardEl(d.id)?.querySelector(`li[data-turn="${i}"]`)?.scrollIntoView({ block: "nearest", behavior: glide() });
    },
    reveal: (d) => reveal(d.id),
    priority: inspectPriority,
    recovery: () => { S.recovery = S.recovery === S.missing ? null : S.missing; render(); },
    filters: () => { S.filters = !S.filters; render(); },
    expandQueue: () => { S.fullQueue = !S.fullQueue; render(); },
    queueOpen: () => { S.queueOpen = !S.queueOpen; render(); },
    notesOpen: () => {
      S.notesOpen = !S.notesOpen;
      render();
      const target = S.notesOpen ? document.getElementById("adv") : root.querySelector(".layouts [data-act=notesOpen]");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest", behavior: glide() });
    },
    barOpen: () => { S.barOpen = !S.barOpen; render(); },
    layout: d => {
      navigationDirty = true;
      exitMapCard();
      S.layout = d.v;
      if (inExplorer()) S.filter = "all";
      S.map.prepare = false;
      render();
      if (inExplorer()) root.querySelector(".map-nav [aria-pressed=true]")?.focus({preventScroll:true});
    },
    navReset: () => {
      if (!navigationPause || S.problem) return;
      const stale = navigationPause === "stale";
      navigationPause = null;
      if (stale) {
        S.layout = "map";
        S.open.clear(); S.lastOpen = null; S.map.prepare = false;
        exploring = true;
        saveLocation("");
        ACT.clear();
      } else {
        navigationDirty = true;
        render();
      }
      root.querySelector(".map-nav [aria-pressed=true], .tabs [aria-pressed=true]")?.focus({preventScroll:true});
    },
    mapProject: d => selectBranch("project", d.v),
    mapWhole: d => { if (d.id === S.map.project) selectBranch("project", d.id); },
    mapFolder: d => {
      if (d.id && d.id !== S.map.project) return;
      if (d.v === "*") ACT.mapWhole(d);
      else selectBranch("folder", d.v);
    },
    mapExpand: d => {
      if (!S.map.expanded.delete(d.v)) S.map.expanded.add(d.v);
      render();
    },
    mapSlice: d => {
      if (S.map.project !== d.id || S.map.folder !== d.v) return;
      selectBranch("folder", d.v);
      root.querySelector(".scope button")?.focus({preventScroll:true});
    },
    mapSearchAll: () => {
      setFilter({project:"", agent:""});
      document.getElementById("q")?.focus();
    },
    mapMore: () => { S.map.limit += 10; render(); },
    mapTrace: d => {
      if (S.map.focus || !traceTarget(d)) return;
      S.map.trace = S.map.trace === d.id ? null : d.id;
      S.map.plan = null;
      render();
    },
    traceMember: d => {
      const s = traceTarget(d);
      if (!s || !traceOpen(d.id)) return;
      const c = s.children.find(x => x.id === d.step);
      if (!c) return;
      if (c.linked) openWorker({id:c.id,v:s.id,run:d.run});
      else switchChat({id:s.id,rev:s.rev,run:d.run,v:c.id},"child");
    },
    tracePlan: d => {
      if (!traceTarget(d) || !traceOpen(d.id)) return;
      S.map.plan = S.map.plan === d.id ? null : d.id;
      render();
    },
    traceBrief: (d, ev) => {
      if (!traceOpen(d.id) || !canTrace(traceTarget(d))) return;
      openGuide(d.id, ev.target.closest("button"), true);
    },
    mapHelpers: d => {
      if (S.layout !== "map" || !view().near.some(x => x.s.id === d.id && x.s.rev === d.rev)) return;
      S.map.helpers = S.map.helpers === d.id ? null : d.id;
      render();
    },
    mapFinished: d => { S.map.history = d.v === "expand"; render(); },
    mapOpen: d => mapOpen(d, false),
    mapBack: backToMap,
    chatOpen: d => switchChat(d,"open"),
    chatSwitch: d => switchChat(d,"peer"),
    chatChild: d => switchChat(d,"child"),
    chatParent: toParent,
    chatThreads: () => chat.toggle("threads"),
    chatDetails: () => chat.toggle("details"),
    chatRetry: () => chat.move("retry"),
    chatOlder: () => chat.move("older"),
    chatNewer: () => chat.move("newer"),
    chatLatest: () => chat.move("latest"),
    chatJump: () => chat.jump(),
    hideRequest: d => { S.requests.delete(d.id); render(); },
    mapBrief: () => { S.map.briefs = 5; S.map.copied = null; S.map.prepare = !S.map.prepare; render(); },
    mapMoreBriefs: () => { S.map.briefs += 10; render(); },
    mapRole: d => { S.map.role = d.v; S.map.copied = null; render(); },
    mapCopy: async d => {
      const field = root.querySelector(".agent-sample textarea");
      if (!field || field.dataset.v !== d.v || !field.value.trim()) return;
      const text = field.value;
      let ok;
      try { await navigator.clipboard.writeText(text); ok = true; }
      catch { ok = false; }
      if (!field.isConnected || field.value !== text) return;
      S.map.copied = ok; render();
      if (!ok) { field.focus(); field.select(); }
    },
    mapPrepare: d => mapOpen(d, true),
    teamConflict: inspectConflict,
    teamAsk: d => {
      const item = pending(view(), d.id)[0];
      if (!S.round && S.layout === "team" && item?.s.id === d.id && item.s.rev === d.rev && !item.r.blocked && !turnNotice(item.s)) startRound(d.id);
    },
    showAdvice: () => {
      const title = document.getElementById("adv");
      title?.focus({ preventScroll: true });
      title?.scrollIntoView({ block: "start", behavior: glide() });
    },
    foldProject: ({ id }) => {
      if (!S.folded.delete(id)) S.folded.add(id);
      render();
    },
    filter: (d) => { setFilter({ filter: d.v }); if (d.go) root.querySelector(".deck")?.scrollIntoView({ block: "start", behavior: glide() }); },
    clear: () => {
      setFilter({ filter: "all", project: "", agent: "", q: "" });
      root.querySelector(".tabs [aria-pressed=true], .map-nav [aria-pressed=true]")?.focus({ preventScroll: true });
    },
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
    unmute: () => { for (const a of adviceList(view()).muted) delete S.muted[a.id]; store.set("muted", S.muted); render(); root.querySelector("[data-act=mute]")?.focus({ preventScroll: true }); },
    advice: () => { S.allAdvice = !S.allAdvice; render(); },
    closed: () => { S.showClosed = !S.showClosed; render(); },
    hand: (d) => {
      const s = arr(S.data.sessions).find((x) => x.id === d.id); if (!s) return;
      const known = new Set(S.data.sessions.map((x) => x.id));
      S.hand = Object.fromEntries(Object.entries(S.hand).filter(([id]) => known.has(id))); S.hand[d.id] = [mark(s), d.v];
      store.set("hand", S.hand);
      if (d.v === "done" && S.map.focus === d.id) return backToMap();
      S.kept.add(d.id); if (d.v === "done") S.open.delete(d.id); render(); headOf(d.id)?.focus({ preventScroll: true });
    },
    stopClient, copyHeld,
    round: (d) => startRound(d.id),
    threads: () => {
      const { R } = here();
      R.threads = !R.threads;
      render();
      if (R.threads) root.querySelector(".track .here")?.scrollIntoView({ block: "nearest" });
    },
    jump: (d) => {
      const { R } = here(), to = Number(d.v);
      if (!R || R.busy || !Number.isInteger(to) || to < 0 || to >= R.queue.length || OVER.has(R.queue[to].how)) return;
      if (to === R.at) {
        R.threads = false;
        render();
        return focusRound();
      }
      goTo(to, resumeAt(R.queue[to]));
    },
    pick: (d) => choose(d.v),
    confirm, skip, back, leave, deliver, resync,
    dismiss: () => {
      const { R, e } = here();
      if (R.busy || !dismissible(e)) return;
      ACT.hand({ id: e.id, v: "done" });
      R.queue.splice(R.at--, 1); R.full = false;
      nextAgent();
    },
    dropLost: (d) => {
      if (!d.id) { delete record(here().e).lost; keepSaid(); render(); return focusRound(); }
      const rec = S.said[d.id], s = sessionOf(d.id);
      if (s && recordOf(s)?.cardHow) S.said[d.id] = { scope:rec.scope, sig: rec.sig, asks: rec.asks, lang: rec.lang, a: {}, cardHow: rec.cardHow };
      else if (receiptOf(s)) delete S.said[d.id];
      else if (arr(s?.asks).length) delete rec.lost;
      else delete S.said[d.id];
      keepSaid(); render(); headOf(d.id)?.focus({ preventScroll: true });
    },
    copy: () => copyReply(false),
    terminal: d => toTerminal(d),
    startYes: d => toTerminal(d, true),
    later: () => { const { R, e } = here(); if (R.busy) return; if (e.how !== "copied") e.how = "left"; nextAgent(); },
    arrived: () => { const { R, e } = here(); if (R.busy || unread() || S.sending.has(e.id)) return; const other = apart(e), t = S.attempts[e.id]; forgetAttempt(e.id); settled(e, "sent", other, t); },
    absent: () => { const { R, e } = here(); if (R.busy || S.sending.has(e.id)) return; didNotArrive(e.id); goTo(R.at, resumeAt(e)); },
    mine: () => { const { e } = here(), rec = record(e); rec.base = baseOf(e); keepSaid(); render(); document.getElementById("rq")?.focus({ preventScroll: true }); },
    cardArrived: (d) => cardDoubt(d.id, true), cardAbsent: (d) => cardDoubt(d.id, false),
    full: () => {
      S.round.full = !messageOpen();
      if (activeGuide) activeGuide.showMessage = false;
      render();
      if (S.round.full) {
        alignMessage();
        document.getElementById("wh")?.focus({ preventScroll: matchMedia("(min-width: 821px)").matches });
      }
      else if (document.activeElement === document.body) document.getElementById("rq")?.focus();
    },
    continue: (d) => { writeBox(d.id, T.continueWord); render(); box(d.id)?.focus(); },
  };

  document.addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-act]");
    if (!el || ev.target.closest("a") || /^(INPUT|SELECT|TEXTAREA|FORM)$/.test(el.nodeName) ||
        (ev.detail > 1 && (ONCE.has(el.dataset.act) || el.dataset.act.startsWith("worker")))) return;
    if (!String(getSelection()).trim() || el.nodeName === "BUTTON") ACT[el.dataset.act]?.(el.dataset, ev);
  });
  document.addEventListener("submit", (ev) => { ev.preventDefault(); if (privateCopy) reviewSnapshot(); else send(ev.target.dataset.id); });
  document.addEventListener("input", (ev) => {
    const { act, id } = ev.target.dataset;
    if (act === "workerFilter" && worker && !worker.from) {
      worker.query=ev.target.value; render();
    }
    else if (act === "workerText" && worker?.from && !worker.busy && !worker.confirmation) {
      worker.text=ev.target.value; render();
    }
    else if (act === "lessonText" && inLesson()) { first.edit(ev.target.value); render(); }
    else if (act === "mapSample") { S.map.samples[ev.target.dataset.v] = ev.target.value; S.map.copied = null; render(); }
    else if (act === "traceCriterion") {
      const s = traceTarget(ev.target.dataset);
      if (!traceOpen(id) || S.map.plan !== id || !s?.trace.task) return;
      const key = WaitdeckExplorer.leadKey(S.data.run, s.trace.task), text = ev.target.value.slice(0,500);
      if (text) S.map.criteria.set(key, text); else S.map.criteria.delete(key);
    }
    else if (act === "traceLead") {
      const d = ev.target.dataset, s = traceTarget(d), value = ev.target.value;
      if (!traceOpen(id) || S.map.plan !== id || !s?.trace.deliveries.includes(d.step) ||
        (value && !WaitdeckExplorer.leads(s).some(c => c.id === value))) return;
      const key = WaitdeckExplorer.leadKey(S.data.run, d.step);
      if (value) S.map.leads.set(key, value); else S.map.leads.delete(key);
      render();
    }
    else if (act === "search") setFilter({ q: ev.target.value });
    else if (act === "draft") { setDraft(id, ev.target.value, true); if (!S.sending.has(id)) S.notes.delete(id); render(); }
    else if (act === "answer") {
      const { R, e, ask } = here(), a = answerOf(e, ask);
      reopenCopy(e);
      delete a.done;
      a.text = ev.target.value;
      R.hint = ""; keepSaid(); render();
    }
    else if (act === "final") {
      const { R, e } = here(), rec = record(e);
      reopenCopy(e);
      rec.base = baseOf(e); rec.text = ev.target.value;
      R.hint = ""; keepSaid(); render();
    }
    else if (act === "mapFolder" || act === "mapProject") ACT[act]({id, v: ev.target.value});
    else if (act === "project" && keyedProjects()) {
      setFilter({ project:"" }, ev.target.value || null);
    }
    else if (act === "project" || act === "agent") setFilter({ [act]: ev.target.value });
    else if (act === "lang") { store.set("lang", ev.target.value); speak(ev.target.value); }
  });
  document.addEventListener("keydown", (ev) => {
    if (worker) {
      if (!composing(ev) && ev.key==="Escape" && !ev.repeat) {
        ev.preventDefault();
        if (worker.confirmation && !worker.result) ACT.workerEdit(); else leaveWorker();
      }
      if (ev.key==="Enter" && ev.repeat && ev.target.nodeName==="BUTTON") ev.preventDefault();
      return;
    }
    if (navigationPause || inLesson()) return;
    if ((privateCopy && !S.data) || ev.target.nodeName === "SELECT") return;
    if (ev.target.closest?.(".guide")) return;
    if (ev.key === "Escape" && !composing(ev) && !ev.repeat) {
      if (S.round?.threads) {
        ev.preventDefault();
        ACT.threads();
        return root.querySelector(".thread-toggle")?.focus();
      }
      if (activeGuide) { ev.preventDefault(); return activeGuide.close(); }
    }
    if (S.round && S.data) return roundKey(ev);
    if (ev.ctrlKey || ev.metaKey || ev.altKey || composing(ev)) return;
    const t = ev.target, area = t.nodeName === "TEXTAREA", id = t.closest?.(".card")?.dataset.id;
    if (area) {
      if (t.dataset.act === "mapSample") return;
      if (ev.key === "Enter" && !ev.shiftKey && t.dataset.act === "draft" && !t.hasAttribute("readonly")) {
        ev.preventDefault();
        if (!ev.repeat) send(id);
      }
      else if (ev.key === "Escape") headOf(id)?.focus({ preventScroll: true }); // first out of the box, then closes the card
      return;
    }
    if (t.id === "q") {
      if (ev.key === "Escape") { ev.preventDefault(); if (S.q) setFilter({ q: "" }); else t.blur(); }
      else if (ev.key === "Enter" || ev.key === "ArrowDown") { ev.preventDefault(); (root.querySelector(".map-thread") ?? root.querySelector("[data-card]"))?.focus(); }
      return;
    }
    if (t.nodeName === "SELECT" || !S.data) return;
    if (ev.key === "Enter" && ev.repeat) return ev.preventDefault();
    if (ev.key === "j") step(1);
    else if (ev.key === "k") step(-1);
    else if (ev.key === "/") { S.filters = true; render(); const q = document.getElementById("q"); q?.focus(); q?.select(); }
    else if (!liveMode && ev.key === "a") startRound();
    else if (ev.key === "r" && id) { if (!S.open.has(id)) toggle(id, true); box(id)?.focus(); }
    else if (ev.key === "Escape" && S.map.focus && chat.panel) chat.toggle("");
    else if (ev.key === "Escape" && S.map.focus && chat.child) toParent();
    else if (ev.key === "Escape" && S.map.focus) backToMap();
    else if (ev.key === "Escape" && S.map.trace && ["map","agents"].includes(S.layout)) {
      const opener = [...root.querySelectorAll("[data-act=mapTrace]")].find(el => el.dataset.id === S.map.trace);
      S.map.trace = S.map.plan = null; render(); opener?.focus();
    }
    else if (ev.key === "Escape" && S.layout === "map" && S.map.helpers) {
      const opener = [...root.querySelectorAll("[data-act=mapHelpers]")].find(el => el.dataset.id === S.map.helpers);
      S.map.helpers = null; render(); opener?.focus();
    }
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
      else { data = await r.json().catch(() => null); if (!Array.isArray(data?.sessions) || !!data.live !== liveMode) problem = "bad"; }
    } catch { problem = "stopped"; } finally { flying--; }
    if (old()) return;
    S.problem = problem;
    if (!problem) { S.resuming = false; accept(data); }
    render();
  }
  function accept(data) {
    if (S.data) for (const { s } of view().shown) if (S.open.has(s.id)) S.kept.add(s.id); // an open card does not vanish under your hands
    const first = !S.data;
    S.data = data; S.readAt = Date.now();
    if (liveMode) return syncLive(first);
    if (!memoryOnly && !demoMode()) separateDrafts(data);
    if (S.map.leads.size || S.map.criteria.size) WaitdeckExplorer.prunePlan(S.map, data);
    if (!memoryOnly && !(first && data.demo && fromSampleMap())) checkNavigation(first);
    // Restore only the notice. The server still owns the receipt and no
    // command, attempt or draft is reconstructed from it.
    if (first && !memoryOnly && !demoMode() && data.repliesEnabled) for (const s of data.sessions) {
      if (s.harness === "t3" && s.nativeRequested && s.turnReceipt === "delivered")
        S.requests.set(s.id, {run:data.run, before:new Set(s.children.map(c => c.id))});
    }
    for (const [id, req] of S.requests) {
      const s = sessionOf(id);
      if (!s || s.closed || req.run !== data.run || s.children.some(c => !c.linked && !c.parentId && !c.indirect && !req.before.has(c.id))) S.requests.delete(id);
    }
    if (S.terminalDraft && S.terminalDraft.key !== data.terminalKey) delete S.terminalDraft;
    if (first && !demoMode()) for (const [id, t] of Object.entries(S.attempts)) {
      if (t?.cli && t.run && t.run === data.run && t.doubt === "retry") recoverReceipt(id, t);
    }
    for (const [id, n] of S.notes) { const s = data.sessions.find((x) => x.id === id); if (!n.bad && (!s || mark(s) !== n.mark || Date.now() - n.t > MIN)) S.notes.delete(id); }
  }

  if (!globalThis.WAITDECK_I18N[S.lang]) speak(S.lang);
  addEventListener("resize", () => { if (inExplorer()) WaitdeckExplorer.connect(root); });
  addEventListener("storage", (ev) => { const to = ev.key === "waitdeck.lang" && LANGS.known(store.get("lang", null)); if (to) speak(to); }); // chosen in another tab, or in the page around the demo
  if (privateCopy) {
    takeToken();
    if (!S.token) S.problem = "token";
    render();
  } else if (demo) { accept(demo); render(); setInterval(() => document.hidden || render(), 5000); }
  else {
    takeToken(); render(); load();
    addEventListener("hashchange", () => takeToken() && load());
    let idle = 0; // with a wrong key there is no hurry
    setInterval(() => { if (!document.hidden && !flying && (S.problem !== "token" || ++idle % 6 === 0)) load(); }, liveMode ? 1000 : 2500);
    function suspend() {
      used = ++asked; // a poll started before the pause cannot rearm a reply
      S.resuming = true;
      chat.suspend();
    }
    document.addEventListener("visibilitychange", () => document.hidden ? suspend() : load());
    addEventListener("pagehide", suspend);
    addEventListener("pageshow", e => { if (e.persisted && !document.hidden && S.resuming && !flying) load(); });
  }
})();
