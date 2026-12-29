import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isolated } from "./helpers/entry.js";
import { openPage, settle, storage } from "./helpers/page.js";

const message = "I have prepared the draft.\n\nShould I include the comparison?";
const example = { harness: "claude", message, authorized: true };

test("snapshot CLI never discovers a second thread, loads settings or offers external actions", async t => {
  const f = isolated(t), dir = f.mkdir(".claude", "projects", "decoy"), other = "12345678-2222-4333-8444-555555555555";
  const decoy = { timestamp: new Date().toISOString(), entrypoint: "cli", sessionId: other, cwd: f.home };
  writeFileSync(join(dir, other + ".jsonl"), JSON.stringify({ ...decoy, type: "user", message: { content: "DECOY" } }) + "\n");
  writeFileSync(join(f.env.CLAUDE_CONFIG_DIR, "settings.json"), '{"language":"fr"}');
  const files = () => readdirSync(f.home, { recursive: true }).sort(), before = files();
  const tab = await f.open(["--snapshot"]);
  const html = await (await tab.get("/")).text();
  assert.match(html, /data-snapshot/);
  assert.match(html, /<html [^>]*translate="no"/);
  assert.match(html, /<html [^>]*spellcheck="false"/);
  assert.doesNotMatch(html, /data-lang=|DECOY/);
  const state = await tab.state();
  assert.deepEqual(state.sessions, []);
  assert.deepEqual(state.adapters, []);
  assert.equal(state.demo, false);
  assert.equal(state.repliesEnabled, false);
  const r = await tab.post("snapshot", example);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const page = await r.json();
  assert.equal(page.sessions.length, 1);
  const [s] = page.sessions;
  assert.equal(s.lastText, message);
  assert.equal(s.asks[0].kind, "yesno");
  assert.equal(s.reply, "none");
  assert.equal(s.openUrl, null);
  assert.equal(s.coach.modelId, null);
  assert.equal(page.repliesEnabled, false);
  assert.ok(!JSON.stringify(page).includes(other));
  assert.deepEqual((await tab.state()).sessions, []);
  for (const route of ["terminal", "send", "receipt", "cancel"])
    assert.equal((await tab.post(route, { id: s.id, rev: s.rev, run: page.run, startYes: true, text: "yes" })).status, 403);
  assert.equal((await tab.get("/map.html")).status, 404);
  assert.equal((await fetch(tab.origin + "/api/snapshot", { method: "POST" })).status, 401);
  assert.deepEqual(files(), before);
  assert.ok(!existsSync(join(f.home, ".waitdeck")));
});

test("snapshot endpoint only accepts one authorized, limited, plain excerpt", async t => {
  const f = isolated(t), tab = await f.open(["--snapshot"]);
  for (const change of [{ message: "" }, { authorized: 1 }, { authorized: false }, { harness: "shell" },
    { message: ["one", "two"] }, { message: "x".repeat(20001) }, { title: "more metadata" }, { cwd: "C:\\other" },
    { message: '{"type":"assistant","message":"some log"}' }, { message: "Bearer secret-test-value" },
    { message: "Contact alex@example.invalid" }, { message: "api_key = fixture" }, { message: "C:\\Users\\Someone\\path" }]) {
    const bad = await tab.post("snapshot", { ...example, ...change });
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { error: "bad_snapshot" });
  }
  assert.equal((await tab.post("snapshot", { ...example, message: "q".repeat(100001) })).status, 413);
  for (const harness of ["claude", "codex", "t3"]) {
    const page = await (await tab.post("snapshot", { ...example, harness, message: "¿Lo reviso?" })).json();
    assert.equal(page.sessions[0].harness, harness);
    assert.equal(page.sessions[0].asks.length, 1);
  }
  const demo = await f.open(["--demo"]);
  assert.equal((await demo.post("snapshot", example)).status, 404);
});

test("a private copy rejects common credentials and direct personal identifiers before projection", async t => {
  const f = isolated(t), tab = await f.open(["--snapshot"]);
  const examples = [
    "AKIA" + "X".repeat(16), "AIza" + "0".repeat(35), "xoxb-" + "0".repeat(12) + "-demo",
    "eyJ" + "A".repeat(12) + ".eyJ" + "B".repeat(11) + "." + "C".repeat(25),
    "contraseña: inventada", "postgresql://demo:inventada@example.invalid", "00000000T", "+34 600 000 000",
    "Documento X0000000T", "Teléfono 600-00-00-00",
  ];
  for (const message of examples) {
    const bad = await tab.post("snapshot", { ...example, message });
    assert.equal(bad.status, 400, message.slice(0, 3));
    assert.deepEqual(await bad.json(), { error: "bad_snapshot" });
  }
  for (const message of ["¿Preparo dos opciones para mañana?", "Can I use a 24-hour window for the rate limit?", "版本 2026-12-29"]) {
    assert.equal((await tab.post("snapshot", { ...example, message })).status, 200);
  }
});

test("snapshot mode refuses mixed sources and every reply permission before starting", async t => {
  const f = isolated(t);
  for (const args of [["--demo"], ["--t3-only"], ["--allow-replies"], ["--resume-tree", f.home],
    ["--resume-here"], ["--start-on-yes"], ["--interactive"]]) {
    const child = f.launch(["--snapshot", "--no-open", ...args]);
    let message = "";
    child.stderr.on("data", data => { message += data; });
    const timer = setTimeout(() => child.kill(), 5000);
    const [code] = await once(child, "close");
    clearTimeout(timer);
    assert.equal(code, 1);
    assert.match(message, /--snapshot cannot/);
  }
});

test("a private page reads one consented snapshot, drafts in memory and never polls, follows links or sends", async t => {
  const f = isolated(t), tab = await f.open(["--snapshot"]), session = storage(), local = storage();
  const body = message + "\n\n[notes](https://example.invalid)";
  const projected = await (await tab.post("snapshot", { ...example, harness: "codex", message: body })).json();
  const copied = [];
  const page = openPage({ snapshot: true, session, local, clipboard: async text => copied.push(text), server: async route => {
    assert.equal(route, "api/snapshot");
    return { json: projected };
  } });
  assert.ok(page.find("#excerpt"));
  page.type("#excerpt", "Contact test@example.invalid");
  page.submit(".snapshot-form");
  assert.equal(page.calls.length, 0);
  page.find("#consent").checked = true;
  page.submit(".snapshot-form");
  assert.equal(page.calls.length, 0);
  page.type("#excerpt", body);
  page.find("#source").value = "codex";
  page.submit(".snapshot-form");
  for (const id of ["#excerpt", "#source", "#consent"]) assert.ok(page.find(id).hasAttribute("disabled"), id);
  page.submit(".snapshot-form");
  await settle();
  assert.deepEqual(page.calls, [["api/snapshot", { ...example, harness: "codex", message: body }]]);
  assert.ok(page.find("#ra"), page.text());
  assert.equal(page.find("#ra").getAttribute("autocomplete"), "off");
  assert.ok(page.find(".whole"));
  assert.ok(!page.find(".whole a"));
  page.type("#ra", "MY DRAFT");
  assert.equal(page.calls.length, 1);
  assert.equal(local.map.size, 0);
  assert.deepEqual([...session.map.keys()], ["waitdeck.token"]);
  assert.ok(!page.act("startYes"));
  assert.ok(!page.act("terminal"));
  assert.ok(!page.act("deliver"));
  assert.ok(page.act("forgetSnapshot"));
  page.wait(400); // the round ignores a second click from the previous screen
  assert.ok(page.press("copy"));
  await settle();
  assert.deepEqual(copied, ["MY DRAFT"]);
  assert.equal(page.calls.length, 1);
  assert.deepEqual([...session.map.keys()], ["waitdeck.token"]);
});

test("a snapshot without a question keeps the original text and a copy-only guide", async t => {
  const f = isolated(t), tab = await f.open(["--snapshot"]);
  const message = "All tests passed. [Report](https://example.invalid)";
  const json = await (await tab.post("snapshot", { ...example, message })).json();
  const page = openPage({ snapshot: true, server: async () => ({ json }) });
  page.find("#consent").checked = true;
  page.find("#source").value = "claude";
  page.type("#excerpt", message);
  page.submit(".snapshot-form");
  await settle();
  assert.match(page.text(), /All tests passed/);
  assert.ok(!page.find("a"));
  assert.ok(page.press("guide"));
  assert.ok(page.find(".guide textarea"));
  assert.equal(page.find(".guide textarea").getAttribute("autocomplete"), "off");
  assert.ok(!page.find(".guide a"));
  assert.ok(!page.find(".guide input"));
  assert.ok(!page.find(".reply"));
  assert.equal(page.calls.length, 1);
});
