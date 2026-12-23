# Waitdeck: contract between the pieces

Node >= 22.13, plain JavaScript (ESM on the server, classic scripts in `ui/`), **no runtime dependencies**, no build step to run it.
Everything the server sends is data and codes; every visible sentence lives in `ui/i18n.js` (English and Spanish).
If something is not known, say so (`"unknown"`, `null`). Never guess a state.

## Files and owners

| Piece | Files |
|---|---|
| server, CLI | `bin/waitdeck.js`, `src/server.js`, `src/state.js`, `scripts/build-preview.js` |
| demo data | `src/demo.js` |
| adapters | `src/adapters/{t3,claude,codex,index,util}.js` |
| urgency and advice | `src/core/{urgency,advice}.js` |
| interface | `ui/{index.html,style.css,app.js,i18n.js}` |
| tests | `test/<piece>*.test.js` with `node --test`; fixtures are built by the test in a temp folder |

## Adapter

```js
export default {
  id: "t3", name: "T3 Code",
  async detect(env) {},          // -> { found: boolean, detail: string|null }   cheap, never throws
  async list(env) {},            // -> Session[]   may throw Error with .code: "format_changed" | "not_running" | "unreadable"
  async send(env, nativeId, text) {} // -> { result: "delivered"|"queued"|"unsupported"|"failed", detail: string|null }
}
```
`env = { home, platform, now: () => number, run(cmd, args, {input, timeoutMs}) }`. Tests inject it. `run` never uses a shell with user text.

## Session (what an adapter returns)

```js
{
  id: "t3:<nativeId>", nativeId, harness: "t3"|"claude"|"codex",
  title, project,                // project = readable name; falls back to the last folder of cwd
  cwd, branch,                   // string|null
  state: "working"|"waiting_permission"|"waiting_input"|"done"|"error"|"unknown",
  stateReason: null|"quota"|"connection"|"interrupted",
  since,                         // ISO, when the current state began
  createdAt, lastActivityAt,     // ISO
  lastText,                      // last thing the agent said, raw Markdown, max 20000 chars, "" if none
  model,                         // "Opus 5.6" | null
  parentId,                      // id of the session that launched it, or null
  openUrl,                       // link that opens it in its app, or null
  closed,                        // archived/settled in its app; for Claude Code and Codex also: not open and untouched for 2 days
  queued,                        // there is an unsent queued message
  reply: "now"|"queued"|"none",
  turns: [{ asked, startedAt, endedAt, state: "working"|"done"|"cut", answer }],   // oldest first, last 12, asked/answer max 1500 chars
  activity: null | { code: "edit"|"command"|"search_files"|"search_web"|"subagent"|"thinking"|"compacting"|"writing"|"tool"|"starting", detail: string|null },
                                 // detail = file name or tool name. NEVER the command itself: it may hold secrets
  counts: { commands, files, searches, subagents },
  tasks: [{ text, status: "pending"|"in_progress"|"completed" }],
  edits: [{ path, at, added, removed }],  // absolute path; added/removed may be null. Recent turns only
  compactions: 0,
  quota: null | { usedPercent: number|null, resetsAt: ISO|null }
}
```

## Urgency: `readUrgency(session, now) -> Urgency`

```js
{ level: 3|2|1|0|null,   // 3 urgent, 2 waiting for you, 1 no rush, 0 finished and asks nothing, null = working or unknown
  code, due: "YYYY-MM-DD"|null, quote: string }   // quote = the paragraph that asks, clean text, max 280 chars
```
Codes: `permission, input, cut_quota, cut_connection, cut, queued_unsent, confirm, approval, decide, your_step, needs_something, tell, question, overdue, due_today, due_tomorrow, due_on, none, working, unknown`.
Urgency is a reading aid: it never triggers an action.

## Advice: `readAdvice(sessions, now) -> Advice[]`

```js
{ id,            // stable while the situation lasts, so that muting it works
  code, severity: "act"|"watch", sessionIds: [], evidence: {…} }
```
| code | when | evidence |
|---|---|---|
| `same_file` | two live sessions edited the same absolute path in the last 60 min | `{ path, at: [ISO, ISO] }` |
| `waiting_long` | level >= 2 and more than 5 min since `since` | `{ minutes }` ; only the longest one, plus `others: n` |
| `quota_out` / `quota_near` | cut by quota / usedPercent >= 80 | `{ usedPercent, resetsAt }` one per harness |
| `no_review` | done, more than 50 changed lines in total and no child or sibling session started later in the same cwd that reads as a review | `{ lines, files }` |
| `compacted` | compactions >= 2 and active in the last 24 h; the three with most | `{ times }` |

## HTTP (127.0.0.1 only, token in `Authorization: Bearer`)

- `GET /` and the four `ui/` files: no token, no private data in them.
- `GET /api/state` -> `{ version, generatedAt, demo, repliesEnabled, adapters: [{ id, name, found, detail, error: null|code }], sessions: [...], advice: [...] }`
  - each session: the fields above **minus** `edits`, with `lastText` cut to 4000, plus `urgency` and `children: [{ id, title, state, model, since }]`. Sessions with a `parentId` that exists in the list are only sent as `children`.
- `POST /api/send` `{ id, text }` -> `{ result, detail }`. 403 unless started with `--allow-replies`.
- The page gets the token from the URL fragment (`/#t=…`), keeps it in `sessionStorage` and clears the fragment.
- Static preview: if `globalThis.WAITDECK_DEMO` holds a state object, the page uses it and never calls the network.
