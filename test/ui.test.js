import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import "../ui/i18n.js";
import "../ui/app.js";

const { normalise, reading, bucket, byUrgency, roundOf, matches, figure, dur, spanFor, place, ticks, safeUrl, appUrl, tomorrow, markdown, gist, mark } = globalThis.WaitdeckUI;
const { en, es } = globalThis.WAITDECK_I18N;
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const session = (over = {}) => normalise({ id: "t3:1", title: "A", project: "p", state: "done", since: "2026-01-01T10:00:00Z", urgency: { level: 2, code: "decide", due: null, quote: "" }, ...over });

// The kind may differ: Spanish needs a plural where English does not.
test("both languages have the same keys", () => {
  const shape = (o, at = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? shape(v, `${at}${k}.`) : [at + k])).sort();
  assert.deepEqual(shape(es), shape(en));
});

test("every code of the contract has a sentence", () => {
  for (const T of [en, es]) {
    for (const c of ["permission", "input", "cut_quota", "cut_connection", "cut", "queued_unsent", "confirm", "approval", "decide", "your_step", "needs_something", "tell", "question", "unknown"]) assert.ok(T.reason[c], c);
    for (const c of ["edit", "command", "search_files", "search_web", "subagent", "thinking", "compacting", "writing", "tool", "starting"]) assert.ok(T.activity[c](null) && T.activity[c]("x"), c);
    for (const c of ["same_file", "waiting_long", "quota_out", "quota_near", "no_review", "compacted"]) assert.ok(T.adv[c], c);
    for (const c of ["format_changed", "not_running", "unreadable", "timeout", "other"]) assert.ok(T.adapterError[c], c);
  }
});

test("durations", () => {
  assert.deepEqual(figure(12 * MIN, en), ["12", en.min(12)]);
  assert.match(figure(96 * MIN, en).join(" "), /^1 .*36$/);
  assert.match(figure(61 * MIN, en).join(" "), /01$/);
  assert.equal(figure(25 * HOUR, en)[0], "1");
  assert.match(dur(143 * MIN, en), /^2 h 23 min$/);
  assert.equal(dur(NaN, en), "?");
});

test("the ruler: now is at the right, older is further left, marks never collide", () => {
  assert.equal(place(0, DAY), 1);
  assert.equal(place(DAY, DAY), 0);
  assert.equal(place(9 * DAY, DAY), 0);
  assert.ok(place(HOUR, DAY) > place(3 * HOUR, DAY));
  assert.equal(spanFor(2 * HOUR), 3 * HOUR);
  assert.equal(spanFor(400 * DAY), 30 * DAY);
  for (const width of [330, 620]) for (const span of [3 * HOUR, DAY, 3 * DAY, 30 * DAY]) {
    const xs = ticks(span, width).map((a) => place(a, span) * width);
    assert.ok(xs.length >= 2, `${span} in ${width}`);
    xs.forEach((x, i) => i && assert.ok(xs[i - 1] - x >= 24));
  }
});

test("order: level, then what is stopped mid-task, then the date, then the most recent", () => {
  const x = (id, level, more = {}, since = "2026-01-01T10:00:00Z") => ({ s: { id, since }, r: { level, due: null, ...more } });
  const list = [x("rush", 1), x("old", 2), x("new", 2, {}, "2026-01-01T12:00:00Z"), x("due", 3, { due: "2026-01-02" }), x("late", 3, { due: "2026-01-01" }), x("blocked", 3, { blocked: true })];
  assert.deepEqual(list.sort(byUrgency).map((e) => e.s.id), ["blocked", "late", "due", "new", "old", "rush"]);
});

test("the round: most urgent agent first, questions as they were written, and only those that wait with something to ask", () => {
  const ask = (id) => ({ id, kind: "open", text: `${id}?`, options: [], due: null });
  const x = (id, level, asks, b = "waiting") => ({ s: session({ id, asks }), r: { level, due: null }, b });
  const list = [x("calm", 1, [ask("c")]), x("mute", 3, []), x("busy", 3, [ask("z")], "working"), x("rush", 3, [ask("b"), ask("a")]), x("mid", 2, [ask("m")])];
  const ids = (o) => roundOf(list, o).map((e) => e.s.id);
  assert.deepEqual(ids(), ["rush", "mid", "calm"]);
  assert.deepEqual(roundOf(list)[0].s.asks.map((a) => a.id), ["b", "a"]);
  assert.deepEqual(ids({ first: "calm" }), ["calm", "rush", "mid"]);
  assert.deepEqual(ids({ skip: (s) => s.id === "rush" }), ["mid", "calm"]);
  assert.deepEqual(ids({ first: "gone" }), ["rush", "mid", "calm"]);
});

test("a session with a stuck helper still asks its own questions, under its own id", () => {
  const s = session({ asks: [{ id: "q", kind: "yesno", text: "Merge?", options: [] }], children: [{ id: "t3:kid", title: "Kid", state: "waiting_permission" }], urgency: { level: 3, code: "permission", childId: "t3:kid" } });
  const r = reading(s, {}), [one] = roundOf([{ s, r, b: bucket(s, r) }]);
  assert.equal(one.s.id, "t3:1");
  assert.equal(one.r.blocked, true);
});

test("a permission is never hidden, neither by a mark by hand nor by being closed", () => {
  const s = session({ state: "waiting_permission", closed: true, urgency: { level: 0, code: "permission" } });
  const r = reading(s, { "t3:1": [mark(s), "done"] });
  assert.equal(r.blocked, true);
  assert.equal(bucket(s, r), "waiting");
});

test("a mark by hand lasts as long as the state it was made on", () => {
  const s = session(), hand = { "t3:1": [mark(s), "done"] };
  assert.equal(bucket(s, reading(s, hand)), "done");
  const later = session({ since: "2026-01-01T11:00:00Z" });
  assert.equal(bucket(later, reading(later, hand)), "waiting");
});

test("a helper that is stuck brings its parent up", () => {
  const s = session({ state: "working", urgency: { level: null, code: "working" }, children: [{ id: "c", title: "Kid", state: "waiting_input", since: "2026-01-01T10:05:00Z" }] });
  const r = reading(s, {});
  assert.deepEqual([r.level, r.code, r.quote, bucket(s, r)], [3, "helper_input", "Kid", "waiting"]);
});

test("a session with missing fields does not break the page", () => {
  const s = normalise({ id: 7 });
  assert.equal(s.title, "7");
  assert.equal(bucket(s, reading(s, {})), "unknown");
});

test("search ignores accents and case, and wants every word", () => {
  const s = session({ title: "Página de pago", model: "Opus" });
  assert.ok(matches(s, "PAGINA opus", "T3 Code"));
  assert.ok(!matches(s, "pagina codex", "T3 Code"));
});

test("only http and https links", () => {
  assert.equal(safeUrl("https://example.com/a"), "https://example.com/a");
  for (const u of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "vscode://x", "nope", null]) assert.equal(safeUrl(u), null);
  assert.deepEqual(markdown("[go](javascript:alert)")[0], ["p", null, ["span", null, "go"]]);
});

test("Markdown becomes a tree, and HTML stays text", () => {
  assert.deepEqual(markdown("<b>x</b>"), [["p", null, "<b>x</b>"]]);
  assert.deepEqual(markdown("**a** `b*c*`"), [["p", null, ["strong", null, "a"], " ", ["code", null, "b*c*"]]]);
  assert.deepEqual(markdown("snake_case_name and 2*3*4"), [["p", null, "snake_case_name and 2*3*4"]]);
  assert.deepEqual(markdown("1. a\n   - x\n2. b")[0].slice(2).map((n) => n[1]?.class ?? ""), ["", "deep dot", ""]);
  assert.deepEqual(markdown("## T\n- a\n- b").map((n) => n[0]), ["h5", "ul"]);
  assert.deepEqual(markdown("```\n<x>\n**y**"), [["pre", { tabindex: "0" }, ["code", null, "<x>\n**y**"]]]);
  assert.equal(markdown("|a|b|\n|-|-|\n|1|2|")[0][0], "p");
  assert.deepEqual(markdown("|a|b|\n|--|--|\n|1|2|")[0][1], { class: "table", tabindex: "0" });
  assert.equal(gist("# Title\n\nFirst **thing**\nhere.\n\nSecond."), "First thing here.");
});

test("odd Markdown ends, and fast", () => {
  const t0 = performance.now();
  for (const c of ["*", "_", "`", "[", "|", "> ", "- ", "**a", "#", "\n"]) markdown(c.repeat(20000 / c.length));
  assert.ok(performance.now() - t0 < 3000, `${performance.now() - t0} ms`);
});

test("a stuck helper is the one that waits, since it got stuck", () => {
  const s = session({ state: "working", since: "2026-01-01T10:00:00Z", urgency: { level: 3, code: "permission", due: null, quote: "", childId: "t3:kid" },
    children: [{ id: "t3:kid", title: "Kid", state: "waiting_permission", since: "2026-01-01T11:58:00Z" }] });
  const r = reading(s, {});
  assert.deepEqual([r.code, r.since, r.quote], ["helper_permission", "2026-01-01T11:58:00Z", "Kid"]);
});

test("two turns that start in the same second are still two", () => {
  const at = "2026-03-20T12:00:00Z", { turns } = session({ turns: [{ startedAt: at, asked: "One" }, { startedAt: at, asked: "Two" }] });
  assert.equal(new Set(turns.map((t) => t.key)).size, 2);
});

test("only the web and the T3 Code scheme open an app", () => {
  assert.equal(appUrl("t3code://threads/demo/123"), "t3code://threads/demo/123");
  for (const u of ["t3code://settings/x/y", "t3code://threads/a/b?x=1", "javascript:alert(1)", "vscode://x", null]) assert.equal(appUrl(u), null, String(u));
});

test("tomorrow is the next day of the calendar", () => {
  for (const [y, m, d] of [[2026, 2, 28], [2026, 9, 24], [2026, 11, 31]]) {
    const next = new Date(y, m, d + 1, 12);
    assert.equal(tomorrow(new Date(y, m, d, 23, 30)), next.toLocaleDateString("en-CA"));
  }
});

test("the demo is invented once and still says the right day later, inside a sentence too", async () => {
  const code = await readFile(new URL("../docs/preview/demo-state.js", import.meta.url), "utf8");
  const at = Date.parse("2027-03-02T12:00:00Z");
  class Clock extends Date { constructor(...a) { a.length ? super(...a) : super(at); } static now() { return at; } }
  const world = { Date: Clock };
  vm.runInNewContext(code, world);
  const [ask] = world.WAITDECK_DEMO.sessions.find((s) => s.id === "t3:talk").asks;
  assert.ok(ask.due > "2027-03-02");
  assert.ok(ask.text.includes(ask.due), ask.text);
});

test("line breaks of other systems do not break a list", () => {
  assert.equal(JSON.stringify(markdown("- one\u2028two\n-\u2029three")).includes("\u2028"), false);
});
