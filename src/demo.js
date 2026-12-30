// Invented data for `--demo`, the static preview and the tests. No real project, person or company.
import { change, report, trace } from "./core/trace.js";
const MIN = 60_000, H = 60 * MIN, D = 24 * H;

// Use the very same T3 folders on the local board and the standalone demo map.
export function demoWorkspace(now = Date.now()) {
  const groups = { checkout: "Payments", sessions: "Database", talk: "Writing", tags: "Writing", dark: "Look" };
  const sessions = demoSessions(now).map(s => {
    if (s.harness !== "t3") return s;
    const group = groups[s.nativeId] ?? null;
    return { ...s, place: { projectId: s.project, projectName: s.project, groupId: group, groupName: group } };
  });
  // The reviewer saw the first patch. A later change still needs a check.
  const find = id => sessions.find(s => s.nativeId === id);
  const pay = find("checkout"), reviewer = find("checkout-review"), [file] = pay.edits;
  pay.editLog = [change("pay-a", pay.modelId, file.path, "+payWithWallet()", pay.turns[0].endedAt, 1)];
  const { task, version } = trace(pay);
  const tag = "WD1-" + task + "." + version;
  const [look] = reviewer.turns;
  reviewer.reports = [report("check-a", "gpt-6.2-sol", tag + "\n" + look.asked,
    tag + " CHANGES\n" + look.answer, look.startedAt, look.endedAt, 1)];
  pay.editLog.push(change("pay-b", pay.modelId, file.path, "+checkCancelledSheet()", file.at, 2));
  const backfill = find("backfill");
  backfill.editLog = [change("migration", "claude-sonnet-5-6", "backfill.sql", "+ON CONFLICT DO NOTHING", backfill.since, 1)];
  backfill.hasEdits = true;
  return sessions;
}

export function demoSessions(now = Date.now()) {
  const at = (ms) => new Date(now - ms).toISOString();
  const day = (ms) => new Date(now + ms).toLocaleDateString("en-CA");
  const s = (harness, project, title, o) => {
    const { nativeId, turns = [] } = o;
    return {
      id: `${harness}:${nativeId}`, nativeId, harness, title, project, cwd: `/work/${project}`, branch: null,
      state: "done", stateReason: null, since: turns.at(-1)?.endedAt ?? turns.at(-1)?.startedAt ?? at(H),
      createdAt: turns[0]?.startedAt ?? at(D), lastActivityAt: turns.at(-1)?.endedAt ?? at(MIN),
      lastText: turns.at(-1)?.answer ?? "", model: null, parentId: null, openUrl: null, closed: false, queued: false,
      reply: harness === "t3" ? "now" : "none", activity: null, counts: { commands: 0, files: 0, searches: 0, subagents: 0 },
      tasks: [], edits: [], compactions: 0, quota: null, ...o, turns,
    };
  };
  const t = (asked, from, to, answer, state = to == null ? "working" : "done") =>
    ({ asked, startedAt: at(from), endedAt: to == null ? null : at(to), state, answer });

  return [
    s("t3", "orchard-shop", "Checkout: Apple Pay", {
      nativeId: "checkout", model: "Opus 5.6", modelId: "claude-opus-5-6", effort: "medium", branch: "apple-pay",
      turns: [
        t("Add Apple Pay to the checkout without touching the card flow", 5 * H, 4.2 * H, "Apple Pay is in behind a flag. The card flow is unchanged and its tests still pass."),
        t("Turn the flag on in staging and run the end-to-end tests", 2 * H, 1.6 * H, "Staging runs with the flag on: 41 of 41 end-to-end tests pass.\n\n**I need you to confirm the merchant name that shows on the payment sheet before the release today.** Right now it says \"Orchard Shop Ltd\"."),
      ],
      counts: { commands: 34, files: 9, searches: 2, subagents: 1 },
      edits: [{ path: "/work/orchard-shop/src/checkout/pay.ts", at: at(1.7 * H), added: 210, removed: 18 }],
    }),
    s("t3", "orchard-shop", "Review of the Apple Pay change", {
      nativeId: "checkout-review", parentId: "t3:checkout", model: "Sol 6.2",
      turns: [t("Review the Apple Pay diff with fresh eyes", 1.9 * H, 1.8 * H, "No blocking issues. One missing test for a cancelled sheet.")],
    }),
    s("claude", "orchard-shop", "Product page loads slowly", {
      nativeId: "slow-page", model: "Sonnet 5.6", state: "waiting_permission", since: at(12 * MIN), lastActivityAt: at(12 * MIN),
      turns: [
        t("The product page takes four seconds on mobile, find out why", 3 * H, 2.5 * H, "Two thirds of the time is the gallery: it loads 24 full-size photos at once."),
        t("Fix it", 40 * MIN, null, "The gallery now loads three photos and the rest on scroll. I want to measure it with a production build."),
      ],
      counts: { commands: 11, files: 4, searches: 0, subagents: 0 },
      edits: [{ path: "/work/orchard-shop/src/product/gallery.tsx", at: at(20 * MIN), added: 38, removed: 61 }],
    }),
    s("codex", "orchard-shop", "Gallery: zoom on double tap", {
      nativeId: "zoom", model: "Sol 6.2", state: "working", since: at(26 * MIN), lastActivityAt: at(20_000),
      turns: [t("Add double-tap zoom to the product gallery", 26 * MIN, null, "Zoom works with a mouse. Moving on to touch.")],
      activity: { code: "edit", detail: "gallery.tsx" }, counts: { commands: 6, files: 2, searches: 0, subagents: 0 },
      tasks: [{ text: "Zoom with the mouse", status: "completed" }, { text: "Double tap on touch screens", status: "in_progress" }, { text: "Keyboard and screen reader", status: "pending" }, { text: "Tests", status: "pending" }],
      edits: [{ path: "/work/orchard-shop/src/product/gallery.tsx", at: at(4 * MIN), added: 74, removed: 9 }],
      quota: { usedPercent: 84, resetsAt: new Date(now + 2.4 * H).toISOString() },
    }),
    s("t3", "tide-api", "Move sessions to Postgres", {
      nativeId: "sessions", model: "Opus 5.6", branch: "pg-sessions", state: "working", since: at(48 * MIN), lastActivityAt: at(8_000),
      turns: [
        t("Plan the move of sessions from Redis to Postgres with no downtime", 9 * H, 8.6 * H, "Plan: write to both, backfill, read from Postgres, stop writing to Redis. Four small releases."),
        t("Go with it, one release at a time", 48 * MIN, null, "Double writing is done and tested. Two helpers are on the backfill and on the load test."),
      ],
      activity: { code: "subagent", detail: null }, counts: { commands: 52, files: 17, searches: 3, subagents: 2 }, compactions: 2,
      tasks: [{ text: "Write to both stores", status: "completed" }, { text: "Backfill old sessions", status: "in_progress" }, { text: "Load test", status: "in_progress" }, { text: "Read from Postgres", status: "pending" }, { text: "Retire Redis", status: "pending" }],
    }),
    s("t3", "tide-api", "Backfill script", { nativeId: "backfill", parentId: "t3:sessions", model: "Sonnet 5.6", state: "working", since: at(17 * MIN), activity: { code: "command", detail: null }, turns: [t("Write the backfill script with resume", 17 * MIN, null, "")] }),
    s("t3", "tide-api", "Load test", { nativeId: "load", parentId: "t3:sessions", model: "Sol 6.2", state: "working", since: at(15 * MIN), activity: { code: "command", detail: null }, turns: [t("Load test at twice the usual traffic", 15 * MIN, null, "")] }),
    s("claude", "tide-api", "Rate limits per customer", {
      nativeId: "limits", model: "Opus 5.6", reply: "now",
      turns: [t("Design rate limits per customer", 26 * H, 25 * H, "Three things before I build it, because they change what customers see.\n\n1. Which algorithm do you prefer? I would go with the token bucket.\n   - Fixed window: simpler, but allows bursts at the edge\n   - Token bucket: fairer, costs one more query\n2. Should I send the remaining quota in a response header?\n3. What limit should the free plan get?")],
      counts: { commands: 3, files: 0, searches: 4, subagents: 0 },
    }),
    s("codex", "tide-api", "Weekly usage report", {
      nativeId: "report", model: "Astra 6.3", modelId: "gpt-6.3-astra", effort: "high", reply: "now",
      turns: [t("Prepare a weekly report for each customer", 50 * MIN, 40 * MIN,
        "The report is ready. Should I include a comparison with the previous week?")],
    }),
    s("codex", "tide-api", "Upgrade to Node 26", {
      nativeId: "node26", model: "Sol 6.2", state: "error", stateReason: "quota", since: at(55 * MIN), lastActivityAt: at(55 * MIN),
      turns: [t("Upgrade the service to Node 26 and fix what breaks", 2 * H, 55 * MIN, "Three of five packages are up to date.", "cut")],
      counts: { commands: 19, files: 6, searches: 1, subagents: 0 }, quota: { usedPercent: 100, resetsAt: new Date(now + 2.4 * H).toISOString() },
    }),
    s("claude", "field-notes", "Importer for old notebooks", {
      nativeId: "importer", model: "Sonnet 5.6", modelId: "claude-sonnet-5-6", effort: "medium",
      turns: [t("Import the old notebooks from CSV", 7 * H, 6.1 * H, "The importer is ready: 1,204 notes in, 3 skipped because they had no date. All tests pass.")],
      counts: { commands: 14, files: 5, searches: 0, subagents: 0 }, edits: [{ path: "/work/field-notes/import/csv.py", at: at(6.2 * H), added: 164, removed: 0 }],
    }),
    s("t3", "field-notes", "Conference talk outline", {
      nativeId: "talk", model: "Opus 5.6",
      turns: [t("Draft the outline of the talk about field-notes", 30 * H, 29 * H, `The outline has five parts and fits in 20 minutes.\n\nSend me the two screenshots you want on the opening slide before ${day(6 * D)}.`)],
    }),
    s("t3", "field-notes", "Tidy up the tags", {
      nativeId: "tags", model: "Sonnet 5.6",
      turns: [t("Merge the duplicate tags", 4 * D, 3.9 * D, "Merged 38 duplicate tags into 12. Whenever you have a moment, which do you prefer for the empty ones?\n\n- Delete them\n- Keep them hidden (recommended)")],
    }),
    s("t3", "orchard-shop", "Gallery: keyboard navigation", {
      nativeId: "gallery-keys", state: "working", since: at(9 * MIN), lastActivityAt: at(30_000),
      queued: true, queueHeld: true, reply: "none",
      turns: [t("Add arrow key navigation to the gallery", 9 * MIN, null, "Checking focus after closing a photo.")],
      activity: { code: "edit", detail: "gallery.tsx" }, counts: { commands: 2, files: 1, searches: 0, subagents: 0 },
      edits: [{ path: "/work/orchard-shop/src/product/gallery.tsx", at: at(2 * MIN), added: 18, removed: 3 }],
    }),
    s("t3", "field-notes", "Dark mode", { nativeId: "dark", model: "Sonnet 5.6", closed: true, turns: [t("Add dark mode", 6 * D, 5.8 * D, "Dark mode follows the system setting.")] }),
    s("claude", "orchard-shop", "Receipts by email", { nativeId: "receipts", model: "Opus 5.6", closed: true, turns: [t("Send receipts by email", 8 * D, 7.9 * D, "Receipts go out within a minute of the payment.")] }),
  ];
}
