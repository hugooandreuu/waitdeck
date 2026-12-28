#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const HELP = `waitdeck ${version}
See every coding agent you have running and what each one needs from you.

  waitdeck                   open the deck in your browser
  waitdeck --demo            the same with invented sessions
  waitdeck --t3-only         load T3 Code sessions only
  waitdeck --allow-replies   let the page send replies to T3 Code
  waitdeck --allow-replies --resume-here
                            also resume finished Claude Code and Codex CLI chats
                            in this trusted folder. Close them elsewhere first.

  --port <n>   port to use (default 4747)
  --no-open    do not open the browser, only print the link
  --version, --help

Read-only unless you pass --allow-replies. Sending can use your provider quota.`;

const fail = (text) => { console.error(text); process.exit(1); };

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 15)) fail(`Waitdeck needs Node 22.15 or newer. This is ${process.version}.`);

let options;
try {
  options = parseArgs({
    allowNegative: true,
    options: {
      "t3-only": { type: "boolean", default: false },
      demo: { type: "boolean", default: false }, "allow-replies": { type: "boolean", default: false },
      "resume-here": { type: "boolean", default: false },
      open: { type: "boolean", default: true }, port: { type: "string", default: "4747" },
      version: { type: "boolean", short: "v" }, help: { type: "boolean", short: "h" },
    },
  }).values;
} catch (e) {
  fail(`${e.message}\n\n${HELP}`);
}
if (options.help) { console.log(HELP); process.exit(0); }
if (options.version) { console.log(version); process.exit(0); }
if (options["resume-here"] && !options["allow-replies"]) fail("--resume-here requires --allow-replies.");
const port = Number(options.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) fail("--port must be a number between 0 and 65535.");

const { createWaitdeck } = await import("../src/server.js");
const { adapters: available } = await import("../src/adapters/index.js");
const adapters = options["t3-only"] ? available.filter(a => a.id === "t3") : available;
const { run } = await import("../src/adapters/util.js");
const { demoSessions } = await import("../src/demo.js");

const env = { home: homedir(), platform: process.platform, now: () => Date.now(), run,
  claudeHome: process.env.CLAUDE_CONFIG_DIR, codexHome: process.env.CODEX_HOME };
if (options["resume-here"] && !options.demo && !options["t3-only"]) {
  const { localTools } = await import("../src/adapters/resume.js");
  env.local = localTools(process.cwd(), process.env.PATH, env.home);
  console.log(`Resume here: ${env.local.cwd} (${["claude", "codex"].filter(k => env.local[k]).join(", ") || "no native CLI found"}). Close chats elsewhere before replying. This may use quota.`);
}
const demo = options.demo && {
  adapters: adapters.map(({ id, name }) => ({ id, name, found: true, detail: null, error: null })),
  sessions: options["t3-only"] ? now => demoSessions(now).filter(s => s.harness === "t3") : demoSessions,
};
const deck = createWaitdeck({ adapters, env, version, allowReplies: options["allow-replies"], demo: demo || null });

let base;
try { base = await deck.listen(port); } catch (e) { fail(`Could not open port ${port}: ${e.code ?? e.message}`); }
const link = `${base}#t=${deck.token}`;
console.log(`Waitdeck is running${options.demo ? " with invented sessions" : ""}.\n\n  ${link}\n\nThe link carries this session's key: do not share it. Ctrl+C stops it.`);
if (options.open) await openBrowser(link);

/** The link goes inside a private file: on a shared computer, other users can read the arguments of a process. */
async function openBrowser(url) {
  try {
    const { openPage } = await import("../src/map/open.js");
    const dir = await mkdtemp(join(tmpdir(), "waitdeck-"));
    const file = join(dir, "open.html");
    await writeFile(file, `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${url}"><title>Waitdeck</title><a href="${url}">Open Waitdeck</a>`, { mode: 0o600 });
    await openPage(pathToFileURL(file).href); // false if there is no browser here: the link is already printed
    const clean = () => rm(dir, { recursive: true, force: true }).catch(() => {});
    setTimeout(clean, 15_000).unref();
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, async () => { await clean(); process.exit(0); });
  } catch { /* the link is already printed */ }
}
