// A suggestion is computed from closed choices and observed signals only.
// Neither the agent's question nor its title is an instruction.
(() => {
  "use strict";
  function assess(facts, { size, split, risk }) {
    if (facts.permission) return "clarify";
    if (facts.blocked) return "pause";
    if (facts.collisions?.length || split === "shared") return "contract";
    if (!["separate", "explore"].includes(split) || !["routine", "critical"].includes(risk)
      || (!["small", "large"].includes(size) && split !== "explore")) return "clarify";
    if (risk === "critical" || facts.review) return "review";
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
  globalThis.WaitdeckCoach = { assess, draft, sources };
})();
