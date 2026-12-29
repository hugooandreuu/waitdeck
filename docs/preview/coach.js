// A suggestion is computed from closed choices and observed signals only.
// Neither the agent's question nor its title is an instruction.
(() => {
  "use strict";
  function assess(facts, { size, split, risk }) {
    if (facts.permission || facts.input) return "clarify";
    if (facts.blocked) return "pause";
    if (facts.collisions?.length || split === "shared") return "contract";
    if (facts.review) return "review";
    if (!["separate", "explore"].includes(split) || !["routine", "critical"].includes(risk)
      || (!["small", "large"].includes(size) && split !== "explore")) return "clarify";
    if (risk === "critical") return "review";
    if (split === "explore" || facts.compacted >= 2) return "isolate";
    if (size === "large" && split === "separate") return facts.near ? "limit" : "parallel";
    return "solo";
  }
  const sources = [
    ["Anthropic", "https://www.anthropic.com/research/building-effective-agents"],
    ["Google Cloud", "https://docs.cloud.google.com/architecture/choose-design-pattern-agentic-ai-system"],
    ["Context engineering", "https://www.anthropic.com/research/effective-context-engineering-for-ai-agents"],
  ];
  function draft(mode, words) {
    return [words[mode][2], words.finish, words.scope].join("\n\n");
  }
  // Illustrative fixed-effort configurations. These are list prices per million standard
  // input/output tokens, not a quote, an entitlement, a timing estimate or a benchmark.
  const checked = "2026-12-29";
  function plan(facts, mode) {
    if (facts.permission || facts.input || facts.blocked || facts.collisions?.length || !["solo", "isolate", "parallel", "review"].includes(mode)) return null;
    if (mode === "solo") return { effort: "low", examples: [] };
    const review = mode === "review";
    const examples = [];
    const family = facts.harness === "t3" ? facts.modelId?.split("-")[0] : facts.harness;
    if (family !== "claude") examples.push({
      name: review ? "GPT-6.3 Astra" : "GPT-5.4 mini", input: review ? 8 : 0.75, output: review ? 40 : 4.5,
      url: "https://developers.openai.com/api/docs/models/" + (review ? "gpt-6.3-astra" : "gpt-5.4-mini"),
    });
    if (family !== "codex" && family !== "gpt") examples.push({
      name: "Claude Sonnet 5.6", input: 2, output: 10, url: "https://platform.claude.com/docs/en/about-claude/pricing",
      effortUrl: "https://platform.claude.com/docs/en/build-with-claude/effort",
    });
    return { effort: review ? "high" : "medium", examples };
  }
  function peers(thread, threads) {
    const keys = new Set(thread.coach.collisions);
    if (!keys.size) return [];
    return threads.filter(t => t.id !== thread.id && (t.coach?.collisions ?? t.overlaps)?.some(k => keys.has(k))).slice(0, 3).map(t => t.title);
  }
  globalThis.WaitdeckCoach = { assess, draft, sources, plan, checked, peers };
})();
