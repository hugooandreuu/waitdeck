#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMapService, isRunning, readConfig } from "../src/map/service.js";
import { createMcp, serveStdio } from "../src/map/mcp.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const SELF = fileURLToPath(import.meta.url);
const env = { home: homedir(), platform: process.platform, now: () => Date.now() };
const HELP = `waitdeck-map ${version}
A live map of your open T3 Code threads, inside T3 Code.

  waitdeck-map mcp         the connector: add this command in T3 Code, Settings, MCP servers
  waitdeck-map serve       the local service the map reads (the connector starts it when needed)
  waitdeck-map autostart   Windows: start the service when you sign in
  waitdeck-map no-autostart

It only reads, and nothing leaves this computer.`;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Starts the service on its own, so that it outlives the session that needed it. */
async function ensure() {
  const config = readConfig(env);
  if (await isRunning(config)) return true;
  spawn(process.execPath, [SELF, "serve"], { detached: true, stdio: "ignore", windowsHide: true, cwd: homedir() }).on("error", () => {}).unref();
  for (const end = Date.now() + 6_000; Date.now() < end;) { await pause(250); if (await isRunning(config)) return true; }
  return false;
}

const startupFile = () => join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "waitdeck-map.vbs");
const command = process.argv[2];
if (command === "serve") {
  const config = readConfig(env);
  try { await createMapService({ env, key: () => readConfig(env).token }).listen(config.port); } catch (error) {
    if (error.code === "EADDRINUSE" && await isRunning(config)) process.exit(0); // already on
    console.error(`Could not open port ${config.port}: ${error.code ?? error.message}`);
    process.exit(1);
  }
  console.log(`The map is being served on this computer, port ${config.port}. Ctrl+C stops it.`);
} else if (command === "mcp") {
  serveStdio(createMcp({ config: () => readConfig(env), version, ensure }), process.stdin, process.stdout);
} else if (command === "autostart" || command === "no-autostart") {
  if (process.platform !== "win32") { console.error("Only on Windows for now. Elsewhere, add \"waitdeck-map serve\" to your session's startup."); process.exit(1); }
  if (command === "autostart") {
    // Windows Script Host is what starts a console program without its black window. UTF-16 so that any folder name works.
    writeFileSync(startupFile(), `\ufeffCreateObject("WScript.Shell").Run """${process.execPath}"" ""${SELF}"" serve", 0, False\r\n`, "utf16le");
    console.log(`Done: ${startupFile()}`);
  } else { rmSync(startupFile(), { force: true }); console.log("Removed."); }
} else { console.log(HELP); if (command && !/^(?:-h|--help|help)$/.test(command)) process.exit(1); }
