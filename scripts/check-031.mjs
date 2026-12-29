// Run via npm so we use the same npm CLI on Windows and Unix. No registry or real agents.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { evaluate, pilot, template } from "./pilot-031.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const npm = process.env.npm_execpath;
const { version } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));

async function install(dir) {
  const env = {
    PATH: process.env.PATH, HOME: dir, USERPROFILE: dir, CODEX_HOME: join(dir, "codex"), CLAUDE_CONFIG_DIR: join(dir, "claude"),
    TEMP: dir, TMP: dir, TMPDIR: dir, npm_config_userconfig: join(dir, "npmrc"),
    npm_config_cache: join(dir, "cache"), npm_config_update_notifier: "false", npm_config_offline: "true",
  };
  if (process.platform === "win32") Object.assign(env, {
    SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT,
    APPDATA: dir, LOCALAPPDATA: dir,
  });
  const exec = (file, args, cwd = dir) => execFileSync(file, args, { cwd, env, windowsHide: true, encoding: "utf8", timeout: 60000 }).trim();
  const [pack] = JSON.parse(exec(process.execPath, [npm, "pack", "--json", "--ignore-scripts", "--pack-destination", dir], root));
  assert.equal(pack.filename, "waitdeck-" + version + ".tgz");
  await writeFile(join(dir, "package.json"), '{"private":true}');
  exec(process.execPath, [npm, "install", "./" + pack.filename, "--offline", "--global=false", "--prefix", dir, "--ignore-scripts", "--no-audit", "--no-fund", "--no-save"]);
  const bin = "node_modules/.bin/waitdeck";
  const installed = process.platform === "win32"
    ? exec(process.env.ComSpec, ["/d", "/c", "node_modules\\.bin\\waitdeck.cmd --version"])
    : exec(join(dir, bin), ["--version"]);
  assert.equal(installed, version);
  const pkg = join(dir, "node_modules", "waitdeck");
  const child = spawn(process.execPath, [join(pkg, "bin", "waitdeck.js"), "--demo", "--no-open", "--port", "0"],
    { cwd: dir, env, windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
  const done = once(child, "close"), stop = setTimeout(() => child.kill(), 20000);
  try {
    let url;
    for await (const line of createInterface({ input: child.stdout })) {
      if (/^http:\/\/127\.0\.0\.1:\d+\/#t=\S+$/.test(line.trim())) { url = new URL(line.trim()); break; }
    }
    assert.ok(url, "Installed CLI did not start");
    const get = (path, headers) => fetch(url.origin + path, { headers, signal: AbortSignal.timeout(5000) });
    assert.equal((await get("/api/state")).status, 401);
    const headers = { Authorization: "Bearer " + url.hash.slice(3) };
    const state = await (await get("/api/state", headers)).json();
    assert.equal(state.version, version);
    assert.equal(state.demo, true);
    assert.equal(state.repliesEnabled, false);
    const questions = list => list.reduce((n, s) => n + s.asks.length, 0);
    assert.equal(questions(state.sessions), 7);
    assert.equal(questions(state.sessions.filter(s => s.project === "tide-api")), 4);
    assert.equal(state.sessions.filter(s => s.asks.length).length, 5);
    assert.deepEqual(state.advice.filter(a => a.code === "same_file").map(a => a.sessionIds), [["codex:zoom", "t3:gallery-keys"]]);
    const paused = state.sessions.find(s => s.id === "t3:gallery-keys");
    assert.ok(paused.queued && paused.queueHeld && paused.reply === "none");
    const html = await (await get("/")).text();
    assert.ok(html.includes('src="app.js"'));
    for (const [, file] of html.matchAll(/(?:src|href)="([a-z-]+\.(?:js|css))"/g)) {
      const r = await get("/" + file);
      assert.equal(r.status, 200, file);
      const folder = ["coach.js", "catalog.js"].includes(file) ? "src/core" : "ui";
      assert.equal(await r.text(), await readFile(join(root, folder, file), "utf8"), file);
    }
    const map = await get("/map.html");
    assert.equal(map.status, 200);
    const pageMap = await map.text();
    assert.match(pageMap, /id="practice"/);
    const scripts = [...pageMap.matchAll(/src="(demo-map-\d+\.js)"/g)];
    const sources = await Promise.all(scripts.map(async ([, file]) => (await get("/" + file)).text()));
    assert.ok(sources.some(code => code.includes("WaitdeckPractice.mount(")));
    console.log("OK", installed, process.platform, process.version, "offline · demo · 7 / 4 · 401 · read-only · practice");
    const base = join(root, "evidence-local");
    await mkdir(base, { recursive: true });
    const output = await mkdtemp(join(base, "pilot-031-"));
    await cp(join(pkg, "ui"), output, { recursive: true, filter: path => !path.endsWith("map.html") });
    for (const name of ["coach.js", "catalog.js"]) await cp(join(pkg, "src/core", name), join(output, name));
    const data = pilot(version);
    assert.ok(data.demo && !data.repliesEnabled);
    assert.equal(data.sessions.length, 20);
    assert.equal(new Set(data.sessions.map(s => s.id)).size, 20);
    for (let d = 1; d <= 5; d++) assert.equal(data.sessions.filter(s => s.project === "D" + d).length, 4);
    await writeFile(join(output, "demo-state.js"), "globalThis.WAITDECK_DEMO = " + JSON.stringify(data) + ";\n");
    const page = html.replace('<script src="i18n.js"', '<script src="demo-state.js"></script>\n$&');
    assert.notEqual(page, html);
    await writeFile(join(output, "index.html"), page);
    await writeFile(join(output, "ratings.csv"), template);
    console.log("20 fictional threads + ratings.csv", output);
  } finally {
    clearTimeout(stop);
    child.kill();
    await done;
  }
}

if (process.argv[2]) {
  const result = evaluate(await readFile(process.argv[2], "utf8"));
  console.log(result);
  if (result.status !== "UMBRAL CUMPLIDO") process.exitCode = 1;
} else {
  assert.ok(npm, "Use npm run check:031");
  const dir = await mkdtemp(join(tmpdir(), "waitdeck 031 "));
  try { await install(dir); }
  finally { await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
}
