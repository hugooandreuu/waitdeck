import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, settle } from "./helpers/page.js";
import { evaluate, pilot, template } from "../scripts/pilot-031.mjs";

test("five filtered rounds visit exactly twenty invented threads without any network request", async () => {
  const demo = pilot("0.3.1"), seen = new Set(), copies = [];
  assert.equal(demo.sessions.length, 20);
  assert.ok(demo.demo && !demo.repliesEnabled);
  const p = openPage({ demo, clipboard: async text => copies.push(text) });
  await settle();
  assert.ok(p.press("layout", "list"));
  for (let day = 1; day <= 5; day++) {
    p.type("[data-act=project]", "D" + day);
    assert.ok(p.press("round"));
    for (let i = 0; i < 4; i++) {
      const who = p.find(".who2").textContent;
      const title = who.match(/H\d\d/)[0];
      assert.equal(demo.sessions.find(s => s.title === title).project, "D" + day);
      assert.ok(!seen.has(title));
      seen.add(title);
      assert.ok(p.press("guide"));
      assert.ok(p.find(".guide textarea").value);
      p.press("guide");
      assert.ok(p.press("pick", "yes"));
      p.wait(1000);
      assert.ok(p.press("deliver"));
      await settle();
    }
    assert.ok(p.find(".over"));
    p.press("leave");
  }
  assert.equal(seen.size, 20);
  assert.equal(copies.length, 8);
  assert.deepEqual(p.calls, []);
});

test("incomplete or duplicated opinions cannot pass and seven adverse ratings stop the pilot", () => {
  const fill = n => template.replace(/(\d+),,$/gm, (_, id) => id + ",solo," + (id <= n ? ["inutil", "erroneo", "ignorado"][id % 3] : "util"));
  assert.equal(evaluate(template).status, "INCOMPLETO");
  assert.equal(evaluate(fill(0).split("\n").slice(0, -2).join("\n")).status, "INCOMPLETO");
  assert.throws(() => evaluate(fill(0).replace("1,2,", "1,1,")));
  assert.throws(() => evaluate(fill(0).replace("solo", "/private")));
  assert.deepEqual(evaluate(fill(6)), { count: 20, adverse: 6, status: "UMBRAL CUMPLIDO" });
  assert.deepEqual(evaluate(fill(7)), { count: 20, adverse: 7, status: "NO-GO" });
});
