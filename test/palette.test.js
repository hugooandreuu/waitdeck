import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const tokens = (file) => Object.fromEntries([...read(file).matchAll(/--([\w-]+):\s*(#[\da-f]{6})\b/gi)].map(([, key, value]) => [key, value]));
const linear = (c) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
const rgb = (hex) => hex.slice(1).match(/../g).map((part) => parseInt(part, 16) / 255);
const luminance = (hex) => rgb(hex).map(linear).reduce((s, c, i) => s + c * [.2126, .7152, .0722][i], 0);
const ratio = (a, b) => {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + .05) / (values[1] + .05);
};
const legible = (palette, pairs) => {
  for (const [front, back] of pairs) assert.ok(ratio(palette[front], palette[back]) >= 4.5, front + " on " + back);
};

test("the inbox supports the same readable dark palette for labels, urgency and working states", () => {
  const css = read("ui/style.css"), colors = tokens("ui/style.css");
  assert.match(css, /color-scheme:\s*dark;/);
  legible(colors, [
    ["ink", "bay"], ["ink", "strip"], ["soft", "bay"], ["soft", "strip"],
    ["ink", "you-soft"], ["on-you", "you"], ["you", "strip"],
    ["work", "strip"], ["work", "bay"], ["on-work", "work"],
  ]);
  assert.notEqual(colors.you, colors.work);
});

test("the map shares the action and work colors and readable status labels", () => {
  const map = tokens("ui/map.html"), inbox = tokens("ui/style.css");
  assert.equal(map.orange, inbox.you);
  assert.equal(map.sky, inbox.work);
  assert.notEqual(map.orange, map.red);
  const colors = { ...map, black: "#000000" };
  legible(colors, [
    ["soft", "row"], ["soft", "raise"], ["text", "row"], ["text", "raise"],
    ...["orange", "peach", "sky", "emerald", "red"].flatMap((key) => [[key, "raise"], [key, "black"]]),
  ]);
});

test("guide text, controls and action meet 4.5:1 on both surfaces", () => {
  const css = read("ui/guide.css");
  assert.match(css, /min-height: 44px/);
  assert.match(css, /color: var\(--ink, var\(--text\)\)/);
  assert.match(css, /background: var\(--you, var\(--orange\)\)/);
  legible(tokens("ui/style.css"), [["soft", "bay"], ["soft", "strip"], ["ink", "bay"], ["ink", "strip"], ["on-you", "you"]]);
  legible({ ...tokens("ui/map.html"), dark: "#111111" }, [["soft", "row"], ["soft", "raise"], ["text", "raise"], ["dark", "orange"]]);
});
