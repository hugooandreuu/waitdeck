// The map outside T3 Code: the same page as a private file, opened in the system's browser. A file page has no origin, like
// T3 Code's frame, so the service needs no new way in.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { toolsLang } from "../lang.js";
import { mapPage } from "./mcp.js";
import { readConfig } from "./service.js";

/** The last line of the file is a digest of all the rest: a page that quotes ours, or ours changed by someone, does not pass for it. */
const seal = (page) => `${page}<!-- waitdeck-map ${createHash("sha256").update(page).digest("base64url")} -->\n`;
export const isMapPage = (text) => {
  const at = text.lastIndexOf("<!-- waitdeck-map ");
  return at > 0 && seal(text.slice(0, at)) === text;
};

/** Writes the page, which carries the key, so that only its owner reads it. Returns its file:// address. */
export function writeMapPage(env) {
  const config = readConfig(env); // makes ~/.waitdeck and the key the first time
  const folder = join(env.home, ".waitdeck"), file = join(folder, "map.html");
  let there = null;
  try { there = readFileSync(file, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (there !== null && !isMapPage(there)) throw new Error(`${file} was not written by waitdeck-map: move it away and run this again.`);
  const temp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(temp, seal(mapPage({ ...config, lang: toolsLang(env) })), { mode: 0o600, flag: "wx" });
    renameSync(temp, file);
  } catch (error) {
    if (existsSync(temp)) unlinkSync(temp); // not rmSync: Node 24.0.0 on Windows leaves a file under an accented folder
    throw error;
  }
  return pathToFileURL(file).href;
}

/**
 * Hands the address to the system's browser, with no shell in between. Only the address of the file travels in the command
 * line, never the key. False if there is nothing to open it with.
 */
export function openPage(url, { platform = process.platform, start = spawn } = {}) {
  if (!url.startsWith("file://")) throw new Error("Only the map's own file is opened.");
  const [command, args] = platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]]
    : platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  return new Promise((done) => {
    try {
      const child = start(command, args, { stdio: "ignore", detached: true, windowsHide: true, shell: false });
      child.once("error", () => done(false));
      child.once("spawn", () => done(true));
      child.unref();
    } catch { done(false); }
  });
}
