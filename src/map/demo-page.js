// One fictional map for the static preview and the local --demo server.
import { readFileSync } from "node:fs";
import { demoSessions } from "../demo.js";
import { buildMap } from "./data.js";
import { mapPage } from "./mcp.js";
import { exercises } from "./practice.js";

// Dates move with the visitor's clock, so the preview never looks abandoned.
export const alive = (data, now) => `(() => {
  const shift = Date.now() - ${now}, noon = (day) => Date.parse(day + "T12:00:00Z");
  const days = noon(new Date().toLocaleDateString("en-CA")) - noon("${new Date(now).toLocaleDateString("en-CA")}"); // whole days, so "today" stays today
  const isDate = /^\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z$/, someDay = /\\b\\d{4}-\\d\\d-\\d\\d\\b/g; // a day may be inside a sentence
  return JSON.parse(${JSON.stringify(JSON.stringify(data)).replaceAll("<", "\\u003c")}, (_, v) =>
    typeof v !== "string" ? v
      : isDate.test(v) ? new Date(Date.parse(v) + shift).toISOString()
      : v.replace(someDay, (day) => new Date(noon(day) + days).toISOString().slice(0, 10)));
})()`;

const source = path => readFileSync(new URL(path, import.meta.url), "utf8");
const swap = (text, from, to) => {
  if (text.split(from).length !== 2) throw new Error(`ui/map.html no longer has the expected mark: ${from}`);
  return text.replace(from, () => to);
};

export function demoMapPage(now, site = false) {
  const GROUPS = { checkout: "Payments", sessions: "Database", talk: "Writing", tags: "Writing", dark: "Look" };
  const placed = demoSessions(now).map(s => {
    const cwd = `/demo/${s.project}`;
    // The sample shares the real renderer but never offers a native resume command.
    if (s.harness !== "t3") return { ...s, cwd, nativeId: s.id };
    const group = GROUPS[s.id.slice(3)] ?? null;
    return { ...s, cwd, place: { projectId: s.project, projectName: s.project, groupId: group, groupName: group } };
  });
  const map = { ...buildMap({ sessions: placed, now }), failed: [] };
  // Only fictional questions have a page route. Never turn a live thread id or a command into a URL.
  const ids = new Map(placed.map(s => [s.nativeId, s.id]));
  for (const t of map.projects.flatMap(p => p.groups).flatMap(g => g.threads)) {
    if (t.state === "asks") t.question = ids.get(t.id);
  }
  const scenes = JSON.stringify(exercises(now)).replaceAll("<", "\\u003c");
  const setup = `<script>
const chosen = () => { try { return JSON.parse(localStorage.getItem("waitdeck.lang")) ?? navigator.language; } catch { return navigator.language; } };
globalThis.WAITDECK_LANG = chosen();
addEventListener("storage", (ev) => { if (ev.key === "waitdeck.lang") { lang = langOf(chosen()); draw(true); } });
// Shift dates once on entry. Recreating the timeline on every focus replaces the
// button underneath a pending click and makes the sample threads look newly active.
const fictionalMap = ${alive(map, now)};
globalThis.WAITDECK_ROUND = ${JSON.stringify(site ? "index.html" : "./")};
globalThis.WAITDECK_STILL = async () => ({ ok: true, status: 200, json: () => fictionalMap });
</script>`;
  const practice = `<script src="i18n.js"></script>
<script>
${source("../core/practice.js")}
${source("../../ui/practice.js")}
WaitdeckPractice.mount(document.getElementById("practice"), ${scenes}, ${site});
</script>`;
  return [
    ["await call(FEED", "await WAITDECK_STILL(FEED"],
    ["typeof parent !== \"undefined\" && parent === globalThis", "true"],
    ["navigator.language", "WAITDECK_LANG"],
    ["<script>", setup + "\n<script>"],
    ["</style>", source("../../ui/practice.css") + "\n</style>"],
    ['<div id="notes"', '<section id="practice"></section>\n<div id="notes"'],
    ["</html>", practice + (site ? '\n<script src="nav.js"></script>' : "") + "\n</html>"],
  ].reduce((html, [from, to]) => swap(html, from, to), mapPage({ port: 0, token: "none" }));
}

// The CLI serves scripts and CSS as same-origin files under its unchanged CSP.
// Only static demo code and invented examples enter these assets.
export function demoMapFiles(now) {
  const files = new Map();
  const html = demoMapPage(now).replace(/<(style|script)>([\s\S]*?)<\/\1>/g, (_, tag, body) => {
    const css = tag === "style";
    const name = "demo-map-" + files.size + (css ? ".css" : ".js");
    files.set("/" + name, [css ? "text/css" : "text/javascript", body]);
    return css ? `<link rel="stylesheet" href="${name}">` : `<script src="${name}"></script>`;
  });
  return files.set("/map.html", ["text/html", html]);
}
