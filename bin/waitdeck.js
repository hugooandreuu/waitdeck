#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const HELP = `waitdeck ${version}
See every coding agent you have running and what each one needs from you.

  waitdeck                   open the deck in your browser
  waitdeck --demo            the same with invented sessions
  waitdeck --allow-replies   let the page send your answers to agents that accept them

  --port <n>   port to use (default 4747)
  --no-open    do not open the browser, only print the link
  --version, --help

Read-only unless you pass --allow-replies. Nothing leaves this computer.`;

const fail = (text) => { console.error(text); process.exit(1); };

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 15)) fail(`Waitdeck needs Node 22.15 or newer. This is ${process.version}.`);

let options;
try {
  options = parseArgs({
    allowNegative: true,
    options: {
      demo: { type: "boolean", default: false }, "allow-replies": { type: "boolean", default: false },
      open: { type: "boolean", default: true }, port: { type: "string", default: "4747" },
      version: { type: "boolean", short: "v" }, help: { type: "boolean", short: "h" },
    },
  }).values;
} catch (e) {
  fail(`${e.message}\n\n${HELP}`);
}
if (options.help) { console.log(HELP); process.exit(0); }
if (options.version) { console.log(version); process.exit(0); }
const port = Number(options.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) fail("--port must be a number between 0 and 65535.");

const { createWaitdeck } = await import("../src/server.js");
const { adapters } = await import("../src/adapters/index.js");
const { run } = await import("../src/adapters/util.js");
const { demoSessions } = await import("../src/demo.js");

const env = { home: homedir(), platform: process.platform, now: () => Date.now(), run,
  claudeHome: process.env.CLAUDE_CONFIG_DIR, codexHome: process.env.CODEX_HOME };
const demo = options.demo && {
  adapters: adapters.map(({ id, name }) => ({ id, name, found: true, detail: null, error: null })),
  sessions: demoSessions,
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
    const dir = await mkdtemp(join(tmpdir(), "waitdeck-"));
    const file = join(dir, "open.html");
    await writeFile(file, `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${url}"><title>Waitdeck</title><a href="${url}">Open Waitdeck</a>`, { mode: 0o600 });
    const target = pathToFileURL(file).href;
    const [cmd, args] = process.platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler", target]]
      : process.platform === "darwin" ? ["open", [target]] : ["xdg-open", [target]];
    const child = spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true });
    child.on("error", () => {}); // no browser here: the link is already printed
    child.unref();
    const clean = () => rm(dir, { recursive: true, force: true }).catch(() => {});
    setTimeout(clean, 15_000).unref();
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, async () => { await clean(); process.exit(0); });
  } catch { /* the link is already printed */ }
}
