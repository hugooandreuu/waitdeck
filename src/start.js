// A launcher, not another permissions model. Turn one explicit choice into
// ordinary CLI flags, then let waitdeck.js validate and run them as usual.
import { createInterface } from "node:readline";
import { known } from "./lang.js";

export async function chooseStart() {
  const language = known(Intl.DateTimeFormat().resolvedOptions().locale) ?? "en";
  const words = globalThis.WAITDECK_I18N;
  if (!words[language]) await import("../ui/lang/" + language + ".js");
  const t = words[language], m = t.startMenu;
  const lines = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  const reader = lines[Symbol.asyncIterator]();
  let chooseAfterSetup = false;
  async function ask(prompt) {
    process.stdout.write("\n" + prompt + "\n> ");
    const { value } = await reader.next();
    return value?.trim();
  }
  try {
    console.log(["Waitdeck", "", "  1   " + t.firstTask.name + " · " + t.firstTask.badge,
      "  2   T3 Code · " + m.read, "  3   T3 Code · " + m.send,
      "  4   Claude Code · " + m.live, "  5   Codex · " + m.live,
      "  6   T3 Code · " + t.worker.menu, "  0   " + t.round.leave].join("\n"));
    const mode = await ask(m.guide);
    if (mode === "1" || mode === "") return { demo: true };
    if (mode === "2") return { "t3-only": true };
    if (mode === "6") {
      console.log(t.worker.risk);
      if (await ask(t.worker.grant) === "OK")
        return { "t3-only": true, "allow-replies": true, "allow-subagents": true };
      return;
    }
    if (!["3", "4", "5"].includes(mode)) return;
    let flags;
    if (mode === "3") {
      console.log(t.review.cost);
      flags = { "t3-only": true };
    } else {
      console.log(mode === "4" ? m.skill : t.entryHints.experimental + " · " + m.hook);
      console.log(mode === "4" ? t.liveChat.permissions : t.codexLive.permissions);
      if (mode === "4") flags = { "claude-live": true };
      else {
        if ((await ask(m.approve)) !== "OK") return;
        // Some CLI versions load profile hooks at startup. Create the inert
        // command first, then ask for the ID using the same terminal reader.
        chooseAfterSetup = true;
        return { "allow-replies": true, async selectCodex() {
          try { return await ask(t.codexPrep.ready + "\n" + m.selected); }
          finally { lines.close(); }
        } };
      }
    }
    if ((await ask(m.approve)) === "OK") return { ...flags, "allow-replies": true };
  } finally { if (!chooseAfterSetup) lines.close(); }
}
