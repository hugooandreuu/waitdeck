// Only explicit local opt-in. The page never supplies a command, a path or a native ID.
import { spawn } from "node:child_process";
import { accessSync, constants, readFileSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseJson, unsupported, UUID } from "./util.js";

const before = { result: "failed", detail: "send_failed" };
const uncertain = { result: "failed", detail: "check_thread_before_retry" };
const delivered = { result: "delivered", detail: null };
// Print mode and turn/completed acknowledge a whole generation. Bound hung tools separately from setup.
const turnLimit = 30 * 60_000;

const within = (root, path) => {
  const part = relative(root, path);
  return !isAbsolute(part) && !/^\.\.([\\/]|$)/.test(part);
};
function directory(path) {
  const real = realpathSync.native(path), info = statSync(real, { bigint: true });
  if (!info.isDirectory()) throw Error("Not a directory");
  return { path, real, key: `${info.dev}:${info.ino}` };
}

// npm's .cmd is a signpost, never an executable or a source of arguments.
// Only the two known Claude package entry points are eligible.
function npmClaude(dir) {
  const root = realpathSync.native(dir);
  const pkg = join(root, "node_modules", "@anthropic-ai", "claude-code");
  const manifest = join(pkg, "package.json");
  const info = statSync(manifest);
  if (!info.isFile() || info.size > 64 * 1024 || realpathSync.native(manifest) !== manifest) return;
  const data = parseJson(readFileSync(manifest, "utf8"));
  if (data?.name !== "@anthropic-ai/claude-code" || typeof data.bin?.claude !== "string") return;
  const entry = data.bin.claude.replace(/^\.\//, "");
  if (!["cli.js", "bin/claude.exe"].includes(entry)) return;
  const file = join(pkg, entry);
  if (realpathSync.native(file) === file) return { file, script: entry === "cli.js" };
}

function identity(file) {
  const info = statSync(file, { bigint: true });
  if (!info.isFile() || realpathSync.native(file) !== file) throw Error("CLI changed");
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

// Never switch to the next PATH entry after startup, even for an activity check.
export function localCommand(local, name, args) {
  const pin = local.pins?.[name];
  if (pin) {
    try {
      if (pin.key !== identity(local[name])) return;
    } catch { return; }
    if (pin.script) return [process.execPath, [local[name], ...args]];
  }
  if (local[name]) return [local[name], args];
}

export function localTools(cwd, path, home, roots = []) {
  const trees = roots.map(root => directory(resolve(root)));
  if (trees.length) {
    const user = directory(home);
    if (trees.some(tree => dirname(tree.real) === tree.real || tree.key === user.key || within(tree.real, user.real)))
      throw Error("Choose a project folder");
  }
  const here = cwd ? directory(cwd) : null;
  const excluded = [...trees, ...(here ? [here] : [])].flatMap(tree => [tree.path, tree.real]);
  const allowed = file => !excluded.some(root => within(root, file));
  const pins = {}, windows = process.platform === "win32";
  function binary(name) {
    for (const dir of [join(home, ".local", "bin"), ...(path ?? "").split(delimiter)]) {
      if (!isAbsolute(dir) || (windows && !/^[a-z]:[\\/]/i.test(dir)) || !allowed(dir)) continue;
      try {
        const real = realpathSync.native(join(dir, windows ? name + ".exe" : name));
        if (!allowed(real)) continue;
        accessSync(real, constants.X_OK);
        pins[name] = { key: identity(real) };
        return real;
      } catch { /* not installed here */ }
      if (windows && name === "claude") try {
        if (!statSync(join(dir, "claude.cmd")).isFile() || !allowed(realpathSync.native(dir))) continue;
        const npm = npmClaude(dir);
        if (!npm || !allowed(npm.file) || (npm.script && !allowed(realpathSync.native(process.execPath)))) continue;
        pins[name] = { key: identity(npm.file), script: npm.script };
        return npm.file;
      } catch { /* incomplete npm installation */ }
    }
  }
  return { cwd, here, trees, pins, claude: binary("claude"), codex: binary("codex") };
}

// Only consider local absolute paths below an explicit root. A symlink or junction
// cannot move a project outside it, and replacing a directory invalidates the page.
function project(local, cwd) {
  if (!cwd || !isAbsolute(cwd) || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(cwd)) return;
  if (process.platform === "win32" && !/^[a-z]:[\\/]/i.test(cwd)) return;
  if (resolve(cwd) !== cwd) return;
  try {
    if (local.cwd === cwd) {
      const dir = directory(cwd);
      if (dir.key !== local.here?.key || dir.real !== local.here.real) return;
      return dir;
    }
    for (const root of local.trees ?? []) {
      if (!within(root.path, cwd)) continue;
      const base = directory(root.path);
      if (base.real !== root.real || base.key !== root.key) continue;
      const dir = directory(cwd);
      if (dir.real === join(root.real, relative(root.path, cwd))) return dir;
    }
  } catch { /* missing, moved or inaccessible */ }
}

// The revision binds the log snapshot as well as the visible question. The path stays on the server.
export function enableResume(env, s, file, log, turnId) {
  if (!log.completeLine || s.state !== "done" || s.closed || s.parentId ||
      !s.lastText.trim() || !UUID.test(s.nativeId) || typeof turnId !== "string" || !UUID.test(turnId)) return;
  if (!env.local?.[s.harness]) { s.resumeBlock = env.local ? "tool" : "folder"; return; }
  const dir = project(env.local, s.cwd);
  if (!dir) { s.resumeBlock = "folder"; return; }
  s.reply = "now";
  s.moment = { file, turnId, size: log.size, mtimeMs: log.mtimeMs, ino: log.ino, dir };
}

function unchanged({ file, size, mtimeMs, ino }) {
  try {
    const current = statSync(file);
    return current.size === size && current.mtimeMs === mtimeMs && current.ino === ino;
  } catch { return false; }
}

function destination(env, name, id) {
  const { local, target } = env;
  if (!local?.[name] || !target?.moment || target.harness !== name || target.nativeId !== id ||
      target.reply !== "now" || !UUID.test(id)) return;
  const dir = project(local, target.cwd), saved = target.moment.dir;
  if (!dir || dir.key !== saved?.key || dir.real !== saved.real || dir.path !== saved.path || !unchanged(target.moment)) return;
  return { ...local, cwd: dir.path };
}

export function openTerminal(env, target, startYes = false) {
  const { harness, nativeId } = target;
  const local = destination({ ...env, target }, harness, nativeId);
  if (!local || !["claude", "codex"].includes(harness)) return;
  const args = [harness === "claude" ? "--resume" : "resume", nativeId];
  if (startYes) {
    if (!env.startOnYes) return;
    const { answerText, langOf } = globalThis.WaitdeckReply;
    args.push(answerText({ kind: "yesno" }, { yes: true }, langOf(target.lastText) ?? "en"));
  }
  const program = localCommand(local, harness, args);
  if (program) return env.terminal(...program, { cwd: local.cwd, stdio: "inherit", shell: false });
}

export async function resume(env, name, id, text) {
  const local = destination(env, name, id);
  if (!local) return unsupported();
  if (text.includes("\0")) return before;
  if (name === "codex") return codexTurn(env, local, id, text);
  // Print mode skips the trust prompt. Only run in a trusted directory, without tools or commands.
  const args = ["-p", "--resume", id, "--safe-mode", "--permission-mode", "dontAsk", "--tools", "",
    "--strict-mcp-config", "--disable-slash-commands", "--output-format", "json"];
  try {
    const program = localCommand(local, "claude", args);
    if (!program) return before;
    const result = await env.run(...program, { cwd: local.cwd, input: text, timeoutMs: turnLimit, maxBytes: 4 * 1024 * 1024, onClient: env.onClient });
    const row = parseJson(result.stdout);
    return result.code === 0 && !result.timedOut && row?.type === "result" && row.session_id === id &&
      row.subtype === "success" && row.is_error === false ? delivered : uncertain;
  } catch { return uncertain; }
}

// Separate stdio connection. A resume by name or "last" can silently select a different thread.
// No text goes out until both the thread and the last completed turn match the local transcript.
function codexTurn(env, local, threadId, text) {
  const { target, startCodex = spawn } = env;
  return new Promise(resolve => {
    const program = localCommand(local, "codex", ["app-server", "--listen", "stdio://"]);
    if (!program) return resolve(before);
    const child = startCodex(...program, {
      cwd: local.cwd, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "ignore"],
    });
    let buffer = "", step = 0, started = false, finished = false, turnId;
    let timer = setTimeout(() => stop(), 120_000);
    function stop(answer = started ? uncertain : before, closed = false) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      child.stdin.destroy();
      child.stdout.destroy();
      if (!closed) {
        try { child.kill(); } catch { /* only close can release the chat */ }
      }
      resolve(answer);
    }
    const write = data => child.stdin.write(JSON.stringify(data) + "\n");
    const ask = (method, params) => write({ id: ++step, method, params });
    function receive(row) {
      if (!row || row.error) return stop();
      if (row.method) {
        if (row.id != null) return stop(); // never grant an approval or provide a tool
        // turn/start can steer an active turn. Notifications can be newer than the pending list response.
        if (!started && row.params?.threadId === threadId &&
            (row.method === "turn/started" || row.method === "turn/completed" ||
              (row.method === "thread/status/changed" && row.params.status?.type !== "idle"))) return stop();
        if (row.method === "turn/completed" && turnId && row.params?.threadId === threadId &&
            row.params.turn?.id === turnId) stop(row.params.turn.status === "completed" ? delivered : uncertain);
        return;
      }
      const result = row.result;
      if (!result || row.id !== step) return stop();
      if (step === 1) {
        write({ method: "initialized" });
        ask("thread/resume", { threadId, sandbox: "read-only", approvalPolicy: "never", excludeTurns: true });
      } else if (step === 2) {
        const t = result.thread;
        if (t?.id !== threadId || t.parentThreadId || t.source !== "cli" || t.originator !== "codex_cli_rs" ||
            t.status?.type !== "idle" || t.cwd !== local.cwd ||
            t.path !== target.moment.file || result.cwd !== local.cwd || result.approvalPolicy !== "never" ||
            result.sandbox?.type !== "readOnly" || result.sandbox.networkAccess !== false) return stop();
        ask("thread/turns/list", { threadId, limit: 1, sortDirection: "desc" });
      } else if (step === 3) {
        const last = result.data?.[0];
        if (last?.id !== target.moment.turnId || last.status !== "completed" || !destination(env, "codex", threadId)) return stop();
        started = true;
        ask("turn/start", { threadId, input: [{ type: "text", text, text_elements: [] }],
          sandboxPolicy: { type: "readOnly", networkAccess: false }, approvalPolicy: "never" });
      } else if (step === 4 && !turnId && typeof result.turn?.id === "string" && UUID.test(result.turn.id) &&
                 result.turn.id !== target.moment.turnId) {
        turnId = result.turn.id;
        clearTimeout(timer);
        timer = setTimeout(() => stop(), turnLimit);
      } else stop();
    }
    env.onClient?.(child, () => stop());
    for (const stream of [child, child.stdin, child.stdout]) stream.on("error", () => stop());
    child.once("close", () => stop(undefined, true));
    child.stdout.setEncoding("utf8").on("data", chunk => {
      buffer += chunk;
      if (buffer.length > 4 * 1024 * 1024) return stop();
      let i;
      while (!finished && (i = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        receive(parseJson(line));
      }
    });
    ask("initialize", { clientInfo: { name: "waitdeck", title: "Waitdeck", version: "0.4.0-beta.2" } });
  });
}
