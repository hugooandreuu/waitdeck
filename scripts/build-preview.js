// Writes docs/preview/: the page with the invented sessions inside, so it can be seen without installing anything.
// docs/index.html, the page that shows both, is written by hand; here it only gets its English text from ui/i18n.js.
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { demoWorkspace } from "../src/demo.js";
import { alive, demoMapPage } from "../src/map/demo-page.js";
import { buildState } from "../src/state.js";
import "../ui/i18n.js";

const root = new URL("../", import.meta.url);
const out = new URL("docs/preview/", root);
const { version } = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
const now = Date.now();
const state = buildState({
  sessions: demoWorkspace(now), version, demo: true, repliesEnabled: false, now,
  adapters: [["t3", "T3 Code"], ["claude", "Claude Code"], ["codex", "Codex"]].map(([id, name]) => ({ id, name, found: true, detail: null, error: null })),
});

await mkdir(out, { recursive: true });
for (const f of ["catalog.js", "coach.js"]) await cp(new URL(`src/core/${f}`, root), new URL(f, out));
for (const f of ["guide.css", "guide.js", "guide-words.js", "style.css", "first.js", "first.css", "explorer.js", "chat.js", "chat.css", "explorer.css", "app.js", "i18n.js", "reply.js"]) await cp(new URL(`ui/${f}`, root), new URL(f, out));
await cp(new URL("ui/lang/", root), new URL("lang/", out), { recursive: true });
const html = await readFile(new URL("ui/index.html", root), "utf8");
const withData = html.replace(/<script[^>]*src="\/?i18n\.js"/, '<script src="demo-state.js"></script>\n$&');
if (withData === html) throw new Error("ui/index.html no longer loads i18n.js the way this script expects");
const NAV = '<script src="nav.js"></script>\n</body>'; // the bar that joins the two previews, written by hand
await writeFile(new URL("index.html", out), withData.replace(/(src|href)="\/(?=[a-z])/g, '$1="').replace("</body>", NAV));
await writeFile(new URL("demo-state.js", out), `globalThis.WAITDECK_DEMO = ${alive({ ...state, practice: true, firstSteps: true }, now)};\n`);
await writeFile(new URL("map.html", out), demoMapPage(now, true));

// The words of the public page, so that it can be read before its script runs and by search engines.
const front = new URL("docs/index.html", root), { site } = globalThis.WAITDECK_I18N.en;
await writeFile(front, (await readFile(front, "utf8")).replace(/(data-t="(\w+)"[^>]*>)[^<]*/g, (_, tag, key) => {
  if (!site[key]) throw new Error(`docs/index.html asks for a sentence that ui/i18n.js does not have: ${key}`);
  return tag + site[key].replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}));
console.log("docs/index.html, docs/preview/index.html, docs/preview/map.html");
