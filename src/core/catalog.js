// Model measurements taken on this computer: closed fields, no free text, no ranking.
// A classic script, so that the page and Node load the same file.
(() => {
  "use strict";
  const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
  const HARNESSES = ["t3", "claude", "codex"];
  // Recognized families and version/edition components only, never arbitrary file names or prose.
  const MODEL = /^(?=.*\d)(?:(?:gpt|claude|gemini|model|llama|mistral|qwen|deepseek|grok|m)-[a-z0-9]+|codex-\d+|o\d+)(?:[.-][a-z0-9]+)*$/;

  const edition = /^(?:v?\d+[a-z]?|[a-z]|opus|sonnet|haiku|codex|astra|sol|spark|pro|plus|flash|lite|mini|nano|preview|instruct|chat|thinking|reasoner|large|small|max|fast|turbo)$/;
  const validModel = (id) => typeof id === "string" && id.length <= 80 && MODEL.test(id)
    && id.split(/[.-]/).slice(1).every(part => edition.test(part));
  const validEffort = (value) => EFFORTS.includes(value);
  const need = (ok, what) => { if (!ok) throw new Error(`catalog: ${what}`); };
  // A copy of exactly these fields, each read once.
  const fields = (raw, names, what) => {
    need(raw !== null && typeof raw === "object" && !Array.isArray(raw)
      && Object.keys(raw).length === names.length && names.every((n) => Object.hasOwn(raw, n)), what);
    return Object.fromEntries(names.map((n) => [n, raw[n]]));
  };
  // Array.from also visits the holes of a sparse array, so they are refused like any other bad item.
  const list = (raw, min, max, read, what) => {
    need(Array.isArray(raw) && raw.length >= min && raw.length <= max, what);
    return Object.freeze(Array.from(raw, read));
  };
  const day = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
  const whole = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

  function variant(raw) {
    const v = fields(raw, ["modelId", "effort", "harness", "sampleSize", "quotaImpact", "outputTokens"], "variant");
    need(validModel(v.modelId), "modelId");
    need(validEffort(v.effort), "effort");
    need(HARNESSES.includes(v.harness), "harness");
    need(whole(v.sampleSize, 1, 1e6), "sampleSize");
    // Percentage points of the weekly quota that the whole sample used; null = not measured.
    need(v.quotaImpact === null || (Number.isFinite(v.quotaImpact) && v.quotaImpact >= 0 && v.quotaImpact <= 100), "quotaImpact");
    need(whole(v.outputTokens, 0, 1e9), "outputTokens");
    return Object.freeze(v);
  }

  function evaluation(raw, version) {
    const e = fields(raw, ["date", "origin", "variants"], "evaluation");
    need(day(e.date) && e.date <= version, "date");
    need(e.origin === "local", "origin"); // measured here, never copied from a ranking table
    e.variants = list(e.variants, 2, 12, variant, "variants");
    need(e.variants.every((v) => v.sampleSize === e.variants[0].sampleSize), "unpaired");
    need(new Set(e.variants.map((v) => `${v.modelId} ${v.effort} ${v.harness}`)).size === e.variants.length, "repeated variant");
    return Object.freeze(e);
  }

  function checkedCatalog(raw) {
    const c = fields(raw, ["schema", "version", "evaluations"], "shape");
    need(c.schema === 2, "schema");
    need(day(c.version), "version");
    c.evaluations = list(c.evaluations, 0, 100, (e) => evaluation(e, c.version), "evaluations");
    return Object.freeze(c);
  }

  const bundle = checkedCatalog({ schema: 2, version: "2026-12-27", evaluations: [] });

  function newest(raw) {
    try {
      const c = checkedCatalog(raw);
      return c.version > bundle.version ? c : bundle;
    } catch {
      return bundle;
    }
  }

  // The latest paired measurement of exactly this model, effort and harness; on the same day, the first one listed.
  function evidence(catalog, query) {
    const { modelId, effort, harness } = query ?? {};
    let found = null;
    for (const { date, variants } of catalog.evaluations) {
      for (const v of variants) {
        if (v.modelId !== modelId || v.effort !== effort || v.harness !== harness || (found && date <= found.date)) continue;
        found = { sampleSize: v.sampleSize, date, quotaImpact: v.quotaImpact, outputTokens: v.outputTokens };
      }
    }
    return found;
  }

  globalThis.WaitdeckCatalog = Object.freeze({ bundle, checkedCatalog, newest, evidence, validModel, validEffort });
})();
