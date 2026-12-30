// Executed by the already running client. An empty exit lets it stop.
import { connect } from "node:tls";
import { basename, isAbsolute } from "node:path";
import { once } from "node:events";
import { readAsks } from "../core/asks.js";
import { codexMaxReply, endpoint, fingerprint, frame, host, isSession, maxAsk, maxContinuations, maxReply, receive, selectedSession, tls, waitMs } from "./wire.js";

// Unlike the session-scoped Claude skill, the Codex hook runs for a profile.
// Match the exact session *before* opening the descriptor or contacting the inbox.
const selector = process.argv[3], codex = selector !== undefined;
const pin = selector === "select" ? selectedSession(process.argv[2]) : selector;

// After a crash the same chat can run an old hook and a new one together.
const old = "An old /waitdeck command could not reach its inbox. Check the current Waitdeck page. If it already shows this chat, ignore this notice.";

async function event() {
  const parts = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    if ((size += chunk.length) > 2 * 1024 * 1024) return;
    parts.push(chunk);
  }
  const input = JSON.parse(Buffer.concat(parts).toString("utf8"));
  const { session_id: id, last_assistant_message: text, cwd } = input;
  if (input.hook_event_name !== "Stop" || input.agent_id || input.agent_type || !isSession(id) ||
      (!codex && process.env.CLAUDE_CODE_SESSION_ID && process.env.CLAUDE_CODE_SESSION_ID !== id) ||
      (codex && (fingerprint(id.toLowerCase()) !== pin || !isSession(input.turn_id))) ||
      typeof cwd !== "string" || !isAbsolute(cwd) || typeof text !== "string" ||
      !text.isWellFormed() || text.includes("\0")) return;
  // Never read transcript_path or transmit a transcript, full path or tool input.
  // Even a follow-up Stop needs a fresh question AND a person to continue.
  const project = basename(cwd).replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 100);
  const set = codex ? 1 : Number.parseInt(process.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP, 10);
  const turn = { id, project, message: null, active: input.stop_hook_active ?? null,
    ...(codex && { turn: input.turn_id }),
    cap: set >= 0 ? Math.min(set, maxContinuations) : maxContinuations };
  // A text too long to show never leaves this process.
  if (text.length > maxAsk) return { ...turn, long: true };
  if (readAsks({ state: "done", lastText: text }).length) turn.message = text;
  return turn;
}

async function stop() {
  if (codex && !pin) { process.stdin.resume(); return; }
  const turn = await event();
  if (!turn) return;
  const target = endpoint(process.argv[2]);
  if (!target) return;
  const socket = connect({ ...tls, host, port: target.port,
    // Authentication is by TLS-PSK only, with no certificate path or fallback.
    rejectUnauthorized: false, pskCallback: () => ({ identity: "waitdeck", psk: target.key }) });
  socket.on("error", () => socket.destroy());
  const timer = setTimeout(() => socket.destroy(new Error("No live inbox")), 3000);
  try {
    try { await once(socket, "secureConnect"); }
    catch {
      // Shown to the person only: it does not continue the chat.
      if (!codex) process.stdout.write(frame({ systemMessage: old }));
      return;
    }
    clearTimeout(timer);
    if (socket.getCipher().name !== tls.ciphers) return;
    const result = receive(socket, waitMs + 5000);
    socket.write(frame(turn));
    const reply = await result;
    if (!turn.message || typeof reply?.text !== "string" || !reply.text.trim() || reply.text.length > (codex ? codexMaxReply : maxReply) ||
        reply.text.includes("\0") || !reply.text.isWellFormed() ||
        typeof reply.ticket !== "string" || !/^[0-9a-f]{32}$/.test(reply.ticket) || socket.destroyed) return;
    const additionalContext = "The person replied in Waitdeck to your last question. Existing permissions still apply.\n\n" + reply.text;
    const output = codex ? frame({ decision: "block", reason: reply.text })
      : frame({ hookSpecificOutput: { hookEventName: "Stop", additionalContext } });
    // This confirms writing the hook output, not whether the model acted on it.
    await new Promise((ok, fail) => process.stdout.write(output, e => e ? fail(e) : ok()));
    socket.end(frame({ written: reply.ticket }));
    await once(socket, "finish");
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}

process.stdout.on("error", () => process.exit(0));
try { await stop(); } catch { /* no matching listener, invalid input or interruption: stop normally */ }
