import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openPage, writeMapPage } from "../src/map/open.js";
import { readConfig } from "../src/map/service.js";

function home(t) {
  const env = { home: mkdtempSync(join(tmpdir(), "waitdeck open ")), platform: process.platform };
  t.after(() => rmSync(env.home, { recursive: true, force: true }));
  return env;
}

test("the page is written whole into the private folder, again and again, and its address is a file", (t) => {
  const env = home(t), url = writeMapPage(env), { token, port } = readConfig(env);
  const file = join(env.home, ".waitdeck", "map.html");
  assert.ok(url.startsWith("file://") && !url.includes(token));
  assert.equal(fileURLToPath(url), file);
  assert.equal(writeMapPage(env), url);
  const page = readFileSync(file, "utf8");
  assert.ok(page.includes(token) && page.includes(`http://127.0.0.1:${port}/map/v1/state`) && !page.includes("__WAITDECK"));
  assert.deepEqual(readdirSync(join(env.home, ".waitdeck")).sort(), ["map.html", "map.json"]);
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("each system opens it with its own program and no shell, and the key is in no command line", async (t) => {
  const env = home(t), url = writeMapPage(env), { token } = readConfig(env);
  const calls = [];
  const start = (outcome) => (command, args, options) => {
    calls.push([command, args, options.shell]);
    const child = Object.assign(new EventEmitter(), { unref() {} });
    queueMicrotask(() => child.emit(outcome, new Error("none")));
    return child;
  };
  for (const platform of ["win32", "darwin", "linux"]) assert.equal(await openPage(url, { platform, start: start("spawn") }), true);
  assert.deepEqual(calls, [["rundll32.exe", ["url.dll,FileProtocolHandler", url], false], ["open", [url], false], ["xdg-open", [url], false]]);
  assert.ok(!JSON.stringify(calls).includes(token));
  assert.equal(await openPage(url, { platform: "linux", start: start("error") }), false);
  assert.equal(await openPage(url, { platform: "linux", start: () => { throw new Error("no"); } }), false);
  assert.throws(() => openPage("https://elsewhere.test", { start: start("spawn") }), /own file/);
});

test("a page that quotes the map's, or the map's changed by hand, is not taken for it", (t) => {
  const env = home(t), file = fileURLToPath(writeMapPage(env)), page = readFileSync(file, "utf8");
  const line = page.split("\n").find((l) => l.startsWith("const URL_"));
  for (const text of [`<pre>\n${line}\n</pre>\n`, `<p>mine</p>\n${page}`, `${page}<p>mine</p>\n`]) {
    writeFileSync(file, text);
    assert.throws(() => writeMapPage(env), /was not written by waitdeck-map/);
    assert.equal(readFileSync(file, "utf8"), text);
  }
});

test("a map.html that someone else wrote is left as it is", (t) => {
  const env = home(t), file = fileURLToPath(writeMapPage(env));
  writeFileSync(file, "<h1>mine</h1>");
  assert.throws(() => writeMapPage(env), /was not written by waitdeck-map/);
  assert.equal(readFileSync(file, "utf8"), "<h1>mine</h1>");
  assert.deepEqual(readdirSync(join(env.home, ".waitdeck")).sort(), ["map.html", "map.json"]);
});
