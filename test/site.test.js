import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import "../ui/i18n.js";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const { en } = globalThis.WAITDECK_I18N;

test("the public preview is the interface as it is now (npm run build:preview)", () => {
  for (const f of ["coach.js", "catalog.js"]) assert.equal(read(`docs/preview/${f}`), read(`src/core/${f}`));
  const words = readdirSync(new URL("../ui/lang/", import.meta.url)).filter((f) => !f.endsWith(".map.js")).map((f) => `lang/${f}`);
  for (const f of ["style.css", "app.js", "first.css", "first.js", "explorer.css", "explorer.js", "chat.js", "chat.css", "i18n.js", "reply.js", "guide.css", "guide.js", "guide-words.js", ...words]) assert.ok(read(`docs/preview/${f}`) === read(`ui/${f}`), f);
});

test("the downloaded practice uses a real file for home and startup, not a directory listing", () => {
  for (const protocol of ["file:", "https:"]) {
    let links;
    const document = {
      documentElement: { lang: "en" }, head: { append() {} }, body: { prepend() {} },
      createElement: () => ({ children: [], setAttribute() {}, replaceChildren(...items) { links = items.map(a => a.href); } }),
    };
    const world = {
      document, location: { pathname: "/waitdeck/preview/index.html", protocol }, self: 1, top: 1,
      WAITDECK_LANGS: { known: l => l, latest: () => (l, fn) => fn(l) }, WAITDECK_I18N: { en },
      MutationObserver: class { observe() {} },
    };
    vm.runInNewContext(read("docs/preview/nav.js"), world);
    const home = protocol === "file:" ? "../index.html" : "../";
    assert.deepEqual(links, [home, "index.html", "map.html",
      ...(protocol === "https:" ? ["../connect/index.html"] : []), home + "#start"]);
  }
});

test("the public site links directly to the separate browser client without a pairing token", () => {
  assert.ok(read("docs/index.html").includes('<a href="connect/index.html" data-web>'+en.web.connect+'</a>'));
  assert.match(read("docs/site.js"),/\.web\.connect/);
  assert.ok(existsSync(new URL("../docs/connect/index.html",import.meta.url)));
});

test("the first command opens the choice of profiles and practice instead of reading all chats", () => {
  const commands = [...read("docs/index.html").matchAll(/<code>([^<]+)<\/code>/g)].map(m => m[1]).filter(x => x.includes("npx ") || x.includes("bin/waitdeck.js"));
  assert.equal(commands.length, 4);
  for (const cmd of commands) assert.match(cmd, / --start --port 0$/);
});

test("the public page has its English words written in", () => {
  const found = [...read("docs/index.html").matchAll(/data-t="(\w+)"[^>]*>([^<]*)/g)];
  assert.ok(found.length > 20);
  for (const [, key, text] of found) assert.equal(text, en.site[key].replaceAll("&", "&amp;").replaceAll("<", "&lt;"), key);
});

test("what the public page and the READMEs show is in the repository", () => {
  for (const [file, base] of [["docs/index.html", "docs/"], ["docs/preview/index.html", "docs/preview/"], ["README.md", ""], ["README.es.md", ""]]) {
    const links = [...read(file).matchAll(/(?:(?:src|srcset|href)="|\]\()([^"#)][^"#)]*)/g)].map((m) => m[1]).filter((l) => !/^\w+:/.test(l));
    assert.ok(links.length, file);
    for (const link of links) assert.ok(existsSync(new URL(`../${base}${link}`, import.meta.url)), `${file}: ${link}`);
  }
});

test("the map of the preview asks nobody, and its days move with the calendar", async () => {
  const page = read("docs/preview/map.html");
  let at = Date.parse("2027-03-02T12:00:00Z");
  assert.ok(!page.includes("await call(FEED"));
  class Clock extends Date { constructor(...a) { a.length ? super(...a) : super(at); } static now() { return at; } }
  const heard = {}, drawn = [];
  let chosen = null;
  const world = { Date: Clock, navigator: { language: "en" }, addEventListener: (type, then) => { heard[type] = then; }, localStorage: { getItem: () => chosen }, langOf: (said) => said, draw: (whole) => { drawn.push([world.lang, whole]); } };
  vm.runInNewContext(page.match(/<script>([\s\S]*?)<\/script>/)[1], world);
  const map = (await world.WAITDECK_STILL()).json();
  const rows = map.projects.flatMap(p => p.groups).flatMap(g => g.threads);
  assert.ok(rows.length && rows.every(t => !t.command && !t.href && !t.resume), "a demo thread has no native action");
  assert.deepEqual(Array.from(rows.filter(t => t.question), t => t.question).sort(),
    ["claude:limits", "codex:report", "t3:checkout", "t3:tags", "t3:talk"]);
  assert.ok(rows.every(t => !!t.question === (t.state === "asks")));
  at += 3000;
  assert.ok(JSON.stringify((await world.WAITDECK_STILL()).json()) === JSON.stringify(map),
    "a background refresh must not replace the thread under a pointer on the demo");
  const talk = map.projects.flatMap((p) => p.groups).flatMap((g) => g.threads).find((t) => t.id === "talk");
  assert.match(talk.line, /2027-03-0\d/);
  // Another language chosen in the page around it: it draws again in its place.
  assert.equal(world.WAITDECK_LANG, "en");
  chosen = '"de"';
  heard.storage({ key: "another" });
  heard.storage({ key: "waitdeck.lang" });
  assert.deepEqual(drawn, [["de", true]]);
});
