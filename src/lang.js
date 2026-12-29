// The language of Waitdeck: the one the person already chose in their tools.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "../ui/i18n.js";

export const { known } = globalThis.WAITDECK_LANGS;
export const LANGS = Object.keys(globalThis.WAITDECK_LANGS.names);

/** T3 Code's setting, then Claude Code's. Null if neither says one that Waitdeck speaks. Only that word is taken from the files. */
export function toolsLang({ home, claudeHome, t3Only }) {
  const files = [[home, ".t3", "userdata", "client-settings.json"]];
  if (!t3Only) files.push([claudeHome || join(home, ".claude"), "settings.json"]);
  for (const file of files) {
    try {
      const lang = known(JSON.parse(readFileSync(join(...file), "utf8")).language);
      if (lang) return lang;
    } catch { /* not there, or not readable: the next one */ }
  }
  return null;
}
