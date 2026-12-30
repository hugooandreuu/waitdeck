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
  // Match a recorded, versioned ID, not an app, account name or display alias.
  function family(id) {
    if (typeof id !== "string" || id.length > 80) return null;
    if (/^(?:(?:gpt-|codex-)\d+(?:\.\d+)?|gpt-4o|o\d+)(?:-(?:codex(?:-spark|-mini|-max)?|astra|sol|mini|nano|pro|preview))?(?:-\d{4}-\d\d-\d\d)?$/.test(id)) return "OpenAI";
    if (/^claude-(?:(?:haiku|sonnet|opus)-\d+(?:[.-]\d+)?|\d+(?:[.-]\d+)?-(?:haiku|sonnet|opus))(?:-\d{8})?$/.test(id)) return "Anthropic";
    return null;
  }
  // Explicit null means attribution failed. The next selection cannot repair it.
  // A provider can contradict a model identity, but cannot supply one.
  function reviewId(facts) {
    const id = Object.hasOwn(facts, "reviewModelId") ? facts.reviewModelId : facts.modelId;
    const author = family(id);
    const providers = author === "OpenAI" ? ["openai", "codex"] : ["anthropic", "claude", "claudeAgent"];
    return author && [facts.provider, facts.providerId].every(p => p == null || providers.includes(p)) ? id : null;
  }
  function plan(facts, mode) {
    if (facts.permission || facts.input || facts.blocked || facts.collisions?.length || !["solo", "isolate", "parallel", "review"].includes(mode)) return null;
    if (mode === "solo") return { effort: "low", examples: [] };
    const review = mode === "review";
    const gpt = review ? "gpt-6.3-astra" : "gpt-5.4-mini";
    const models = [{
      id: gpt, name: review ? "GPT-6.3 Astra" : "GPT-5.4 mini", input: review ? 8 : 0.75, output: review ? 40 : 4.5,
      url: "https://developers.openai.com/api/docs/models/" + gpt,
    }, {
      id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", input: 2, output: 10, url: "https://platform.claude.com/docs/en/about-claude/pricing",
      effortUrl: "https://platform.claude.com/docs/en/build-with-claude/effort",
    }];
    if (review) {
      const authorFamily = family(reviewId(facts));
      return { effort: "high", independence: "unverified", authorFamily,
        examples: authorFamily ? models.filter(m => family(m.id) && family(m.id) !== authorFamily) : [] };
    }
    const current = family(facts.modelId) || ({ claude: "Anthropic", codex: "OpenAI" })[facts.harness];
    return { effort: "medium", examples: models.filter(m => !current || family(m.id) === current) };
  }
  function peers(thread, threads) {
    const keys = new Set(thread.coach.collisions);
    if (!keys.size) return [];
    return threads.filter(t => t.id !== thread.id && (t.coach?.collisions ?? t.overlaps)?.some(k => keys.has(k))).slice(0, 3).map(t => t.title);
  }
  // Only an unambiguous reference on a line of its own can link a report.
  function reference(text) {
    if (typeof text !== "string" || text.length > 20000) return null;
    const refs = text.match(/WD1-[\w-]{20}\.[\w-]{20}/g);
    return refs?.length === 1 && /^WD1-[\w-]{20}\.[\w-]{20}$/m.test(text) ? refs[0] : null;
  }
  globalThis.WaitdeckCoach = { assess, draft, sources, plan, checked, peers, reviewId, reference };
})();
