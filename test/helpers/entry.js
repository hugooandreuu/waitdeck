import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The child gets neither our homes nor our PATH. Only the fixture can provide a CLI.
export function isolated(t) {
  const home = mkdtempSync(join(tmpdir(), "wd-entry-")), children = new Set();
  const env = {
    HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home,
    APPDATA: join(home, "Roaming"), LOCALAPPDATA: join(home, "Local"),
    PATH: dirname(process.execPath), CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex"),
  };
  if (process.platform === "win32") Object.assign(env, { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec });
  t.after(async () => {
    await Promise.all([...children].map(stop));
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  });
  async function stop(child) {
    if (!children.has(child)) return;
    const closed = once(child, "close");
    child.kill();
    await closed;
  }
  function launch(args, { cli = fileURLToPath(new URL("../../bin/waitdeck.js", import.meta.url)), dir, cwd = home } = {}) {
    const child = spawn(process.execPath, [cli, ...args], { cwd, windowsHide: true,
      env: { ...env, PATH: dir ? dir + delimiter + env.PATH : env.PATH } });
    children.add(child);
    child.once("close", () => children.delete(child));
    return child;
  }
  async function open(args, options) {
    const child = launch(["--no-open", "--port", "0", ...args], options);
    const match = await new Promise((resolve, reject) => {
      let out = "";
      const timer = setTimeout(() => reject(Error("Waitdeck startup timed out")), 15_000);
      child.on("error", reject);
      child.stderr.resume();
      child.stdout.setEncoding("utf8").on("data", bytes => {
        out += bytes;
        const found = out.match(/(http:\/\/127\.0\.0\.1:\d+)\/#t=([^\s]+)/);
        if (found) { clearTimeout(timer); resolve(found); }
      });
      child.once("close", () => { clearTimeout(timer); reject(Error("Waitdeck stopped before opening")); });
    });
    const [, origin, token] = match, headers = { origin, authorization: "Bearer " + token, "content-type": "application/json" };
    const get = path => fetch(origin + path, { headers });
    return { origin, get, stop: () => stop(child), state: async () => (await get("/api/state")).json(),
      post: (path, body) => fetch(origin + "/api/" + path, { method: "POST", headers, body: JSON.stringify(body) }) };
  }
  return { home, env, launch, open, mkdir(...parts) {
    const path = join(home, ...parts);
    mkdirSync(path, { recursive: true });
    return path;
  } };
}
