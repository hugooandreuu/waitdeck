// Only explicit local opt-in. The page never supplies a command, a path or a native ID.
import { spawn } from "node:child_process";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join, relative } from "node:path";
import { parseJson, unsupported, UUID } from "./util.js";

const before = { result: "failed", detail: "send_failed" };
const uncertain = { result: "failed", detail: "check_thread_before_retry" };
const delivered = { result: "delivered", detail: null };
// Print mode and turn/completed acknowledge a whole generation. Bound hung tools separately from setup.
const turnLimit = 30 * 60_000;

export function localTools(cwd, path, home) {
  function binary(name) {
    for (const dir of [join(home, ".local", "bin"), ...(path ?? "").split(delimiter)]) {
      if (!isAbsolute(dir)) continue;
      try {
        const exe = join(dir, process.platform === "win32" ? name + ".exe" : name);
        accessSync(exe, constants.X_OK);
        const inside = relative(realpathSync(cwd), realpathSync(exe));
        if (statSync(exe).isFile() && (isAbsolute(inside) || /^\.\.([\\/]|$)/.test(inside))) return exe;
      } catch { /* not installed here */ }
    }
  }
  return { cwd, claude: binary("claude"), codex: binary("codex") };
}

// The revision binds the log snapshot as well as the visible question. The path stays on the server.
export function enableResume(env, s, file, log, turnId) {
  if (!env.local?.[s.harness] || !log.completeLine || s.cwd !== env.local.cwd || s.state !== "done" || s.closed || s.parentId ||
      !s.lastText.trim() || !UUID.test(s.nativeId) || typeof turnId !== "string" || !UUID.test(turnId)) return;
  s.reply = "now";
  s.moment = { file, turnId, size: log.size, mtimeMs: log.mtimeMs, ino: log.ino };
}

function unchanged({ file, size, mtimeMs, ino }) {
  try {
    const current = statSync(file);
    return current.size === size && current.mtimeMs === mtimeMs && current.ino === ino;
  } catch { return false; }
}

export async function resume(env, name, id, text) {
  const { local, target } = env;
  if (!local?.[name] || !target?.moment || target.harness !== name || target.nativeId !== id ||
      target.reply !== "now" || local.cwd !== target.cwd || !UUID.test(id)) return unsupported();
  if (!unchanged(target.moment) || text.includes("\0")) return before;
  if (name === "codex") return codexTurn(env, id, text);
  // Print mode skips the trust prompt. Only run in the directory chosen at launch, without tools or commands.
  const args = ["-p", "--resume", id, "--safe-mode", "--permission-mode", "dontAsk", "--tools", "",
    "--strict-mcp-config", "--disable-slash-commands", "--output-format", "json"];
  try {
    const result = await env.run(local.claude, args, { cwd: local.cwd, input: text, timeoutMs: turnLimit, maxBytes: 4 * 1024 * 1024 });
    const row = parseJson(result.stdout);
    return result.code === 0 && !result.timedOut && row?.type === "result" && row.session_id === id &&
      row.subtype === "success" && row.is_error === false ? delivered : uncertain;
  } catch { return uncertain; }
}

// Separate stdio connection. A resume by name or "last" can silently select a different thread.
// No text goes out until both the thread and the last completed turn match the local transcript.
function codexTurn({ local, target, startCodex = spawn }, threadId, text) {
  return new Promise(resolve => {
    const child = startCodex(local.codex, ["app-server", "--listen", "stdio://"], {
      cwd: local.cwd, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "ignore"],
    });
    let buffer = "", step = 0, started = false, finished = false, turnId;
    let timer = setTimeout(() => stop(), 120_000);
    function stop(answer = started ? uncertain : before) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      child.stdin.destroy();
      child.stdout.destroy();
      child.kill();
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
        if (last?.id !== target.moment.turnId || last.status !== "completed" || !unchanged(target.moment)) return stop();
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
    for (const stream of [child, child.stdin, child.stdout]) stream.on("error", () => stop());
    child.once("close", () => stop());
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
    ask("initialize", { clientInfo: { name: "waitdeck", title: "Waitdeck", version: "0.4.0-beta.1" } });
  });
}
