import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isolated } from "./helpers/entry.js";

const script = fileURLToPath(new URL("../scripts/portable.mjs", import.meta.url));

function installation(t) {
  const box = isolated(t), target = join(box.home, "Año 2 & 3 ! pruebas");
  const run = (action, path = target) => spawnSync(process.execPath, [script, action, path],
    { cwd: box.home, env: box.env, encoding: "utf8", windowsHide: true, timeout: 15000 });
  const result = run("install");
  assert.equal(result.status, 0, result.stderr);
  return { ...box, target, run };
}

const chat = ["src/adapters/t3-chat.js", "ui/chat.js", "ui/chat.css"];
const past = [[], ["src/subagents.js"], ["src/subagents.js", "src/core/trace.js"],
  ["src/subagents.js", "src/core/trace.js", "ui/explorer.css", "ui/explorer.js"],
  ["src/subagents.js", "src/core/trace.js", "ui/explorer.css", "ui/explorer.js", "src/start.js", "ui/first.css", "ui/first.js"]];
for (const missing of [[], ...past.map(items => [...chat, ...items])].map(items => ["src/chat-stream.js", ...items])) {
test(`rollback recognises a previous inventory without ${missing.length} files and refuses foreign files`, t => {
  const { target, run } = installation(t);
  const marker = join(target, ".waitdeck-portable"), old = JSON.parse(readFileSync(marker, "utf8"));
  for (const added of missing) {
    const path = join(target, added);
    const i = old.hashes.indexOf(createHash("sha256").update(readFileSync(path)).digest("hex"));
    assert.ok(i >= 0);
    old.hashes.splice(i, 1);
    if (added !== missing.at(-1)) unlinkSync(path);
  }
  writeFileSync(marker, JSON.stringify(old));
  assert.notEqual(run("rollback").status, 0);
  assert.ok(existsSync(join(target, "bin/waitdeck.js")));
  unlinkSync(join(target, missing.at(-1)));
  const result = run("rollback");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(target), false);
});
}

test("portable copy starts both private modes away from the repo and rollback leaves the parent intact", async t => {
  const { home, target, run, open } = installation(t);
  const cli = join(target, "bin", "waitdeck.js"), from = (...args) => readFileSync(join(target, ...args), "utf8");
  assert.deepEqual(readdirSync(home), ["Año 2 & 3 ! pruebas"]);
  assert.equal(from("Waitdeck.cmd").includes(" --snapshot --port 0"), true);
  assert.equal(from("Demo.cmd").includes(" --demo --port 0"), true);
  assert.doesNotMatch(from("Waitdeck.cmd") + from("Demo.cmd"), /%\*|--allow|--resume|--interactive/i);
  assert.equal(existsSync(join(target, ".git")), false);
  assert.equal(existsSync(join(target, "evidence-local")), false);
  for (const mode of ["--snapshot", "--demo"]) {
    const client = await open([mode], { cli }), state = await client.state();
    assert.equal(state.demo, mode === "--demo");
    assert.equal(state.repliesEnabled, false);
    assert.equal((await client.post("send", {})).status, 403);
    if (state.demo) assert.equal((await client.get("/map.html")).status, 200);
    else {
      assert.deepEqual(state.sessions, []);
      assert.match(await (await client.get("/")).text(), /data-snapshot/);
      assert.equal((await client.post("snapshot", { authorized: true, message: "Should I update the example?", harness: "t3" })).status, 200);
    }
    await client.stop();
  }
  assert.notEqual(run("install").status, 0);
  const undone = run("rollback");
  assert.equal(undone.status, 0, undone.stderr);
  assert.deepEqual(readdirSync(home), []);
  assert.notEqual(run("rollback").status, 0);
});

test("rollback removes a partial copy after checking all surviving files and leaves external files alone", t => {
  const { target, home, run } = installation(t);
  const moved = join(home, "outside.css");
  renameSync(join(target, "ui", "style.css"), moved);
  const entry = join(target, "Demo.cmd"), bytes = readFileSync(entry);
  writeFileSync(entry, "edited");
  assert.notEqual(run("rollback").status, 0);
  assert.ok(existsSync(join(target, "bin", "waitdeck.js")));
  writeFileSync(entry, bytes);
  const undone = run("rollback");
  assert.equal(undone.status, 0, undone.stderr);
  assert.deepEqual(readdirSync(home), ["outside.css"]);
});

test("portable install never takes an existing folder, rollback refuses additions, edits and junctions before deleting", t => {
  const { run, target, mkdir } = installation(t);
  const other = mkdir("other"), marker = join(other, "keep.txt");
  writeFileSync(marker, "mine");
  assert.notEqual(run("install", other).status, 0);
  assert.notEqual(run("rollback", other).status, 0);
  const entry = join(target, "Waitdeck.cmd"), extra = join(target, "ui", "mine.txt");
  writeFileSync(extra, "stay");
  assert.notEqual(run("rollback").status, 0);
  assert.equal(readFileSync(extra, "utf8"), "stay");
  renameSync(extra, join(other, "added"));
  const bytes = readFileSync(entry);
  writeFileSync(entry, "edited");
  assert.notEqual(run("rollback").status, 0);
  assert.equal(readFileSync(entry, "utf8"), "edited");
  writeFileSync(entry, bytes);
  const link = join(other, "alias");
  symlinkSync(target, link, "junction");
  assert.notEqual(run("rollback", link).status, 0);
  const ui = join(target, "ui"), saved = join(other, "ui");
  renameSync(ui, saved);
  symlinkSync(saved, ui, "junction");
  assert.notEqual(run("rollback").status, 0);
  assert.ok(existsSync(join(saved, "index.html")));
  assert.ok(existsSync(entry));
  assert.equal(readFileSync(marker, "utf8"), "mine");
});

test("Windows launchers ignore arguments, open only a local link and never request an agent", { skip: process.platform !== "win32" }, t => {
  const { target, env } = installation(t);
  // Only the system's browser is mocked. The shell, app and authenticated HTTP call are real.
  writeFileSync(join(target, "check.cjs"), [
    'const cp = require("node:child_process");',
    'setTimeout(() => process.exit(9), 8000).unref();',
    'cp.spawn = (cmd, args, options) => {',
    '  if (!cmd.endsWith("rundll32.exe") || options.shell || args.length !== 2 || !args[1].startsWith("file:///")) process.exit(3);',
    '  const html = require("node:fs").readFileSync(new URL(args[1]), "utf8");',
    '  const url = new URL(html.match(/href="([^"]+)"/)[1]);',
    '  if (url.hostname !== "127.0.0.1" || !url.hash.startsWith("#t=")) process.exit(4);',
    '  require("node:http").get(url.origin + "/api/state", { agent: false, headers: { authorization: "Bearer " + url.hash.slice(3) } }, res => {',
    '    let data = ""; res.on("data", chunk => data += chunk).on("end", () => {',
    '      const s = JSON.parse(data);',
    '      if (s.demo !== (process.env.DEMO === "1") || s.repliesEnabled !== false || (!s.demo && s.sessions.length)) process.exit(5);',
    '      setImmediate(() => process.emit("SIGTERM"));',
    '    });',
    '  });',
    '  throw Error("Browser simulated");',
    '}; require("node:module").syncBuiltinESMExports();',
  ].join("\n"));
  for (const file of ["Waitdeck.cmd", "Demo.cmd"]) {
    const result = spawnSync(env.ComSpec, ["/d", "/v:on", "/c", file, "--allow-replies", "--resume-here"], {
      cwd: target, windowsHide: true, timeout: 15000, encoding: "utf8",
      env: { ...env, NODE_OPTIONS: "--require=./check.cjs", DEMO: file === "Demo.cmd" ? "1" : "0" },
    });
    assert.equal(result.status, 0, file + " " + result.stderr.slice(0, 360).replace(/#t=.*/g, ""));
  }
});
