// Twenty fictional decisions. The static page has no adapter, token or server.
import { buildState } from "../src/state.js";
import { demoSessions } from "../src/demo.js";

const topics = [
  "rename the label", "split the import into batches", "check the access policy", "compare the two parsers",
  "add an empty state", "test each browser separately", "review the migration", "trace the duplicate events",
  "fix the date format", "divide the translation work", "check the rollback plan", "investigate a slow query",
  "update the shortcut", "test the independent modules", "review the backup", "compare the cache strategies",
  "shorten the heading", "split the documentation", "review the permissions", "isolate the intermittent failure",
];

export function pilot(version, now = Date.now()) {
  const adapters = ["t3", "claude", "codex"].map((id, i) => ({
    id, name: ["T3 Code", "Claude Code", "Codex"][i], found: true, detail: null, error: null,
  }));
  const base = demoSessions(now)[0];
  const sessions = topics.map((topic, i) => {
    const day = 1 + Math.floor(i / 4), project = "D" + day, title = "H" + String(i + 1).padStart(2, "0");
    const harness = adapters[i % 3].id, since = new Date(now - (25 - i) * 60000).toISOString();
    const lastText = "Ready. Should I " + topic + "?";
    return { ...base, project, title, harness, id: harness + ":" + title, nativeId: title,
      cwd: "/demo/" + project, branch: "test/" + title, openUrl: null, parentId: null, model: null,
      state: "done", stateReason: null, closed: false, queued: false, reply: day <= 2 ? "none" : "now",
      since, lastActivityAt: since, compactions: 0, quota: null, tasks: [], edits: [], lastText,
      turns: [{ asked: "Review " + title, startedAt: new Date(Date.parse(since) - 60000).toISOString(),
        endedAt: since, state: "done", answer: lastText }] };
  });
  return buildState({ sessions, adapters, version, now, demo: true, repliesEnabled: false });
}

export const template = ["dia,hilo,regla,resultado", ...topics.map((_, i) => [1 + Math.floor(i / 4), i + 1, "", ""].join(","))].join("\n") + "\n";

export function evaluate(csv) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const seen = new Set();
  let adverse = 0, count = 0;
  if (header !== "dia,hilo,regla,resultado") throw Error("Cabecera incorrecta");
  for (const row of rows) {
    const [day, n, rule, value, ...extra] = row.split(",");
    if (extra.length || value == null || !/^([1-9]|1\d|20)$/.test(n) || seen.has(n) || Number(day) !== Math.ceil(Number(n) / 4))
      throw Error("Fila incompleta, repetida o fuera de su día");
    seen.add(n);
    if (!rule && !value) continue;
    if (!["clarify", "pause", "contract", "review", "isolate", "limit", "parallel", "solo"].includes(rule) ||
        !["util", "inutil", "erroneo", "ignorado"].includes(value)) throw Error("Regla o valoración desconocida");
    count++;
    if (value !== "util") adverse++;
  }
  return { count, adverse, status: adverse > 6 ? "NO-GO" : count < 20 ? "INCOMPLETO" : "UMBRAL CUMPLIDO" };
}
