import test from "node:test";
import assert from "node:assert/strict";
import { readAdvice } from "../src/core/advice.js";

const now = Date.UTC(2026, 11, 27);
const pair = (path, state = "working", minutes = 1) => ["a", "b"].map((id, i) => ({
  id, state: i ? state : "working", edits: [{ path, at: new Date(now - minutes * 60000).toISOString() }],
}));
test("no collisions with inactive threads, generated code, lockfiles or future edits", () => {
  for (const state of ["waiting_permission", "waiting_input", "done", "unknown", "error"])
    assert.equal(readAdvice(pair("/src/app.js", state), now).some(a => a.code === "same_file"), false, state);
  for (const path of ["/dist/app.js", "/x/generated/api.ts", "/src/api.generated.ts", "/a/package-lock.json", "/src/Cargo.lock", "/src/app.min.js", "/src/logo.png", "/x/notes.md"])
    assert.deepEqual(readAdvice(pair(path), now), [], path);
  assert.deepEqual(readAdvice(pair("/src/app.js", "working", -1), now), []);
});

test("two active editors at 15 min, stable mute across participants, never a path", () => {
  const editors = pair("/src/app.js", "working", 15);
  const [hit] = readAdvice(editors, now);
  assert.equal(hit.code, "same_file");
  assert.doesNotMatch(hit.id, /src\//);
  assert.equal(readAdvice([...editors, { ...editors[0], id: "c" }], now)[0].id, hit.id);
  assert.deepEqual(readAdvice(editors, now + 1), []);
  assert.deepEqual(readAdvice(pair("src/app.js"), now), []);
  assert.deepEqual(readAdvice([{ id: "a", state: "done", edits: [{ path: "/dist/index.js", added: 100 }] }], now), []);
});
