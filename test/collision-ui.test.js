// Collision UI (same_file): useful actionable notice in tray and card detail,
// scope-filter protection without leaking other titles, child-to-parent mapping, and silence.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { openPage, settle, storage } from "./helpers/page.js";
import { buildState } from "../src/state.js";
import { demoSessions } from "../src/demo.js";
import "../ui/i18n.js";

const { en, es } = globalThis.WAITDECK_I18N;

const now = Date.now();
const iso = (min) => new Date(now - min * 60_000).toISOString();
const base = demoSessions(now).find((s) => s.harness === "t3");

const make = (id, { harness = "t3", project = "alpha", title = id, state = "working", lastText = "", since = iso(10), ...more } = {}) => ({
  ...base,
  id: `${harness}:${id}`,
  nativeId: id,
  harness,
  project,
  title,
  state,
  stateReason: null,
  closed: false,
  queued: false,
  queueHeld: false,
  pendingSteer: false,
  stopped: false,
  parentId: null,
  reply: "now",
  since,
  createdAt: iso(30),
  lastActivityAt: since,
  compactions: 0,
  turns: [{ asked: `work on ${title}`, startedAt: iso(15), endedAt: state === "working" ? null : since, state: state === "working" ? "open" : "done", answer: state === "working" ? "" : lastText }],
  tasks: [],
  edits: [],
  children: [],
  lastText,
  ...more,
});

const adapters = [
  { id: "t3", name: "T3 Code", found: true, detail: null, error: null },
  { id: "claude", name: "Claude Code", found: true, detail: null, error: null },
  { id: "codex", name: "Codex", found: true, detail: null, error: null },
];

async function openWith(sessions, opts = {}) {
  const state = buildState({ sessions, adapters, version: "0", demo: false, repliesEnabled: false, now });
  const local = opts.local ?? storage();
  if (opts.lang) local.setItem("waitdeck.lang", JSON.stringify(opts.lang));
  const p = openPage({
    server: () => ({ json: state }),
    local,
  });
  await settle();
  return p;
}

test("same_file shows basename only, all editors (3+) with tool and mapped age, oneWriter tip, and reveal in tray and detail", async () => {
  const path = "/private/workspace/src/billing.js";
  const sessions = [
    make("one", { harness: "t3", title: "Billing API", edits: [{ path, at: iso(2), added: 10, removed: 1 }] }),
    make("two", { harness: "claude", title: "Invoice fix", edits: [{ path, at: iso(6), added: 4, removed: 2 }] }),
    make("three", { harness: "codex", title: "Tax rules", edits: [{ path, at: iso(11), added: 8, removed: 0 }] }),
  ];
  const p = await openWith(sessions);

  const tray = p.find(".advice li.collision");
  assert.ok(tray, "collision item rendered in tray");
  assert.ok(p.press("showAdvice"));
  assert.ok(p.doc.activeElement === p.find("#adv"));
  assert.equal(p.act("showAdvice").getAttribute("aria-controls"), "adv");
  assert.equal(tray.querySelector(".col-file")?.textContent, "billing.js");
  assert.doesNotMatch(tray.textContent, /private\/workspace/);
  assert.ok(tray.textContent.includes(en.oneWriter));

  const btns = tray.querySelectorAll(".editors button[data-act=reveal]");
  assert.equal(btns.length, 3);
  const byId = Object.fromEntries(btns.map((b) => [b.dataset.id, b.textContent]));
  assert.match(byId["t3:one"], /Billing API/);
  assert.match(byId["t3:one"], /T3 Code/);
  assert.match(byId["t3:one"], /2 min ago/);
  assert.match(byId["claude:two"], /Invoice fix/);
  assert.match(byId["claude:two"], /Claude Code/);
  assert.match(byId["claude:two"], /6 min ago/);
  assert.match(byId["codex:three"], /Tax rules/);
  assert.match(byId["codex:three"], /Codex/);
  assert.match(byId["codex:three"], /11 min ago/);

  // Reveal opens first editor's card, and its detail shows the same actionable collision info.
  assert.ok(p.press("reveal", "t3:one"));
  const card = p.find(".card.open");
  assert.equal(card?.dataset.id, "t3:one");
  const detailCol = card.querySelector(".advice.in li.collision");
  assert.ok(detailCol, "collision item rendered inside open card detail");
  assert.equal(detailCol.querySelector(".col-file")?.textContent, "billing.js");
  assert.doesNotMatch(detailCol.textContent, /private\/workspace/);
  assert.ok(detailCol.textContent.includes(en.oneWriter));
  assert.equal(detailCol.querySelectorAll(".editors button[data-act=reveal]").length, 3);

  // Clicking another editor from inside the detail opens that editor's card.
  const jump = detailCol.querySelector('.editors button[data-id="claude:two"]');
  assert.ok(jump);
  jump.focus();
  p.key("Enter");
  assert.ok(p.doc.body.querySelectorAll(".card.open").some((c) => c.dataset.id === "claude:two"));
});

test("same_file maps child editors with their parent name and reveals the parent card", async () => {
  const sessions = [
    make("main", { harness: "t3", title: "Checkout flow", edits: [] }),
    make("kid", {
      harness: "t3",
      parentId: "t3:main",
      title: "Patch totals",
      edits: [{ path: "C:\\Secret\\Repo\\src\\cart.ts", at: iso(1), added: 5, removed: 1 }],
    }),
    make("peer", {
      harness: "claude",
      title: "Refactor cart",
      edits: [{ path: "c:/secret/repo/src/Cart.ts", at: iso(7), added: 3, removed: 0 }],
    }),
  ];
  const p = await openWith(sessions);

  const tray = p.find(".advice li.collision");
  assert.ok(tray);
  assert.match(tray.querySelector(".col-file")?.textContent ?? "", /^cart\.ts$/i);
  assert.doesNotMatch(tray.textContent, /Secret|Repo|src/i);

  const btns = tray.querySelectorAll(".editors button[data-act=reveal]");
  assert.equal(btns.length, 2);
  const childBtn = btns.find((b) => b.dataset.id === "t3:main");
  assert.ok(childBtn, "child reveal targets parent card id");
  assert.match(childBtn.textContent, /Patch totals/);
  assert.match(childBtn.textContent, /Checkout flow/);
  assert.match(childBtn.textContent, /T3 Code/);
  assert.match(childBtn.textContent, /1 min ago/);

  const peerBtn = btns.find((b) => b.dataset.id === "claude:peer");
  assert.ok(peerBtn);
  assert.match(peerBtn.textContent, /Refactor cart/);
  assert.match(peerBtn.textContent, /Claude Code/);
  assert.match(peerBtn.textContent, /7 min ago/);

  // Clicking the child editor reveals and opens its parent card.
  assert.ok(p.press("reveal", "t3:main"));
  assert.equal(p.find(".card.open")?.dataset.id, "t3:main");

  const parentAlert = p.find(".card.open .advice.in .collision");
  assert.ok(parentAlert);
  assert.match(parentAlert.textContent, /Patch totals/);
  assert.match(parentAlert.textContent, /Refactor cart/);

  // Opening the peer card also shows the child editor with its parent and parent reveal target.
  assert.ok(p.press("reveal", "claude:peer"));
  const peerCard = p.doc.body.querySelectorAll(".card.open").find((c) => c.dataset.id === "claude:peer");
  const detailChildBtn = peerCard?.querySelector('.advice.in .editors button[data-id="t3:main"]');
  assert.ok(detailChildBtn);
  assert.match(detailChildBtn.textContent, /Patch totals/);
  assert.match(detailChildBtn.textContent, /Checkout flow/);
});

test("filtering hides titles from other scopes behind otherEditors(n) in tray and detail, and reveal preserves filters", async () => {
  const path = "/repo/core.js";
  const sessions = [
    make("a1", { harness: "t3", project: "alpha", title: "Alpha Main", edits: [{ path, at: iso(1), added: 2, removed: 0 }] }),
    make("a-done", { harness: "t3", project: "alpha", title: "Alpha Done", state: "done", lastText: "Finished cleanly." }),
    make("b1", { harness: "claude", project: "beta", title: "Beta Secret", edits: [{ path, at: iso(3), added: 2, removed: 0 }] }),
    make("b2", { harness: "codex", project: "beta", title: "Beta Hidden", edits: [{ path, at: iso(8), added: 2, removed: 0 }] }),
  ];
  const p = await openWith(sessions);

  // Filter by project=alpha and switch tab to done.
  p.type("[data-act=project]", "alpha");
  p.press("filter", "done");

  const tray = p.find(".advice li.collision");
  assert.ok(tray);
  assert.match(tray.textContent, /core\.js/);
  assert.match(tray.textContent, /Alpha Main/);
  assert.ok(tray.textContent.includes(en.otherEditors(2)));
  assert.doesNotMatch(tray.textContent, /Beta Secret/);
  assert.doesNotMatch(tray.textContent, /Beta Hidden/);
  const trayBtns = tray.querySelectorAll(".editors button[data-act=reveal]");
  assert.deepEqual(trayBtns.map((b) => b.dataset.id), ["t3:a1"]);

  // Revealing Alpha Main switches status tab so it opens, but keeps project=alpha intact.
  assert.ok(p.press("reveal", "t3:a1"));
  assert.equal(p.find("[data-act=project]").value, "alpha");
  assert.ok(!p.doc.body.querySelectorAll(".card").some((c) => c.dataset.id.startsWith("claude:") || c.dataset.id.startsWith("codex:")));

  // Inside Alpha Main's detail, out-of-scope titles remain hidden behind otherEditors(2).
  const detailCol = p.find(".card.open .advice.in li.collision");
  assert.ok(detailCol);
  assert.match(detailCol.textContent, /Alpha Main/);
  assert.ok(detailCol.textContent.includes(en.otherEditors(2)));
  assert.doesNotMatch(detailCol.textContent, /Beta Secret/);
  assert.doesNotMatch(detailCol.textContent, /Beta Hidden/);
  assert.deepEqual(detailCol.querySelectorAll(".editors button[data-act=reveal]").map((b) => b.dataset.id), ["t3:a1"]);

  // Agent filter and search filter also protect out-of-scope titles and stay intact on reveal.
  p.type("[data-act=project]", "");
  p.type("[data-act=agent]", "claude");
  assert.match(p.find(".advice li.collision").textContent, /Beta Secret/);
  assert.ok(p.find(".advice li.collision").textContent.includes(en.otherEditors(2)));
  assert.doesNotMatch(p.find(".advice li.collision").textContent, /Alpha Main|Beta Hidden/);
  assert.ok(p.press("reveal", "claude:b1"));
  assert.equal(p.find("[data-act=agent]").value, "claude");

  p.type("[data-act=agent]", "");
  p.type("#q", "Hidden");
  assert.match(p.find(".advice li.collision").textContent, /Beta Hidden/);
  assert.ok(p.find(".advice li.collision").textContent.includes(en.otherEditors(2)));
  assert.doesNotMatch(p.find(".advice li.collision").textContent, /Alpha Main|Beta Secret/);
  assert.ok(p.press("reveal", "codex:b2"));
  assert.equal(p.find("#q").value, "Hidden");
});

test("Spanish labels render oneWriter and otherEditors(n) when filtered", async () => {
  const path = "/repo/auth.js";
  const sessions = [
    make("a", { harness: "t3", project: "alpha", title: "Auth T3", edits: [{ path, at: iso(4), added: 1, removed: 0 }] }),
    make("b", { harness: "claude", project: "beta", title: "Auth Secreto", edits: [{ path, at: iso(2), added: 1, removed: 0 }] }),
    make("c", { harness: "codex", project: "beta", title: "Auth Oculto", edits: [{ path, at: iso(5), added: 1, removed: 0 }] }),
  ];
  const p = await openWith(sessions, { lang: "es" });
  p.type("[data-act=project]", "alpha");

  const tray = p.find(".advice li.collision");
  assert.ok(tray);
  assert.ok(tray.textContent.includes(es.oneWriter));
  assert.ok(tray.textContent.includes(es.otherEditors(2)));
  assert.match(tray.textContent, /hace 4 min/);
  assert.doesNotMatch(tray.textContent, /Auth Secreto|Auth Oculto/);
});

test("silence is preserved: no collision UI when there is no advice, and mute stores no file path", async () => {
  const quiet = await openWith([
    make("w", { title: "Worker", state: "working", edits: [{ path: "/dist/app.js", at: iso(1), added: 5, removed: 0 }] }),
    make("d", { title: "Done", state: "done", lastText: "Done.", edits: [{ path: "/repo/app.js", at: iso(1), added: 5, removed: 0 }] }),
  ]);
  assert.equal(quiet.find(".advice"), null);
  assert.equal(quiet.find(".collision"), null);

  const local = storage();
  const path = "/secret/folder/shared.js";
  const p = await openWith([
    make("a", { title: "Editor A", edits: [{ path, at: iso(1), added: 2, removed: 0 }] }),
    make("b", { harness: "claude", title: "Editor B", edits: [{ path, at: iso(3), added: 2, removed: 0 }] }),
  ], { local });

  assert.ok(p.press("reveal", "t3:a"));
  assert.ok(p.find(".advice li.collision"));
  assert.ok(p.find(".card.open .advice.in li.collision"));

  assert.ok(p.press("mute"));
  assert.equal(p.find(".advice li.collision"), null);
  assert.equal(p.find(".card.open .advice.in"), null);
  assert.doesNotMatch(local.getItem("waitdeck.muted") ?? "", /secret|shared\.js/);

  assert.ok(p.press("unmute"));
  assert.ok(p.find(".advice li.collision"));
  assert.ok(p.find(".card.open .advice.in li.collision"));
});

test("collision CSS uses black/orange tokens, 44px touch targets and responsive mobile layout", () => {
  const css = readFileSync(new URL("../ui/style.css", import.meta.url), "utf8");
  const adviceBlock = css.slice(css.indexOf("/* Advice:"), css.indexOf("/* The board */"));
  assert.match(adviceBlock, /\.advice li\.collision[\s\S]*var\(--you\)/);
  assert.match(adviceBlock, /\.advice li\.collision[\s\S]*var\(--strip\)/);
  assert.match(adviceBlock, /\.editors button\.ed[\s\S]*min-height:\s*44px/);
  assert.match(adviceBlock, /\.advice li\.collision > button[\s\S]*min-height:\s*44px/);
  assert.match(adviceBlock, /@media \(max-width: 800px\)[\s\S]*\.advice li\.collision/);
});
