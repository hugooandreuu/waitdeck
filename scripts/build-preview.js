// Writes docs/preview/: the page with the invented sessions inside, so it can be seen without installing anything.
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { demoSessions } from "../src/demo.js";
import { buildMap } from "../src/map/data.js";
import { buildState } from "../src/state.js";

const root = new URL("../", import.meta.url);
const out = new URL("docs/preview/", root);
const { version } = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
const now = Date.now();
const state = buildState({
  sessions: demoSessions(now), version, demo: true, repliesEnabled: false, now,
  adapters: [["t3", "T3 Code"], ["claude", "Claude Code"], ["codex", "Codex"]].map(([id, name]) => ({ id, name, found: true, detail: null, error: null })),
});

await mkdir(out, { recursive: true });
for (const f of ["style.css", "app.js", "i18n.js", "reply.js"]) await cp(new URL(`ui/${f}`, root), new URL(f, out));
const html = await readFile(new URL("ui/index.html", root), "utf8");
const withData = html.replace(/<script[^>]*src="\/?i18n\.js"/, '<script src="demo-state.js"></script>\n$&');
if (withData === html) throw new Error("ui/index.html no longer loads i18n.js the way this script expects");
await writeFile(new URL("index.html", out), withData.replace(/(src|href)="\/(?=[a-z])/g, '$1="'));
// Dates move with the visitor's clock, so the preview never looks abandoned.
await writeFile(new URL("demo-state.js", out), `globalThis.WAITDECK_DEMO = (() => {
  const shift = Date.now() - ${now}, noon = (day) => Date.parse(day + "T12:00:00Z");
  const days = noon(new Date().toLocaleDateString("en-CA")) - noon("${new Date(now).toLocaleDateString("en-CA")}"); // whole days, so "today" stays today
  const isDate = /^\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z$/, someDay = /\\b\\d{4}-\\d\\d-\\d\\d\\b/g; // a day may be inside a sentence
  return JSON.parse(${JSON.stringify(JSON.stringify(state))}, (_, v) =>
    typeof v !== "string" ? v
      : isDate.test(v) ? new Date(Date.parse(v) + shift).toISOString()
      : v.replace(someDay, (day) => new Date(noon(day) + days).toISOString().slice(0, 10)));
})();\n`);

// The map, the same way: its page as it is, with an answer inside instead of a service to ask.
const GROUPS = { checkout: "Payments", sessions: "Database", talk: "Writing", tags: "Writing", dark: "Look" };
const placed = demoSessions(now).map((s, i) => {
  const cwd = `/demo/${s.project}`;
  if (s.harness !== "t3") return { ...s, cwd, nativeId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` };
  const group = GROUPS[s.id.slice(3)] ?? null;
  return { ...s, cwd, place: { projectId: s.project, projectName: s.project, groupId: group, groupName: group } };
});
const map = { ...buildMap({ sessions: placed, now }), failed: [] };
const page = await readFile(new URL("ui/map.html", root), "utf8");
const still = page.replace("__WAITDECK_URL__", "http://127.0.0.1/map/v1/state").replace("__WAITDECK_KEY__", "none").replace("<script>", () => `<script>
globalThis.WAITDECK_STILL = async () => { // invented threads: this page asks nobody for anything
  const shift = Date.now() - ${now};
  const text = JSON.stringify(${JSON.stringify(map).replaceAll("<", "\\u003c")}, (_, v) => (typeof v === "string" && /^\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z$/.test(v) ? new Date(Date.parse(v) + shift).toISOString() : v));
  return { ok: true, status: 200, json: () => JSON.parse(text) };
};
</script>
<script>`).replace("await call(FEED", "await WAITDECK_STILL(FEED");
if (!still.includes("await WAITDECK_STILL(") || still === page || still.includes("__WAITDECK_")) throw new Error("ui/map.html no longer has the marks this script expects");
await writeFile(new URL("map.html", out), still);
console.log("docs/preview/index.html, docs/preview/map.html");
