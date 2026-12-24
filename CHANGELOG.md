# Changelog

## Unreleased

- `waitdeck-map install` also works on macOS (LaunchAgent) and Linux (autostart entry). Tried there only by the automated tests.
- It ends with the exact step to take in T3 Code, Settings > Tools > MCP servers.
- `waitdeck-map status` says in its first line whether it is ready, and if not, what to do next.

## 0.1.0 · 2026-12-24

First public version.

- The round: the open questions of all your agents, one after another, with one reply for each agent.
- Cards by project, with urgency, the reason for it, a timeline and advice.
- Reads T3 Code, Claude Code and Codex. Can answer in T3 Code, only with `--allow-replies`.
- The map: open threads as a live tree, in the browser or inside T3 Code. Its requests and answers are signed, so its key never travels.
- English and Spanish, light and dark. No runtime dependencies.

Known limits: Codex and Claude Code sessions cannot be answered from Waitdeck yet, and `waitdeck-map install` is only for Windows.
