// Writes docs/preview/: the page with the invented sessions inside, so it can be seen without installing anything.
// docs/index.html, the page that shows both, is written by hand; here it only gets its English text from ui/i18n.js.
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { demoSessions } from "../src/demo.js";
import { withGuide } from "../src/map/mcp.js";
import { buildMap } from "../src/map/data.js";
import { buildState } from "../src/state.js";
import "../ui/i18n.js";

const root = new URL("../", import.meta.url);
const out = new URL("docs/preview/", root);
const { version } = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
const now = Date.now();
const state = buildState({
  sessions: demoSessions(now), version, demo: true, repliesEnabled: false, now,
  adapters: [["t3", "T3 Code"], ["claude", "Claude Code"], ["codex", "Codex"]].map(([id, name]) => ({ id, name, found: true, detail: null, error: null })),
});

await mkdir(out, { recursive: true });
for (const f of ["catalog.js", "coach.js"]) await cp(new URL(`src/core/${f}`, root), new URL(f, out));
for (const f of ["guide.css", "guide.js", "guide-words.js", "style.css", "app.js", "i18n.js", "reply.js"]) await cp(new URL(`ui/${f}`, root), new URL(f, out));
await cp(new URL("ui/lang/", root), new URL("lang/", out), { recursive: true });
const html = await readFile(new URL("ui/index.html", root), "utf8");
const withData = html.replace(/<script[^>]*src="\/?i18n\.js"/, '<script src="demo-state.js"></script>\n$&');
if (withData === html) throw new Error("ui/index.html no longer loads i18n.js the way this script expects");
const NAV = '<script src="nav.js"></script>\n</body>'; // the bar that joins the two previews, written by hand
await writeFile(new URL("index.html", out), withData.replace(/(src|href)="\/(?=[a-z])/g, '$1="').replace("</body>", NAV));
// Dates move with the visitor's clock, so the preview never looks abandoned.
const alive = (data) => `(() => {
  const shift = Date.now() - ${now}, noon = (day) => Date.parse(day + "T12:00:00Z");
  const days = noon(new Date().toLocaleDateString("en-CA")) - noon("${new Date(now).toLocaleDateString("en-CA")}"); // whole days, so "today" stays today
  const isDate = /^\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z$/, someDay = /\\b\\d{4}-\\d\\d-\\d\\d\\b/g; // a day may be inside a sentence
  return JSON.parse(${JSON.stringify(JSON.stringify(data)).replaceAll("<", "\\u003c")}, (_, v) =>
    typeof v !== "string" ? v
      : isDate.test(v) ? new Date(Date.parse(v) + shift).toISOString()
      : v.replace(someDay, (day) => new Date(noon(day) + days).toISOString().slice(0, 10)));
})()`;
await writeFile(new URL("demo-state.js", out), `globalThis.WAITDECK_DEMO = ${alive(state)};\n`);

// The map, the same way: its page as it is, with an answer inside instead of a service to ask.
const GROUPS = { checkout: "Payments", sessions: "Database", talk: "Writing", tags: "Writing", dark: "Look" };
const placed = demoSessions(now).map((s, i) => {
  const cwd = `/demo/${s.project}`;
  if (s.harness !== "t3") return { ...s, cwd, nativeId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` };
  const group = GROUPS[s.id.slice(3)] ?? null;
  return { ...s, cwd, place: { projectId: s.project, projectName: s.project, groupId: group, groupName: group } };
});
const map = { ...buildMap({ sessions: placed, now }), failed: [] };
const page = withGuide(await readFile(new URL("ui/map.html", root), "utf8"));
const mapWords = await Promise.all((await readdir(new URL("ui/lang/", root))).filter((f) => f.endsWith(".map.js")).sort().map((f) => readFile(new URL(`ui/lang/${f}`, root), "utf8")));
const swap = (text, from, to) => {
  if (text.split(from).length !== 2) throw new Error(`ui/map.html no longer has the mark this script expects: ${from}`);
  return text.replace(from, () => to);
};
const still = [
  ["__WAITDECK_URL__", "http://127.0.0.1/map/v1/state"], ["__WAITDECK_KEY__", "none"],
  ["await call(FEED", "await WAITDECK_STILL(FEED"],
  ["typeof parent !== \"undefined\" && parent === globalThis", "true"], // inside docs/index.html too: there is no T3 Code around
  ["navigator.language", "WAITDECK_LANG"], ["__WAITDECK_LANG__", ""],
  ["/*__WAITDECK_WORDS__*/", mapWords.join("\n")], // here the language can be any of them
  ["<script>", `<script>
const chosen = () => { try { return JSON.parse(localStorage.getItem("waitdeck.lang")) ?? navigator.language; } catch { return navigator.language; } };
globalThis.WAITDECK_LANG = chosen();
addEventListener("storage", (ev) => { if (ev.key === "waitdeck.lang") { lang = langOf(chosen()); draw(true); } }); // another language chosen in the page around it
globalThis.WAITDECK_STILL = async () => ({ ok: true, status: 200, json: () => ${alive(map)} }); // invented threads: this page asks nobody for anything
</script>
<script>`],
  ["</html>", '<script src="i18n.js"></script>\n<script src="nav.js"></script>\n</html>'],
].reduce((text, [from, to]) => swap(text, from, to), page);
await writeFile(new URL("map.html", out), still);

// The words of the public page, so that it can be read before its script runs and by search engines.
const front = new URL("docs/index.html", root), { site } = globalThis.WAITDECK_I18N.en;
await writeFile(front, (await readFile(front, "utf8")).replace(/(data-t="(\w+)"[^>]*>)[^<]*/g, (_, tag, key) => {
  if (!site[key]) throw new Error(`docs/index.html asks for a sentence that ui/i18n.js does not have: ${key}`);
  return tag + site[key].replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}));
console.log("docs/index.html, docs/preview/index.html, docs/preview/map.html");
