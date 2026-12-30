#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, parse, resolve } from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const HELP = `waitdeck ${version}
See every coding agent you have running and what each one needs from you.

  waitdeck                   open the deck in your browser
  waitdeck --start           choose practice, T3 or a live link (replies need OK)
  waitdeck --demo            the same with invented sessions
  waitdeck --snapshot        review one manually anonymized message in memory.
                            No history, live tools or reply permissions.
  waitdeck --t3-only         load T3 Code sessions only
  waitdeck --allow-replies   let the page send replies to T3 Code
  waitdeck --t3-only --allow-replies --allow-subagents
                            also let the page start separate T3 threads.
                            Uses the source profile and project defaults.
  waitdeck --claude-live --allow-replies
                            link open Claude Code chats by a temporary /waitdeck-…
                            command. Only those chats. No history or CLI resumes.
  waitdeck --codex-live <ID> --allow-replies
                            experimental. Copy Session from /status in Codex CLI.
                            Creates a temporary profile hooks.json only if absent.
                            Review the Stop hook in /hooks. Only this ID can reply.
  waitdeck --allow-replies --resume-here
                            also resume finished Claude Code and Codex CLI chats
                            in this trusted folder. Close them elsewhere first.
  --resume-tree <folder>    trust this folder AND its subprojects (repeatable)
  --interactive             also let the page open a chat in this terminal.
                            Paste the copied reply there to use native tools.
  --start-on-yes            enable interactive mode and let "Yes, start" submit
                            a single Yes immediately with the CLI's usual tools.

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
      start: { type: "boolean", default: false },
      "t3-only": { type: "boolean", default: false }, snapshot: { type: "boolean", default: false },
      demo: { type: "boolean", default: false }, "allow-replies": { type: "boolean", default: false },
      "allow-subagents": { type: "boolean", default: false },
      "resume-here": { type: "boolean", default: false },
      "claude-live": { type: "boolean", default: false },
      "codex-live": { type: "string" },
      "resume-tree": { type: "string", multiple: true, default: [] },
      interactive: { type: "boolean", default: false },
      "start-on-yes": { type: "boolean", default: false },
      open: { type: "boolean", default: true }, port: { type: "string", default: "4747" },
      version: { type: "boolean", short: "v" }, help: { type: "boolean", short: "h" },
    },
  }).values;
} catch (e) {
  fail(`${e.message}\n\n${HELP}`);
}
if (options.help) { console.log(HELP); process.exit(0); }
if (options.version) { console.log(version); process.exit(0); }
if (options.start) {
  if (Object.entries(options).some(([k, v]) => !["start", "port", "open"].includes(k) && (Array.isArray(v) ? v.length : v)))
    fail("Use --start by itself. Pick a mode in the menu.");
  const { chooseStart } = await import("../src/start.js");
  const choice = await chooseStart();
  if (!choice) process.exit(0);
  Object.assign(options, choice);
}
const codexSession = options["codex-live"], awaitCodex = typeof options.selectCodex === "function";
const codexLive = awaitCodex || codexSession !== undefined;
if (codexLive && options["claude-live"]) fail("Use separate windows for --codex-live and --claude-live.");
if (codexSession !== undefined && !(await import("../src/live/wire.js")).isSession(codexSession)) fail("Use the Session ID shown by /status in Codex CLI.");
const linkMode = codexLive ? "--codex-live" : options["claude-live"] && "--claude-live";
if (options["allow-subagents"] && (!options["t3-only"] || !options["allow-replies"] || options.demo || options.snapshot ||
    linkMode || options["resume-here"] || options["resume-tree"].length || options.interactive || options["start-on-yes"]))
  fail("--allow-subagents requires --t3-only and --allow-replies without other modes.");
if (linkMode) {
  if (!options["allow-replies"]) fail(linkMode + " requires --allow-replies.");
  if (options.demo || options.snapshot || options["t3-only"] || options["resume-here"] || options["resume-tree"].length ||
      options.interactive || options["start-on-yes"]) fail(linkMode + " cannot be combined with other sources or resume modes.");
}
if (options.snapshot && (options.demo || options["t3-only"] || options["allow-replies"] || options["resume-here"] ||
    options["resume-tree"].length || options.interactive || options["start-on-yes"]))
  fail("--snapshot cannot be combined with other sources or reply permissions.");
if (options["start-on-yes"]) options.interactive = true;
if (options["resume-here"] && !options["allow-replies"]) fail("--resume-here requires --allow-replies.");
const trees = options["resume-tree"], resume = options["resume-here"] || trees.length > 0;
if (trees.length && !options["allow-replies"]) fail("--resume-tree requires --allow-replies.");
if (trees.some(p => !p.trim() || resolve(p) === parse(resolve(p)).root || resolve(p) === homedir()))
  fail("Choose a trusted project folder, not a drive, your entire home or an empty path.");
if (options.interactive && !resume) fail("--interactive requires --resume-tree or --resume-here.");
if (resume && options["t3-only"]) fail("Remove --t3-only to resume CLI chats.");
const port = Number(options.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) fail("--port must be a number between 0 and 65535.");

const { createWaitdeck } = await import("../src/server.js");
const { adapters: available } = await import("../src/adapters/index.js");
const adapters = options["t3-only"] ? available.filter(a => a.id === "t3") : available;
const { run } = await import("../src/adapters/util.js");
const { demoWorkspace } = await import("../src/demo.js");

const env = { home: homedir(), platform: process.platform, now: () => Date.now(), run, passive: !resume, t3Only: options["t3-only"],
  claudeHome: process.env.CLAUDE_CONFIG_DIR, codexHome: process.env.CODEX_HOME };
if (resume && !options.demo) {
  const { localTools } = await import("../src/adapters/resume.js");
  try { env.local = localTools(options["resume-here"] ? process.cwd() : null, process.env.PATH, env.home, trees); }
  catch { fail("Cannot open a trusted project folder. Check --resume-tree."); }
  if (env.local.cwd) console.log("Resume here:", env.local.cwd);
  for (const root of env.local.trees) console.log("Trusted folder including subprojects:", root.real);
  console.log(`CLI replies: ${["claude", "codex"].filter(k => env.local[k]).join(", ") || "no native CLI found"}. Close chats elsewhere before replying. This may use quota.`);
  if (options.interactive) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) fail("--interactive requires a terminal.");
    env.terminal = spawn;
    env.startOnYes = options["start-on-yes"];
    console.log(env.startOnYes
      ? 'Anyone with the page key can start work with "Yes" in eligible chats. Check this terminal for approvals.'
      : "Interactive mode: the page can open a native chat in this terminal. Check the chat before pasting.");
  }
}
const demo = options.demo && {
  firstSteps: !options["t3-only"],
  adapters: adapters.map(({ id, name }) => ({ id, name, found: true, detail: null, error: null })),
  sessions: options["t3-only"] ? now => demoWorkspace(now).filter(s => s.harness === "t3") : demoWorkspace,
};
let live;
if (linkMode) {
  const { activate } = await import("../src/live/bridge.js");
  try { live = await activate({ home: env.home, claudeHome: env.claudeHome, codexHome: env.codexHome, codexSession, awaitCodex }); }
  catch (e) {
    if (e.code === "BAD_CODEX_FOLDER") fail(e.cause?.code === "EEXIST"
      ? "There is already a hooks.json in your Codex profile. Left it unchanged. Continue in Codex."
      : "Cannot create a temporary hook. Check CODEX_HOME and use a plain, existing profile directory. " + e.message);
    fail(e.code === "BAD_CLAUDE_FOLDER"
      ? `The Claude Code configuration folder is not valid: ${env.claudeHome ?? join(env.home, ".claude")}\n${e.message}\nIt must be an existing folder, not a link, given as an absolute path. Check CLAUDE_CONFIG_DIR.`
      : e.message === "Live inbox already open"
        ? "A waitdeck " + linkMode + " is already open for this " + (codexLive ? "Codex profile" : "Claude Code folder") + ". Stop it first (Ctrl+C there)."
        : `Could not start ${linkMode}: ${e.message}`);
  }
  // Synchronous cleanup also covers a failed web listener. Never touch the
  // user's Claude settings or other skills.
  process.once("exit", live.close);
  // SIGHUP is also what Windows sends when the terminal window is closed.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => process.exit(0));
  if (awaitCodex) {
    console.log(live.hookFile);
    const id = await options.selectCodex();
    if (!id) process.exit(0);
    try { live.select(id); } catch (e) { fail(e.message); }
  }
}
const deck = createWaitdeck({ adapters, env, version, allowReplies: options["allow-replies"],
  allowSubagents: options["allow-subagents"], demo: demo || null, snapshot: options.snapshot, live });

let base;
try { base = await deck.listen(port); } catch (e) { fail(`Could not open port ${port}: ${e.code ?? e.message}`); }
const link = `${base}#t=${deck.token}`;
if (options["allow-subagents"]) console.log("The page can reply and start separate T3 threads. They use the project's permissions and may use quota. Stop them in T3.");
if (codexLive) console.log(`Experimental Codex link. Review only the Waitdeck Stop command in /hooks for this profile:
${live.hookFile}
The local filter runs on profile Stops. Only the selected chat can pass its question to the inbox.
Check the signal first. One answer per turn, up to 600 characters and 5 minutes. Replies can use tools and quota.
Use Ctrl+C for cleanup. If interrupted, check the unchanged file and descriptor before removing them.`);
else if (live) console.log(`In a trusted open Claude Code chat that uses ${live.claudeHome}, type ${live.command} (try /reload-skills if missing).
Only that chat's text questions wait here for up to 5 minutes. Replies can start work and use quota.
To stop waiting press Esc in Claude. Enter only queues your message behind the wait.
Delivered means only that the hook wrote your answer on this computer, not that Claude read it.
Use Ctrl+C for cleanup. If a crash leaves files behind, stop this inbox and verify its exact skill:
${join(live.claudeHome, "skills", live.command.slice(1), "SKILL.md")}
Only remove this unchanged skill and its matching .waitdeck-live-… descriptor listed in the skill arguments.`);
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
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, async () => { await clean(); process.exit(0); });
  } catch { /* the link is already printed */ }
}
