import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { LANGS, known, toolsLang } from "../src/lang.js";
import { mapPage } from "../src/map/mcp.js";
import { createWaitdeck } from "../src/server.js";

const read = (file) => readFileSync(new URL(`../ui/${file}`, import.meta.url), "utf8");
const MORE = LANGS.filter((l) => l !== "en" && l !== "es");
for (const l of MORE) vm.runInThisContext(read(`lang/${l}.js`), { filename: `${l}.js` });
const I18N = globalThis.WAITDECK_I18N;

/** Every sentence by its path: { "round.name": "Your round" }. */
const flat = (from, at = "") => Object.entries(from).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? flat(v, `${at}${k}.`) : [[at + k, v]]));
const COUNTED = new Set(["fWaiting", "fWorking", "fDone"]); // the words next to a number: fixed, or chosen by it
const keys = (from) => flat(from).map(([k]) => k).sort();

test("T3 drafts ask explicitly for a child in every language and standalone clients keep their own wording", () => {
  for (const l of LANGS) {
    const {explorer, review, worker} = I18N[l];
    assert.equal(worker.lead.match(/\bdelegate_task\b/g)?.length, 1, l);
    for (const text of [worker.review, worker.compare]) assert.doesNotMatch(text, /delegate_task/, l);
    assert.match(worker.grant,/OK/,l);
    for (const text of [explorer.reviewRequest, explorer.compareRequest]) {
      assert.equal(text.match(/\bdelegate_task\b/g)?.length, 1, l);
    }
    assert.doesNotMatch(review.request, /delegate_task/, l);
  }
});

test("each language has its two files, and no file is left over", () => {
  assert.deepEqual(readdirSync(new URL("../ui/lang/", import.meta.url)).sort(), MORE.flatMap((l) => [`${l}.js`, `${l}.map.js`]).sort());
});

test("no language lacks a sentence, has one too many or leaves one empty", () => {
  for (const l of ["es", ...MORE]) {
    assert.deepEqual(keys(I18N[l]), keys(I18N.en), l);
    for (const [k, v] of flat(I18N[l])) {
      if (!COUNTED.has(k)) assert.equal(typeof v, typeof Object.fromEntries(flat(I18N.en))[k], `${l} ${k}`);
      assert.ok(v !== "", `${l} ${k}`);
    }
  }
});

test("one of something is said in the singular", () => {
  for (const [l, k, args, text] of [["de", "steps", [1, 1], "1 von 1 Schritt erledigt"], ["fr", "steps", [1, 3], "1 étape sur 3 faite"], ["pt-BR", "steps", [1, 1], "1 de 1 passo feito"], ["sv", "steps", [1, 1], "1 av 1 steg klart"], ["sv", "fDone", [1], "klar"],
    ["fr", "round.progress", [1, 1, 1], "1 avec réponse, 1 passée, 1 restante"], ["pt-BR", "round.progress", [1, 1, 1], "1 respondida, 1 pulada, falta 1"], ["sv", "round.progress", [1, 1, 1], "1 besvarad, 1 överhoppad, 1 kvar"],
    ["ru", "round.nGone", [1], "1 агент продолжил без вас"], ["pl", "round.nGone", [1], "1 agent poszedł dalej bez ciebie"], ["ja", "round.itAsks", [12], "質問が12件あります"]])
    assert.equal(Object.fromEntries(flat(I18N[l]))[k](...args), text, `${l} ${k}`);
});

test("a sentence with a number, a name or a time shows it in every language", () => {
  const event = new Proxy({}, { get: (_, k) => ({ file: "F1le", wait: "W4it", others: 7, app: "4pp", reset: "R3set", usedPercent: 83, lines: 412, files: 6, times: 9 })[k] });
  const say = (f, ...args) => [f(...args)].flat().join(" ");
  for (const [k, en] of flat(I18N.en).filter(([k, v]) => typeof v === "function" && !COUNTED.has(k))) {
    const args = k.startsWith("adv.") ? [event] : [21, 32, 43];
    const shown = (text) => new Set(String(text).match(/F1le|W4it|4pp|R3set|\d+/g) ?? []);
    for (const l of ["es", ...MORE]) {
      const there = shown(say(Object.fromEntries(flat(I18N[l]))[k], ...args));
      assert.deepEqual([...shown(say(en, ...args))].filter((x) => !there.has(x)), [], `${l} ${k}`);
    }
  }
});

test("the language is understood however the tool writes it", () => {
  for (const [said, lang] of [["fr", "fr"], ["fr-CA", "fr"], ["pt", "pt-BR"], ["pt_PT", "pt-BR"], ["japanese", "ja"], ["Japanese, please", "ja"], ["Español", "es"], ["español de España", "es"], ["Русский", "ru"],
    ["中文", "zh"], ["zh-CN", "zh"], ["zh-Hant", null], ["zh-TW", null], ["Traditional Chinese", null], ["system", null], ["Klingon", null], ["", null], [null, null], [{}, null], [7, null]]) assert.equal(known(said), lang, String(said));
});

test("the language of T3 Code goes first, then the one of Claude Code; a broken file is as if it were not there", (t) => {
  const home = mkdtempSync(join(tmpdir(), "waitdeck-lang-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const put = (dir, file, text) => { mkdirSync(join(home, dir), { recursive: true }); writeFileSync(join(home, dir, file), text); };
  assert.equal(toolsLang({ home }), null);
  put(".claude", "settings.json", '{"language":"korean"}');
  assert.equal(toolsLang({ home }), "ko");
  assert.equal(toolsLang({ home, t3Only: true }), null);
  put("other", "settings.json", '{"language":"polish"}');
  assert.equal(toolsLang({ home, claudeHome: join(home, "other") }), "pl");
  put(".t3/userdata", "client-settings.json", '{"language":"system"}');
  assert.equal(toolsLang({ home }), "ko");
  put(".t3/userdata", "client-settings.json", "{oops");
  assert.equal(toolsLang({ home }), "ko");
  put(".t3/userdata", "client-settings.json", '{"language":"sv"}');
  assert.equal(toolsLang({ home }), "sv");
});

test("the page is served in that language, with its words and nothing else of the folder", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "waitdeck-lang-"));
  mkdirSync(join(home, ".claude")); writeFileSync(join(home, ".claude", "settings.json"), '{"language":"French\\"><script>"}');
  const deck = createWaitdeck({ adapters: [], env: { home, platform: "linux", now: Date.now } });
  await deck.listen(0);
  t.after(() => { deck.server.close(); rmSync(home, { recursive: true, force: true }); });
  const get = (path) => new Promise((ok, fail) => request({ host: "127.0.0.1", port: deck.server.address().port, path }, (res) => {
    let text = ""; res.on("data", (d) => (text += d)).on("end", () => ok({ status: res.statusCode, type: res.headers["content-type"], text }));
  }).on("error", fail).end());
  const page = await get("/");
  assert.match(page.text, /<html lang="en" data-lang="fr"/);
  assert.ok(!page.text.includes('"><script>"'));
  const words = await get("/lang/fr.js");
  assert.equal(words.status, 200); assert.match(words.type, /javascript/); assert.equal(words.text, read("lang/fr.js"));
  for (const path of ["/lang/xx.js", "/lang/fr.map.js", "/lang/../i18n.js.map"]) assert.equal((await get(path)).status, 404, path);
});

test("the map carries the words of one language, and has all of them", () => {
  const said = (lang) => vm.runInNewContext(`${mapPage({ port: 1, token: "k", lang }).match(/const WORDS = \{[\s\S]*?\n\};/)[0]}
    const MORE = {}; ${lang === "en" ? "" : read(`lang/${lang}.map.js`)}
    ${read("map.html").match(/const LOOSE_WORDS = \{[\s\S]*?\n\};/)[0]}
    ({ ours: MORE["${lang}"], en: WORDS.en, tab: LOOSE_WORDS.en })`, {});
  const { en, tab } = said("en");
  for (const l of MORE) {
    const { ours } = said(l), { units, tab: own, ...words } = ours;
    assert.deepEqual(Object.keys(words).sort(), Object.keys(en).sort(), l);
    assert.deepEqual(Object.keys(own).sort(), Object.keys(tab).sort(), l);
    assert.ok(units === undefined || units.length === 3, l);
    for (const k of ["yours", "going", "open", "agents", "close"]) assert.ok(words[k](21).includes("21"), `${l} ${k}`);
    assert.ok(words.out("Codex", "18:00").includes("18:00") && words.out("Codex").includes("Codex") && !words.out("Codex").includes("undefined"), l);
    assert.ok(own.readerFailed("Codex", "timeout").includes("Codex") && own.readerFailed("Codex", "timeout").includes("timeout"), l);
  }
  // No tool says a language: the browser will, and it may not be the one of this program.
  const any = mapPage({ port: 1, token: "k" });
  for (const lang of ["en", "es", ...MORE]) {
    const fixed = mapPage({ port: 1, token: "k", lang });
    const dictionaries = fixed.slice(fixed.indexOf("const WORDS ="), fixed.indexOf("const el ="));
    const tab = vm.runInNewContext("const parent = globalThis;\n" + dictionaries + "\nw()",
      { URL, URL_: "http://127.0.0.1/" });
    const error = tab.readerFailed("demo", "timeout");
    assert.ok(error.includes("demo") && error.includes("timeout"), lang);
    const frame = vm.runInNewContext("const parent = {};\n" + dictionaries + "\nw()", { URL, URL_: "http://127.0.0.1/" });
    for (const k of Object.keys(en)) assert.equal(typeof frame[k], typeof en[k], lang + " " + k);
    assert.equal(frame.input, tab.input);
    assert.equal(fixed.includes("needs your answer"), lang === "en");
    assert.equal(fixed.includes("Run “waitdeck-map open” to start it."), lang === "en");
  }
  for (const l of MORE) assert.match(any, new RegExp(`MORE(\\.${l}|\\["${l}"\\]) = \\{`), l);
  new vm.Script(any.split("<script>")[1].split("</script>")[0]);
  const page = mapPage({ port: 1, token: "k", lang: "fr" });
  assert.ok(!page.includes("espera tu respuesta") && page.includes(said("fr").ours.input));
  assert.ok(mapPage({port:1, token:"k", lang:"invalid"}).includes("needs your answer"));
  assert.ok(mapPage({ port: 1, token: "k", lang: "es" }).includes("espera tu respuesta"));
  assert.ok(any.includes("espera tu respuesta"));
  assert.ok(page.includes("MORE.fr = {") && !page.includes("MORE.de") && !page.includes("__WAITDECK"));
  new vm.Script(page.split("<script>")[1].split("</script>")[0]);
});
