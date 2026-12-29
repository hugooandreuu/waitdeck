// An authenticated, one-question connection to this particular Waitdeck process.
// A port may be reused after a crash. Never give the new listener any chat text.
// Use only the named pre-shared-key suite, with a different random key per run.
// There are no certificates, browser tokens, proxies or remote hosts on this link.
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { lstatSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";

export const host = "127.0.0.1";
export const tls = { ciphers: "PSK-AES128-GCM-SHA256", minVersion: "TLSv1.2", maxVersion: "TLSv1.2" };
export const waitMs = 300_000; // leave 30 seconds for hook startup and handoff
export const maxAsk = 20_000;
// Claude Code takes 10,000 characters of a hook's context, our opening line included. Both count UTF-16 units.
export const maxReply = 9_900;
// Keep even a non-ASCII answer comfortably below Codex's hook output budget.
export const codexMaxReply = 600;
// Claude Code ends a turn that Stop hooks continued this many times in a row.
export const maxContinuations = 8;
export const isSession = id => typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
export const fingerprint = text => createHash("sha256").update(text).digest("hex");

// The skill pins the descriptor's contents by filename. The key stays out of
// the skill, the command line, the browser, and the Claude configuration.
export function describe(home, port, key) {
  const text = JSON.stringify({ port, key: key.toString("hex") });
  const dir = mkdtempSync(join(home, ".waitdeck-live-"));
  const file = join(dir, fingerprint(text) + ".json");
  try { writeFileSync(file, text, { flag: "wx", mode: 0o600 }); }
  catch (error) {
    try { rmdirSync(dir); } catch { /* leave anything unexpected */ }
    throw error;
  }
  return { file, close() {
    try {
      if (!lstatSync(dir).isDirectory() || !lstatSync(file).isFile() || lstatSync(file).size !== text.length ||
          readFileSync(file, "utf8") !== text) return;
      unlinkSync(file);
      rmdirSync(dir);
    } catch { /* never delete replacements or additional files */ }
  } };
}

// A hook already loaded by the CLI can run after removal or before the
// user chooses. Consult just the session fingerprint, never the secret.
export function selectedSession(descriptor) {
  try {
    const file = descriptor + ".session", info = lstatSync(file);
    if (!info.isFile() || info.nlink !== 1 || info.size !== 64 ||
        (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077)))) return null;
    const hash = readFileSync(file, "utf8");
    return /^[0-9a-f]{64}$/.test(hash) ? hash : null;
  } catch { return null; }
}

export function endpoint(file) {
  const info = lstatSync(file);
  if (!info.isFile() || info.size > 256 || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077)))) return;
  const text = readFileSync(file, "utf8");
  if (basename(file) !== fingerprint(text) + ".json") return;
  const { port, key } = JSON.parse(text);
  if (Number.isInteger(port) && port > 0 && port <= 65535 && /^[0-9a-f]{64}$/.test(key))
    return { port, key: Buffer.from(key, "hex") };
}

// Each side speaks only when it is its turn. A partial frame, EOF or timeout
// is never an acknowledgement and can never authorize another attempt.
export function receive(socket, ms) {
  return new Promise((ok, fail) => {
    const chunks = [];
    let bytes = 0;
    const timeout = setTimeout(abort, ms);
    function done() {
      clearTimeout(timeout);
      socket.off("data", data).off("end", abort).off("error", abort).off("close", abort);
    }
    function abort() {
      done();
      socket.destroy();
      fail(new Error("Live connection lost"));
    }
    function data(chunk) {
      bytes += chunk.length;
      if (bytes > 128 * 1024) return abort();
      chunks.push(chunk);
      const end = chunk.indexOf(10);
      if (end < 0) return;
      if (end !== chunk.length - 1) return abort();
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        done();
        ok(value);
      } catch { abort(); }
    }
    if (socket.destroyed || socket.readableEnded) return abort();
    socket.on("data", data).once("end", abort).once("error", abort).once("close", abort);
  });
}

export const frame = value => JSON.stringify(value) + "\n";
