// Launch the real CLI with the menu as the only source of permission.
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import { isolated } from "./helpers/entry.js";

async function choose(t, input, flags = []) {
  const f = isolated(t), cc = f.mkdir(".claude"), cx = f.mkdir(".codex");
  const child = f.launch(["--start", "--no-open", "--port", "0", ...flags]);
  const outcome = await new Promise((ok, fail) => {
    let output = "";
    const deadline = setTimeout(() => fail(new Error("No answer from the menu")), 9000);
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.stdout.on("data", bytes => {
      output += bytes;
      const link = output.match(/(http:\/\/127\.0\.0\.1:\d+)\/#t=(\S+)/);
      if (link) { clearTimeout(deadline); ok({ link }); }
    });
    child.once("close", code => { clearTimeout(deadline); ok({ code }); });
    child.stdin.end(input);
  });
  const clean = () => { assert.deepEqual(readdirSync(cc), []); assert.deepEqual(readdirSync(cx), []); };
  if (!outcome.link) return { clean, code: outcome.code };
  const [, origin, token] = outcome.link;
  const r = await fetch(origin + "/api/state", { headers: { authorization: "Bearer " + token, origin } });
  assert.equal(r.status, 200);
  return { state: await r.json(), clean };
}

test("Start opens the practice on Enter and T3 read-only on 2", async t => {
  const d = await choose(t, "\n");
  assert.ok(d.state?.demo && d.state.firstSteps);
  assert.equal(d.state.repliesEnabled, false);
  d.clean();
  const read = await choose(t, "2\n");
  assert.equal(read.state?.demo, false);
  assert.equal(read.state.repliesEnabled, false);
  assert.deepEqual(read.state.sessions, []);
  assert.deepEqual(read.state.adapters.map(a => a.id), ["t3"]);
  read.clean();
});

test("cancel, bad choices, implicit permissions and malformed session IDs create no link or profile files", async t => {
  for (const [input, flags] of [["0\n"], ["wrong\n"], ["3\n"], ["4\n\n"], ["5\nabc & calc\nOK\n"],
    ["5\n019aa123-0abd-722b-8549-0123456789ab\nno\n"], ["5\nOK\n"], ["5\nOK\nabc & calc\n"],
    ["\n", ["--allow-replies"]], ["\n", ["--resume-here"]]]) {
    const result = await choose(t, input, flags);
    assert.ok(result.code != null && !result.state, input);
    result.clean();
  }
});

test("only choice 6 with OK enables T3 worker creation, without touching other profiles", async t => {
  for (const input of ["6\n","6\nno\n"]) {
    const result = await choose(t,input);
    assert.equal(result.code,0);
    result.clean();
  }
  for (const input of ["1\n","2\n","3\nOK\n"]) assert.ok(!(await choose(t,input)).state.subagentsEnabled);
  const enabled = await choose(t,"6\nOK\n");
  assert.equal(enabled.state?.subagentsEnabled,true);
  assert.equal(enabled.state.repliesEnabled,true);
  assert.deepEqual(enabled.state.adapters.map(a=>a.id),["t3"]);
  enabled.clean();
});

test("each explicit permission starts only the chosen local source", async t => {
  const reply = (await choose(t, "3\nOK\n")).state;
  assert.equal(reply?.repliesEnabled, true);
  assert.deepEqual(reply.adapters.map(a => a.id), ["t3"]);
  assert.ok(!reply.live);
  const claude = (await choose(t, "4\nOK\n")).state;
  assert.match(claude?.live.command, /^\/waitdeck-/);
  const codex = (await choose(t, "5\nOK\n019aa123-0abd-722b-8549-0123456789ab\n")).state;
  assert.equal(codex?.live.harness, "codex");
  assert.equal(codex.live.command, "/hooks");
  for (const s of [claude, codex]) assert.ok(!s.sessions.length && s.repliesEnabled);
});

if (process.platform === "win32") test("opening just the launcher inside a zip explains extraction before invoking Node", async t => {
  const f = isolated(t);
  const { copyFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const folder = f.mkdir("Waitdeck (copy) & 1.zip.tmp");
  copyFileSync(new URL("../Start-Waitdeck.cmd", import.meta.url), join(folder,"Start-Waitdeck.cmd"));
  const r = spawnSync(process.env.ComSpec, ["/D", "/C", "Start-Waitdeck.cmd"],
    { windowsHide: true, cwd: folder, env: f.env, input: "\r\n", encoding:"utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Extract all/);
  assert.match(r.stdout, /Extraer todo/);
  assert.doesNotMatch(r.stdout+r.stderr, /MODULE_NOT_FOUND|Cannot find module/);
});

if (process.platform === "win32") test("the Windows launcher ignores arguments, finds Node on PATH and exits on 0", async t => {
  const f = isolated(t);
  const file = new URL("../Start-Waitdeck.cmd", import.meta.url);
  assert.doesNotMatch(readFileSync(file, "utf8"), /%\*|%1\b/);
  const { spawn } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const child = spawn(process.env.ComSpec, ["/D", "/C", '""' + fileURLToPath(file) + '" --allow-replies"'],
    { windowsHide: true, cwd: f.home, env: f.env, windowsVerbatimArguments: true });
  let out = "";
  child.stdout.on("data", bytes => { out += bytes; });
  child.stderr.resume();
  const finish = once(child, "close");
  t.after(() => { if (child.exitCode === null) child.kill(); });
  child.stdin.end("0\r\n");
  const [code] = await finish;
  assert.equal(code, 0);
  assert.match(out, /T3 Code/);
  assert.match(out, /Claude Code/);
  assert.doesNotMatch(out, /http:\/\//);
});
