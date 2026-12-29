// Temporary opt-in files. Create exclusively and only remove the exact,
// unchanged file we wrote. Never merge with the person's preferences.
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, parse } from "node:path";

// Claude Code replaces ${...} inside a hook's command and args, so a path holding it would be changed.
function checkPath(value, key) {
  const usable = typeof value === "string" && isAbsolute(value) && value.isWellFormed() && !value.includes("${")
    && !/[\x00-\x1f]/.test(value) && !(process.platform === "win32" && /^[\\/]$/.test(parse(value).root));
  if (!usable) throw new TypeError(`${key} must be a literal absolute path`);
}

// A JSON string is also a YAML string, once the characters YAML treats differently are escaped.
const quote = (text) => JSON.stringify(text)
  .replace(/[\x7f-\x9f\u2028\u2029\ufeff\ufffe\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

const contents = (name, hook, descriptor) => `---
name: ${name}
description: ${quote("Asks to link this open session to Waitdeck and repeats a pending question in plain text. Runs only when the person types the command.")}
disable-model-invocation: true
hooks:
  Stop:
    - hooks:
        - type: command
          command: ${quote(process.execPath)}
          args:
            - ${quote(hook)}
            - ${quote(descriptor)}
          timeout: 330
---

The person typed /${name} to link this open session to Waitdeck. These instructions loading proves nothing: Waitdeck may have been closed and this command be old.

- If your last message before this command asked a question in text that is still unanswered, repeat that question faithfully, with its options and only the context needed to answer it. Leave out secrets and personal data, and propose no actions.
- Otherwise say in one sentence, in the person's language, that the command ran and that the Waitdeck page shows this chat once it has really heard from it. Ask nothing.
- Never say that it is linked or connected: you cannot know. Only the person can check the current Waitdeck page.

After this command, when you need a decision from the person, ask it in plain text in your reply. This never replaces a permission prompt. Never make up an answer, and never take the link as consent for anything. Use no tools for this.
`;

const look = (path) => lstatSync(path, { bigint: true });
// On Windows Node 22.15 and 24.0 return dev=0 for lstat, but the actual
// volume ID for fstat of that very same file. Still require the file ID
// and creation time, as well as an unchanged chain of parent directories.
const same = (a, b) => a.ino === b.ino && (a.dev === b.dev ||
  (process.platform === "win32" && a.dev === 0n && a.birthtimeNs === b.birthtimeNs));

// Node reports Windows junctions as symbolic links too.
function realFolder(path) {
  const found = look(path);
  if (found.isSymbolicLink() || !found.isDirectory()) throw new Error(`not a folder, or a link: ${path}`);
  return { path, found };
}

const unchanged = (folders) => folders.every(({ path, found }) => same(realFolder(path).found, found));

export function installSkill({ claudeHome, run, hook, descriptor }) {
  if (typeof run !== "string" || !/^[0-9a-f]{24}$/.test(run)) throw new TypeError("run must be 24 lowercase hex characters");
  checkPath(claudeHome, "claudeHome");
  checkPath(hook, "hook");
  checkPath(descriptor, "descriptor");
  checkPath(process.execPath, "the Node path");

  const name = `waitdeck-${run.slice(0, 6)}`;
  const home = realFolder(claudeHome);
  const skills = join(claudeHome, "skills");
  try { mkdirSync(skills); } catch (error) { if (error.code !== "EEXIST") throw error; }
  const parents = [home, realFolder(skills)];
  const folder = join(skills, name);
  mkdirSync(folder, { mode: 0o700 }); // Throws if anything is already there.
  const close = temporaryFile([...parents, realFolder(folder)], join(folder, "SKILL.md"),
    Buffer.from(contents(name, hook, descriptor)), folder);
  return { name, close };
}

// Codex runs command hooks in a shell, with the project as working directory.
// Use absolute paths and literals ONLY. On Windows the host may use cmd
// or PowerShell. Invoke one known shell with the same literal in both.
export function installCodexHook({ codexHome, hook, descriptor, pin, awaitCodex = false }) {
  const valid = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
  if (awaitCodex ? pin !== undefined : !valid(pin)) throw new TypeError("Invalid Codex chat fingerprint");
  const win = process.platform === "win32";
  const args = [process.execPath, hook, descriptor].map(value => {
    checkPath(value, "path");
    // PowerShell treats typographic quotes like ASCII delimiters.
    if (/['"%!&|<>^`$;()#\u2018-\u201f\u2028\u2029]/.test(value) || (win && !/^[a-z]:[\\/]/i.test(value)))
      throw new TypeError("Use simple local paths for the Codex hook");
    return "'" + value + "'";
  });
  const exec = args.join(" ") + " " + (awaitCodex ? "select" : pin);
  let command = exec;
  if (win) {
    const root = process.env.SystemRoot;
    if (!/^[a-z]:\\[\w.-]+(?:\\[\w.-]+)*$/i.test(root)) throw new TypeError("Expected a simple absolute Windows path");
    const ps = join(root, "System32/WindowsPowerShell/v1.0/powershell.exe");
    command = ps + ' -NoProfile -NonInteractive -Command "& ' + exec + '"';
  }
  const text = JSON.stringify({ description: "Waitdeck · temporary, one chat", hooks: {
    Stop: [{ hooks: [{ type: "command", command, timeout: 330 }] }],
  } }, null, 2) + "\n";
  const file = join(codexHome, "hooks.json");
  const privateDir = awaitCodex && realFolder(dirname(descriptor));
  const remove = temporaryFile([realFolder(codexHome)], file, Buffer.from(text));
  // The trusted command stays identical if the person starts Codex before
  // copying the session ID. Until then, the local filter matches nothing.
  let clear;
  return {
    file,
    select(hash) {
      if (!privateDir || clear || !valid(hash)) throw new Error("Cannot change the selected chat");
      clear = temporaryFile([privateDir], descriptor + ".session", Buffer.from(hash));
    },
    close() { clear?.(); remove(); },
  };
}

function temporaryFile(folders, file, text, folder) {
  let written;
  try {
    if (!unchanged(folders)) throw new Error("the hook folder changed during setup");
    const handle = openSync(file, "wx", 0o600);
    try {
      written = fstatSync(handle, { bigint: true });
      writeFileSync(handle, text);
    } finally {
      closeSync(handle);
    }
    if (!unchanged(folders) || !same(look(file), written)) throw new Error("the hook was replaced during setup");
  } catch (error) {
    try {
      if (unchanged(folders)) {
        if (written && same(look(file), written)) unlinkSync(file);
        if (folder) rmdirSync(folder);
      }
    } catch { /* What cannot be shown to be ours stays. */ }
    throw error;
  }

  let done = false;
  function close() {
    if (done) return;
    try {
      if (!unchanged(folders)) return;
      try {
        const found = look(file);
        if (!found.isFile() || found.size !== BigInt(text.length) || !same(found, written) || !readFileSync(file).equals(text)) return;
        unlinkSync(file);
      } catch (error) {
        if (error.code !== "ENOENT") return;
      }
      done = true; // From here on the file identity could be given to a new file.
      if (folder) rmdirSync(folder); // Fails, and leaves it, when something else is inside.
    } catch { /* Closing never throws: what is in doubt stays. */ }
  }
  return close;
}
