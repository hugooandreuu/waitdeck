# Changelog

## Unreleased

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
