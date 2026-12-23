// Writes docs/preview/: the page with the invented sessions inside, so it can be seen without installing anything.
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { demoSessions } from "../src/demo.js";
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
console.log("docs/preview/index.html");
