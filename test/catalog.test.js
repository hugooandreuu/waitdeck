import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import "../src/core/catalog.js";

const { bundle, checkedCatalog, newest, evidence } = globalThis.WaitdeckCatalog;

// Invented models and figures.
const variant = (over) => ({ modelId: "model-a-1", effort: "medium", harness: "claude", sampleSize: 8, quotaImpact: 1.5, outputTokens: 1000, ...over });
const evaluation = (over) => ({ date: "2026-12-27", origin: "local", variants: [variant(), variant({ modelId: "model-b-2", quotaImpact: null, outputTokens: 2000 })], ...over });
const catalog = (over) => ({ schema: 2, version: "2026-12-28", evaluations: [evaluation()], ...over });
const query = { modelId: "model-a-1", effort: "medium", harness: "claude" };

// The catalog with one thing changed in its first evaluation or variant.
const changed = (change) => {
  const c = structuredClone(catalog());
  change(c.evaluations[0].variants[0], c.evaluations[0], c);
  return c;
};
const refused = (change, what) => assert.throws(() => checkedCatalog(changed(change)), { message: `catalog: ${what}` });
const accepted = (change) => checkedCatalog(changed(change));

test("the bundled catalog is empty, so nothing is known by default", () => {
  assert.deepEqual(bundle, { schema: 2, version: "2026-12-27", evaluations: [] });
  assert.equal(evidence(bundle, query), null);
});

test("the same file loads as a classic script in a page", () => {
  const page = {};
  runInNewContext(readFileSync(new URL("../src/core/catalog.js", import.meta.url), "utf8"), page);
  assert.equal(JSON.stringify(page.WaitdeckCatalog.bundle), JSON.stringify(bundle));
  assert.equal(page.WaitdeckCatalog.newest(catalog()).version, "2026-12-28");
});

test("a valid catalog is rebuilt: same data, another object, nothing to change afterwards", () => {
  const raw = catalog();
  const checked = checkedCatalog(raw);
  assert.deepEqual(checked, raw);
  assert.notEqual(checked.evaluations[0].variants[0], raw.evaluations[0].variants[0]);
  raw.evaluations[0].variants[0].outputTokens = 5;
  assert.equal(checked.evaluations[0].variants[0].outputTokens, 1000);
  for (const part of [checked, checked.evaluations, checked.evaluations[0], checked.evaluations[0].variants, checked.evaluations[0].variants[0], bundle, bundle.evaluations]) {
    assert.ok(Object.isFrozen(part));
  }
});

test("only the closed fields: nothing extra, nothing missing, nothing of another shape", () => {
  for (const raw of [null, undefined, "{}", [], 2]) assert.throws(() => checkedCatalog(raw), { message: "catalog: shape" });
  refused((v, e, c) => { c.note = "x"; }, "shape");
  refused((v, e, c) => { delete c.version; }, "shape");
  refused((v, e) => { e.task = "rewrite the invoice of a client"; }, "evaluation");
  refused((v, e) => { e.source = "C:\\Users\\someone\\notes.md"; }, "evaluation");
  refused((v) => { v.prompt = "private"; }, "variant");
  refused((v) => { v.rank = 1; }, "variant");
  refused((v) => { delete v.quotaImpact; }, "variant");
  refused((v) => { delete v.outputTokens; v.tokens = 1; }, "variant");
  assert.throws(() => checkedCatalog(JSON.parse('{"schema":2,"version":"2026-12-28","evaluations":[],"__proto__":{}}')), { message: "catalog: shape" });
  refused((v, e) => { e.variants = { 0: variant(), 1: variant(), length: 2 }; }, "variants");
  refused((v, e, c) => { c.evaluations = {}; }, "evaluations");
  assert.throws(() => checkedCatalog(catalog({ evaluations: new Array(1) })), { message: "catalog: evaluation" });
});

test("schema, dates and local origin", () => {
  for (const schema of [1, "2"]) refused((v, e, c) => { c.schema = schema; }, "schema");
  for (const version of ["2026-02-31", "2026-13-01", "2026-12-28T00:00:00Z", 20261228]) refused((v, e, c) => { c.version = version; }, "version");
  accepted((v, e) => { e.date = "2026-12-28"; });
  refused((v, e) => { e.date = "2026-12-29"; }, "date");
  refused((v, e) => { e.date = "2026-11-31"; }, "date");
  refused((v, e) => { e.origin = "https://example.com/leaderboard"; }, "origin");
});

test("a model id is exact and versioned: no display name, alias or path", () => {
  for (const modelId of ["model-a-1", "gpt-9.1-codex", "gpt-6.2-sol", "codex-1", "o4-mini", `m-1${"0".repeat(77)}`])
    accepted((v) => { v.modelId = modelId; });
  for (const modelId of ["sonnet", "model-1-private.txt", "claude-5-customer-name", "gpt-5-notes", "invoice-32.pdf", "private-123", "Sonnet 5.6", "model-1-latest", "latest-model-1", "vendor/model-1", "C:\\model-1", "model-1[1m]", "model--1", "model-1-", "../model-1", "", ["model-a-1"], `m-1${"0".repeat(78)}`]) {
    refused((v) => { v.modelId = modelId; }, "modelId");
  }
});

test("effort and harness come from closed lists", () => {
  for (const effort of ["none", "minimal", "low", "high", "xhigh", "max", "ultra"]) accepted((v) => { v.effort = effort; });
  for (const harness of ["t3", "codex"]) accepted((v) => { v.harness = harness; });
  for (const effort of ["Medium", "auto", null]) refused((v) => { v.effort = effort; }, "effort");
  for (const harness of ["gemini", "T3", null]) refused((v) => { v.harness = harness; }, "harness");
});

test("numbers have limits, and quota is apart from tokens", () => {
  for (const n of [1, 1e6]) accepted((v, e) => { for (const x of e.variants) x.sampleSize = n; });
  for (const n of [0, 1e6 + 1, 1.5, "8"]) refused((v) => { v.sampleSize = n; }, "sampleSize");
  for (const n of [0, 100, null]) accepted((v) => { v.quotaImpact = n; });
  for (const n of [-0.1, 100.1, NaN, Infinity, "1", undefined]) refused((v) => { v.quotaImpact = n; }, "quotaImpact");
  for (const n of [0, 1e9]) accepted((v) => { v.outputTokens = n; });
  for (const n of [-1, 1e9 + 1, 1.5, null]) refused((v) => { v.outputTokens = n; }, "outputTokens");
});

test("variants are paired: two to twelve different ones over the same sample", () => {
  const many = (n) => Array.from({ length: n }, (_, i) => variant({ modelId: `model-${i}` }));
  for (const n of [2, 12]) accepted((v, e) => { e.variants = many(n); });
  for (const n of [1, 13]) refused((v, e) => { e.variants = many(n); }, "variants");
  refused((v) => { v.sampleSize = 9; }, "unpaired");
  refused((v, e) => { e.variants[1] = variant({ outputTokens: 2 }); }, "repeated variant");
  accepted((v, e) => { e.variants[1] = variant({ effort: "high" }); });
  accepted((v, e) => { e.variants[1] = variant({ harness: "codex" }); });
});

test("at most 100 evaluations", () => {
  const many = (n) => catalog({ evaluations: Array.from({ length: n }, () => evaluation()) });
  assert.equal(checkedCatalog(many(100)).evaluations.length, 100);
  assert.throws(() => checkedCatalog(many(101)), { message: "catalog: evaluations" });
});

test("newest takes another catalog only when it is valid and of a later day", () => {
  assert.equal(newest(catalog()).version, "2026-12-28");
  assert.equal(newest(catalog({ version: "2026-12-27" })), bundle);
  assert.equal(newest(catalog({ version: "2026-12-26", evaluations: [] })), bundle);
  assert.equal(newest(catalog({ schema: 1 })), bundle);
  assert.equal(newest(undefined), bundle);
});

test("evidence needs model, effort and harness to match", () => {
  const c = checkedCatalog(catalog());
  assert.deepEqual(evidence(c, query), { sampleSize: 8, date: "2026-12-27", quotaImpact: 1.5, outputTokens: 1000 });
  assert.deepEqual(evidence(c, { ...query, modelId: "model-b-2" }), { sampleSize: 8, date: "2026-12-27", quotaImpact: null, outputTokens: 2000 });
  for (const over of [{ modelId: "model-a-2" }, { modelId: "model-a" }, { effort: "high" }, { harness: "codex" }, { effort: undefined }]) {
    assert.equal(evidence(c, { ...query, ...over }), null);
  }
  for (const nothing of [undefined, null, {}]) assert.equal(evidence(c, nothing), null);
});

test("with several measurements, evidence gives the latest one, not the cheapest", () => {
  const at = (date, outputTokens) => evaluation({ date, variants: [variant({ outputTokens }), variant({ modelId: "model-b-2" })] });
  const pick = (...evaluations) => evidence(checkedCatalog(catalog({ evaluations })), query).outputTokens;
  const older = at("2026-12-20", 1), newer = at("2026-12-28", 900);
  assert.equal(pick(older, newer), 900);
  assert.equal(pick(newer, older), 900);
  assert.equal(pick(at("2026-12-28", 900), at("2026-12-28", 1)), 900);
});
