# Waitdeck

**[See it with invented data](docs/preview/index.html)** · [Español](README.es.md)

![Waitdeck: one card per agent, the ones waiting for you first](docs/waitdeck.png)

You start five coding agents, look away, and an hour later you don't know which one is still working, which one finished and which one has been waiting for a yes since ten past nine.

Waitdeck puts them on one page. It reads the last thing each agent said and tells you **what it needs from you, how urgent it is and by when**.

## Run it

You need [Node](https://nodejs.org) 22.13 or newer. It works on Windows, macOS and Linux.

```sh
node bin/waitdeck.js          # your agents
node bin/waitdeck.js --demo   # invented ones, to have a look
```

There is nothing to install and nothing to configure: it finds the agents you already use.

## What you get

- One card per session, grouped by project, with a timeline of what you asked and the helpers it launched.
- An urgency for each one and the sentence that explains it. "Urgent: it asks you to confirm the merchant name, for today."
- Advice when something is off: two agents editing the same file, one waiting for you for a long time, a quota about to run out, a large change nobody reviewed, a conversation compacted several times.
- English and Spanish, light and dark.

## What works with each agent

| | See sessions | Knows when it waits for a permission | Answer from Waitdeck |
|---|---|---|---|
| T3 Code | yes | yes | yes, with `--allow-replies` |
| Claude Code | yes | yes, while the session is open | no, there is no official way yet |
| Codex | yes | no | not yet |

When Waitdeck cannot know the state of a session it says "unknown". It does not guess.

The urgency comes from rules, not from a model, so it is free and private, and sometimes wrong. If it misreads a sentence, open an issue with the sentence (change the names first).

## Privacy

Everything stays on your computer: no account, no telemetry, no internet. It is read-only unless you pass `--allow-replies`. Details in [SECURITY.md](SECURITY.md).

## Contribute

`npm test` runs everything. To add another agent, write one file in `src/adapters/` that follows [the contract](docs/CONTRACT.md).

Waitdeck is an independent project. It is not affiliated with T3 Code, Anthropic or OpenAI. MIT licence.
