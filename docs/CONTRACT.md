# Waitdeck: contract between the pieces

Node >= 22.15, plain JavaScript (ESM on the server, classic scripts in `ui/`), **no runtime dependencies**, no build step to run it.
Everything the server sends is data and codes; every visible sentence lives in `ui/i18n.js` (English and Spanish) and `ui/lang/` (the other nine languages).
If something is not known, say so (`"unknown"`, `null`). Never guess a state.

## Files and owners

| Piece | Files |
|---|---|
| server, CLI | `bin/waitdeck.js`, `src/server.js`, `src/state.js`, `scripts/build-preview.js` |
| demo data | `src/demo.js` |
| adapters | `src/adapters/{t3,claude,codex,index,util}.js` |
| urgency, questions and advice | `src/core/{urgency,asks,advice}.js` |
| interface | `ui/{index.html,style.css,app.js,i18n.js,reply.js}`, `ui/lang/*.js` |
| tests | `test/<piece>*.test.js` with `node --test`; fixtures are built by the test in a temp folder |

## Adapter

```js
export default {
  id: "t3", name: "T3 Code",
  async detect(env) {},          // -> { found: boolean, detail: string|null }   cheap, never throws
  async list(env) {},            // -> Session[]   may throw Error with .code: "format_changed" | "not_running" | "unreadable"
  async read(env, nativeId) {},  // optional -> Session|null, that one as it is on the disk now, nothing remembered. Used right before sending
  async send(env, nativeId, text) {} // -> { result: "delivered"|"queued"|"unsupported"|"failed", detail: string|null }
}
```
`env = { home, platform, now: () => number, run(cmd, args, {input, timeoutMs}), claudeHome?, codexHome? }`, the last two from `CLAUDE_CONFIG_DIR` and `CODEX_HOME`. Tests inject it. One file or thread that cannot be read is skipped; `list` throws only when nothing could be read. `run` never uses a shell with user text.
`send`: `failed` comes with `send_failed` only when it is certain that nothing went out; anything unclear is `check_thread_before_retry`.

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
  lastText,                      // last thing the agent said in answer to the last request, raw Markdown, max 20000 chars, "" if none
  moment,                        // optional, any JSON: what else tells this moment from another (messages too short for `turns`, queued ones, the end of a very long text). Never sent to the page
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

## Questions: `readAsks(session, now) -> Ask[]` (`src/core/asks.js`)

What makes Waitdeck different: it does not stop at "this one waits", it takes the questions out of the answer so the person can go through all of them in one round.

```js
{ id,            // stable while lastText does not change: short hash of the text, unique inside the session
  kind: "choice"|"yesno"|"open"|"todo",   // todo = asks for something without a question ("send me the logo")
  text,          // one question or request, clean text (no Markdown), max 280 chars
  number,        // the one it has in the agent's own numbered list, or null
  options: [{ text, recommended: boolean }],   // choice only, 2 to 6; [] otherwise. Whole, with what hangs from it, max 400 chars; if one is longer the ask is `open`
  due: "YYYY-MM-DD"|null }
```
- In the order they appear, at most 12. `[]` when working, closed, blocked on a permission or an input, or level 0 or null.
- If the urgency says something is asked and no question can be isolated, one `todo` with the urgency's `quote`.
- The same words twice are one question, unless each one is about something else (another heading, label or sentence before it): then both come out, with that in front ("Production: Should I deploy?").
- Never invents: every `text` and option comes from the agent's own words. A doubtful list of options is `open`, not `choice`.
- `recommended` only when the agent says so itself, and at most one per question.
- Rhetorical questions, the ones the agent answers itself, and those inside code, quotes or tables do not count.

The server adds `asks` to each session in `/api/state`. The page builds the reply; nothing is sent without the person pressing send.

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

- `GET /` and the five `ui/` files: no token, no private data in them.
- `GET /api/state` -> `{ version, run, generatedAt, demo, repliesEnabled, adapters: [{ id, name, found, detail, error: null|code }], sessions: [...], advice: [...] }`
  - each session: the fields above **minus** `edits` and `moment`, plus `rev`, `urgency`, `asks` and `children: [{ id, title, state, model, since }]`. Sessions with a `parentId` that exists in the list are only sent as `children`.
  - `run` is new every time the server starts, because the tries it remembers start again with it.
  - `rev` names the moment of the session a reply answers (state, last turn, last text and `moment`). It changes when the agent moves on; while it works, the text it is writing does not count.
- `POST /api/send` `{ id, text, attempt?, rev?, run? }` -> `{ result, detail }`. With a `run` that is not this server's, it is a 409 `changed`: the page has to look again, because the tries of the server before are not known here. With a `rev` that is no longer the one on disk, read again for the occasion, it is a 409 `changed` and nothing goes out. If that last look fails, nothing goes out either. The page always sends the `rev` the answer was written for, also when it asks again. The same `attempt` twice is sent once, for as long as the server runs; with another `id` or `text` it is a 409, and one that surely did not go out can be tried again. 403 unless started with `--allow-replies`.
- A try without a clear answer stays in doubt, with its number, its text and its `rev` frozen, until the server says what became of it or the person does. If `run` has changed, only the person can. There is one try per session, shared by its card and the round: while it is in doubt nothing else goes out to that session, even if it has asked something new.
- A try that the browser cannot keep is not sent. An answer whose question disappears stays on screen until the person removes it, in the card if the session asks nothing any more. A draft is kept together with the `rev` it was written for; one without it is never sent without asking.
- The page gets the token from the URL fragment (`/#t=…`), keeps it in `sessionStorage` and clears the fragment.
- Static preview: if `globalThis.WAITDECK_DEMO` holds a state object, the page uses it and never calls the network.
