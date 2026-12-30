// Two matched sets of invented tasks. Only the demo page calls this function.
// Answer keys are written in advance, never inferred from the guide's advice.
import { readAdvice } from "../core/advice.js";
import { observed } from "../core/observed.js";
import { demoSessions } from "../demo.js";

export function exercises(now) {
  const demo = demoSessions(now);
  const fromMap = id => demo.find(s => s.id === id);
  const task = (project, file, harness, { modelId, lines = 0 } = {}) => {
    const at = new Date(now - 120_000).toISOString(), cwd = "/work/" + project;
    return {
      id: harness + ":" + file, harness, cwd, project, modelId, state: lines ? "done" : "working",
      since: at, lastActivityAt: at, lastText: "", turns: [],
      edits: [{ path: cwd + "/" + file, at, added: lines }],
    };
  };
  function scene(code, size, expected, ...sessions) {
    const [main] = sessions;
    return {
      code, expected, project: main.project,
      files: sessions.map(s => s.edits[0].path.slice(s.cwd.length + 1)),
      tools: sessions.map(s => s.harness),
      facts: observed(main, readAdvice(sessions, now), now),
      // Planned tasks are independent in scope. An observed write collision
      // overrides that plan, even when the file names alone are ambiguous.
      settings: { size, split: "separate", risk: "routine" },
    };
  }
  return [
    [
      scene("heading", "small", "solo", task("tide-api", "reports/week.ts", "codex", { modelId: "model-1" })),
      scene("export", "large", "parallel", task("field-notes", "pdf/export.py", "claude"), task("field-notes", "html/export.py", "t3")),
      scene("prices", "large", "contract", task("orchard-shop", "cart/price.ts", "t3"), task("orchard-shop", "cart/price.ts", "codex")),
      scene("cleanup", "large", "review", task("tide-api", "sessions/cleanup.sql", "t3", { lines: 92, modelId: "gpt-6.3-astra" })),
    ], [
      scene("gallery", "large", "contract", fromMap("codex:zoom"), fromMap("t3:gallery-keys")),
      scene("caption", "small", "solo", task("orchard-shop", "product/caption.tsx", "claude", { modelId: "model-2" })),
      scene("csv", "large", "review", fromMap("claude:importer")),
      scene("reports", "large", "parallel", task("tide-api", "daily/report.ts", "t3"), task("tide-api", "annual/report.ts", "codex")),
    ],
  ];
}
