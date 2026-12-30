# Changelog

## 0.4.0-beta.2 · Private candidate

- Read the selected T3 conversation as its local copy changes. Scrolling back keeps your place, and partial questions have no one-click answer.
- Open **Team** beside a chat to check who changed the work, which version a reviewer saw and which report is out of date. Open the recorded contributor’s thread by identity. The review brief, private plan and reply remain separate.
- Choose **See the team** on the first practice screen to walk through a review that predates a change. The example runs offline and sends nothing.

## 0.4.0-beta.1 · Private candidate

- Start a linked T3 thread from a task or review after enabling option 6 and confirming the exact prompt. Practice uses simulated launches. Keep native delegation through the main agent as a separate action.

- Start with `--t3-only` to limit the deck to T3 Code. The inbox and round show the server's read-only mode.
- Open a destination from its entire row, expand long queues and review notices beside the inbox on wide screens.

- Count questions by tool and destination within the current filters. Show the project and branch, and label the agent’s suggested choice without selecting it.
- Identify recent edits to one file by active sessions across tools. Suggest a single writer and a separate reviewer. Try the gallery example in the demo.
- Respect T3 Stop, paused queues and pending instructions. Other tabs see a confirmed submission or queue entry for the same turn after refreshing. An accepted submission alone cannot establish execution.

## 0.3.1 · Unreleased

- Filter the round, shortcuts, advice and activity bar by project, agent and search. Status tabs still let you start a round within those filters.
- Copy part of a reply and pick up the skipped questions with their original numbers and drafts. Dismiss false positives in the round. Completed replies stay out of the invitation for that revision.
- Continue the round while Claude Code or Codex finishes. A reload checks the pending attempt without submitting the answer again. The CLI turn limit is now 30 minutes.

## 0.3.0 · Unreleased

- Optionally resume completed Claude Code and Codex CLI conversations in the current project from a card or a round. Use `--allow-replies --resume-here` in a trusted directory after closing the chat elsewhere.
- Confirm each CLI reply and keep the draft if the destination changes. An uncertain delivery blocks another send to the same turn across Waitdeck restarts.
- Try both agents in the local demo with invented questions. The map's resume action remains exclusive to T3 Code.

## 0.2.0 · 2026-12-25

- A reply in doubt is not sent twice: saying it had not arrived only counts once the earlier try had ended.
- "Resume" on the map and "sigue" from the round no longer both reach the same interrupted T3 thread.
- "Logs from today by Friday" is due on Friday, not today.
- "I need to know which branch to use" is asked in the round, and "I need a moment to check the logs" no longer counts as a task.
- A question after a long block of code is answered in its own language, not in the page's.
- An answer full of brackets or slashes no longer holds up the map for seconds.
- A list right under its question no longer hides the question, also when the answer opens with it.
- Text inside a code block no longer turns into questions or urgency, also with one block inside another, and tables written on Windows are read as tables.
- "My recommendation" in Spanish, "o qué" and "setiembre" are understood, and a date keeps the year it was written with.
- Ctrl+Enter does what the button says: if the agent has moved on, it copies the reply instead of sending it.
- The project or agent you chose stays chosen when its last session goes away.
- Two sessions without a folder no longer count as one reviewing the other, unless they share a thread.
- README: the round comes first and the map after it.
- Eleven languages, the same ones as T3 Code: English, Spanish, German, French, Japanese, Korean, Polish, Portuguese, Russian, Swedish and Chinese. It starts in the one you chose in T3 Code or Claude Code, and the page can change it. The nine new ones have not been read by a native speaker yet.
- Questions, requests and dates such as "before Friday" are found in those eleven languages too, not only in English and Spanish, where it still works best.
- A public page with the round and the map working on invented data, and the ways to download Waitdeck.
- `waitdeck-map install` also works on macOS (LaunchAgent) and Linux (autostart entry). Tried there only by the automated tests.
- It ends with the exact step to take in T3 Code, Settings > Tools > MCP servers.
- `waitdeck-map status` says in its first line whether it is ready, and if not, what to do next.
- The two previews link to each other, and the dates inside the map's sentences move with the calendar.
- The map has a new look, on black and in the tones T3 Code gives to its own threads: each branch in the colour of its state, a solid plate for the ones that wait for you, and a bar on top with one piece per open thread. It is the same in T3 Code and in a browser.
- When another program holds the map's port and never answers, `waitdeck-map install` says so in about half the time.
- README: a banner, less text, the round in motion, light and dark pictures, and a command that works without Git.

## 0.1.0 · 2026-12-24

First public version.

- The round: the open questions of all your agents, one after another, with one reply for each agent.
- Cards by project, with urgency, the reason for it, a timeline and advice.
- Reads T3 Code, Claude Code and Codex. Can answer in T3 Code, only with `--allow-replies`.
- The map: open threads as a live tree, in the browser or inside T3 Code. Its requests and answers are signed, so its key never travels.
- English and Spanish, light and dark. No runtime dependencies.

Known limits: Codex and Claude Code sessions cannot be answered from Waitdeck yet, and `waitdeck-map install` is only for Windows.
