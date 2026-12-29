import assert from "node:assert/strict";
import test from "node:test";
import adapters from "../src/adapters/index.js";
import { cut, jsonLines, modelName, requestText, run } from "../src/adapters/util.js";

test("adapters are exported in display order", () => {
  assert.deepEqual(adapters.map((adapter) => adapter.id), ["t3", "claude", "codex"]);
});

test("JSONL and text helpers keep valid records and useful input", () => {
  assert.deepEqual([...jsonLines('{"a":1}\n{bad}\n{"b":2}')], [{ a: 1 }, { b: 2 }]);
  assert.equal(requestText("<system-reminder>x</system-reminder>\n<environment_context>y</environment_context>\nAsk"),
    "Ask");
  assert.equal(modelName("claude-sonnet-4-5-20250929"), "Sonnet 4.5");
  assert.equal(modelName("gpt-6.2-sol"), "Sol 6.2");
  assert.equal(cut("abcdef", 5), "abcd…");
});

test("a failed stop of a live client keeps its timeout and child handle", async t => {
  let child, closed = false, tries = 0;
  t.after(() => { if (child?.exitCode === null && !closed) child.kill("SIGKILL"); });
  const result = await run(process.execPath, ["-e", "setTimeout(() => {}, 8000)"], {
    timeoutMs: 350,
    onClient(c) {
      child = c;
      const kill = c.kill.bind(c);
      c.kill = signal => {
        tries++;
        if (tries > 1) return kill(signal);
        c.emit("error", Object.assign(new Error("stop denied"), { code: "EPERM" }));
        return false;
      };
      c.once("spawn", () => c.kill());
      c.once("close", () => { closed = true; });
    },
  });
  assert.equal(tries, 2);
  assert.equal(closed, true);
  assert.equal(result.timedOut, true);
  await assert.rejects(run(process.execPath + ".missing", []), { code: "ENOENT" });
});

test("run sends stdin literally and reports a timeout", async () => {
  const input = "a & %PATH%\nsecond line " + "x".repeat(1024 * 1024);
  const result = await run(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], { input, timeoutMs: 3000 });
  assert.equal(result.code, 0);
  assert.equal(result.stdout, input);
  assert.equal((await run(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { timeoutMs: 50 })).timedOut, true);
});
