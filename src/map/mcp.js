// The connector T3 Code starts with each agent session. One tool: it puts the map in the thread. The page then lives on its own.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import "../../ui/guide-words.js";
import { LANGS } from "../lang.js";

const URI = "ui://waitdeck/map.html";
const MIME = "text/html;profile=mcp-app";
const TOOL = {
  name: "open_map",
  title: "Thread map",
  description: "Shows the live map of the user's open T3 Code threads in this thread. Call it only when the user asks to open the map (\"abre el mapa\"). It updates by itself: never call it again to refresh.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: { ui: { resourceUri: URI } },
};

// The installed map and the static demo are self-contained, including file:// and offline frames.
export function withGuide(page, lang) {
  const all = globalThis.WaitdeckGuideWords;
  const words = lang && Object.hasOwn(all, lang) ? { [lang]: all[lang] } : all;
  const dictionary = "globalThis.WaitdeckGuideWords = " + JSON.stringify(words).replaceAll("<", "\\u003c") + ";";
  const source = file => readFileSync(new URL(file, import.meta.url), "utf8");
  return page.replace("/*__GUIDE_CSS__*/", () => source("../../ui/guide.css"))
    .replace("/*__GUIDE_JS__*/", () => [source("../core/catalog.js"), source("../core/coach.js"), dictionary, source("../../ui/guide.js")].join("\n"));
}

/** `lang` is the one chosen in the person's tools; without it the page follows T3 Code or the browser, so it carries every language. */
export function mapPage({ port, token, lang }) {
  if (!LANGS.includes(lang)) lang = undefined;
  const words = (lang ? [lang] : LANGS).filter((l) => l !== "en" && l !== "es");
  let page = readFileSync(new URL("../../ui/map.html", import.meta.url), "utf8");
  // With SET fixed, neither the frame nor the tab can switch languages.
  // Both have complete dictionaries. A dynamic frame keeps its fallback.
  if (lang && lang !== "es") page = page.replace(/\/\/ begin-es[\s\S]*?\/\/ end-es/g, "");
  if (lang && lang !== "en") page = page.replace(/\/\/ begin-(tab|frame)-en[\s\S]*?\/\/ end-\1-en/g, "");
  page = withGuide(page, lang);
  // Strip whole comment lines only. Keep the /*__...__*/ insertion points.
  if (lang) page = page.replace(/\r\n/g, "\n")
    .replace(/^[ \t]*\/(?:\/[^\n]*|\*[ *][^*\n]*\*\/)\n/gm, "").replace(/^[ \t]+/gm, "")
    // Keep the installed, localized map under the host's size limit. Only compact static CSS.
    .replace(/<style>[\s\S]*?<\/style>/g, css => css.replace(/\s*([{};,])\s*/g, "$1").replace(/:\s+/g, ":"));
  return page
    .replace("__WAITDECK_URL__", `http://127.0.0.1:${port}/map/v1/state`).replace("__WAITDECK_KEY__", token).replace("__WAITDECK_LANG__", lang ?? "")
    .replace("/*__WAITDECK_WORDS__*/", () => words.map((l) => readFileSync(new URL(`../../ui/lang/${l}.map.js`, import.meta.url), "utf8")).join("\n"));
}

/** `config` is read every time: this process can live for days and the key may change meanwhile. */
export function createMcp({ config, version, ensure }) {
  const methods = {
    initialize: ({ protocolVersion } = {}) => ({
      protocolVersion: typeof protocolVersion === "string" ? protocolVersion : "2025-06-18",
      capabilities: { tools: {}, resources: {} }, serverInfo: { name: "waitdeck-map", title: "Waitdeck map", version },
    }),
    ping: () => ({}),
    "tools/list": () => ({ tools: [TOOL] }),
    "tools/call": async ({ name } = {}) => {
      if (name !== TOOL.name) throw Object.assign(new Error("Unknown tool"), { code: -32602 });
      const alive = await ensure();
      return { content: [{ type: "text", text: alive ? "The map is on screen and updates by itself. Nothing else to do: do not describe it." : "The map is on screen but its local service did not start; another program may be using its port. Running `node bin/waitdeck-map.js serve` tells why." }], isError: !alive };
    },
    "resources/list": () => ({ resources: [{ uri: URI, name: "Thread map", mimeType: MIME }] }),
    "resources/templates/list": () => ({ resourceTemplates: [] }),
    "resources/read": ({ uri } = {}) => {
      if (uri !== URI) throw Object.assign(new Error("Unknown resource"), { code: -32002 });
      const now = config();
      return { contents: [{ uri: URI, mimeType: MIME, text: mapPage(now), _meta: { ui: { csp: { connectDomains: [`http://127.0.0.1:${now.port}`] }, prefersBorder: false } } }] };
    },
  };
  /** The answer to one message, or null if it needs none. */
  return async function handle(message) {
    const id = message?.id;
    if (id === undefined || id === null || typeof message.method !== "string") return null;
    const fail = (code, text) => ({ jsonrpc: "2.0", id, error: { code, message: text } });
    if (!Object.hasOwn(methods, message.method)) return fail(-32601, "Method not found");
    try { return { jsonrpc: "2.0", id, result: await methods[message.method](message.params) }; } catch (e) { return fail(Number.isInteger(e.code) ? e.code : -32603, Number.isInteger(e.code) ? e.message : "Internal error"); }
  };
}

export function serveStdio(handle, input, output) {
  const send = (message) => message && output.write(JSON.stringify(message) + "\n");
  createInterface({ input }).on("line", async (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
    send(await handle(message));
  });
}
