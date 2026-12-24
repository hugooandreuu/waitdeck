# Waitdeck

[![test](https://github.com/hugooandreuu/waitdeck/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/hugooandreuu/waitdeck/actions/workflows/test.yml) [![MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

**[Try it in your browser, nothing to install](https://hugooandreuu.github.io/waitdeck/)** · [The round](https://hugooandreuu.github.io/waitdeck/preview/index.html) · [The map](https://hugooandreuu.github.io/waitdeck/preview/map.html) · [Download](#run-it) · [Español](README.es.md)

**Answer every question your coding agents left you, in one round.** For T3 Code, Claude Code and Codex.

[![A round: a question from T3 Code answered by typing, then three from Claude Code, which gets a single reply with the three answers](docs/round.gif)](https://hugooandreuu.github.io/waitdeck/preview/index.html)

The agents in the pictures and in the preview are invented.

You start five coding agents and look away. An hour later three of them have finished, and each one left two questions at the bottom of a long answer. You open every chat, scroll, answer, and miss one.

**Waitdeck takes the questions out of the answers and lets you go through them in one round**, across all your agents, the most urgent first. You press a button or type a line, and each agent gets a single reply with all its answers in order.

It works with the sessions you already have, finished ones included. No plugin inside your agents, no model reading your chats, no account.

## Run it

You need [Node](https://nodejs.org) 22.15 or newer. It works on Windows, macOS and Linux.

**With one command:**

```sh
npx github:hugooandreuu/waitdeck          # your agents
npx github:hugooandreuu/waitdeck --demo   # invented ones
```

That one uses Git. Without Git, the same with the packed copy:

```sh
npx https://github.com/hugooandreuu/waitdeck/archive/refs/heads/main.tar.gz
```

**With a zip:** [download it](https://github.com/hugooandreuu/waitdeck/archive/refs/heads/main.zip), unzip it, open a terminal in that folder and run `node bin/waitdeck.js`. Fixed versions are in [Releases](https://github.com/hugooandreuu/waitdeck/releases).

**With Git:**

```sh
git clone https://github.com/hugooandreuu/waitdeck.git
cd waitdeck
node bin/waitdeck.js
```

The map needs one of these last two, a copy that stays on your computer. There are no packages to install and nothing to configure: it finds the agents you already use.

## What you get

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/waitdeck-dark.png">
  <img alt="The deck: the questions waiting for you on top, one card per agent below" src="docs/waitdeck.png">
</picture>

- **The round.** Every open question from every agent, one after another: options with the one the agent recommends, yes or no, or free text. Nothing is sent until you have read the reply and pressed send.
- One card per session, grouped by project, with a timeline of what you asked and the helpers it launched.
- An urgency for each one and the sentence that explains it. "Urgent: it asks you to confirm the merchant name, for today."
- Advice when something is off: two agents editing the same file, one waiting for you for a long time, a quota about to run out, a large change nobody reviewed, a conversation compacted several times.
- English and Spanish, light and dark.

## The map

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/map.png">
  <img alt="The map: projects, groups and threads as a tree, with the path to the ones that need you lit" src="docs/map-light.png">
</picture>

All your open threads as a live tree: project, group, thread, and one line with how each one ended. The path to the ones that need you is lit. It updates by itself, with no agent running and no model reading anything.

**In your browser**, with T3 Code, Claude Code and Codex together:

```sh
node bin/waitdeck-map.js open
```

A click on a T3 Code thread opens it. On a Claude Code or Codex session it copies the terminal command that takes you back to it.

**Inside T3 Code**, as one of its own threads:

1. On Windows, run `node bin/waitdeck-map.js install`. It copies the program to `~/.waitdeck/app`, turns it on and starts it when you sign in. It ends by telling you what to type in T3 Code, Settings, MCP servers.
2. Start a thread called "Map", write "open the map" and pin it. You only do this once.

`uninstall` removes the program, its start at sign-in and the permission to resume. It keeps the port and the key, so that the "Map" thread works again if you reinstall; `uninstall --all` deletes those too. `status` tells you what is on. On macOS and Linux `install` changes nothing and prints the steps to do by hand.

**The Resume button.** A thread that was cut off or ran out of quota can be told to go on from the map. It is off until you run `node bin/waitdeck-map.js allow-resume`, it only exists for T3 Code threads, and it only sends "continue" (or "sigue") when you press it.

Do not share or export the "Map" thread, nor the file `~/.waitdeck/map.html`: they hold the key that lets the page read your thread titles on this computer. The map is an early version, tried only on Windows.

## What works with each agent

| | See sessions | Knows when it waits for a permission | Answer from Waitdeck |
|---|---|---|---|
| T3 Code | yes | yes | yes, with `--allow-replies` |
| Claude Code | yes | yes, while the session is open | no, there is no official way yet |
| Codex | yes | no | not yet |

When Waitdeck cannot know the state of a session it says "unknown". It does not guess.

Where there is no way to answer from Waitdeck, it copies the finished reply for you to paste into the agent.

Questions and urgency come from rules, not from a model. That makes it free, private and instant, and sometimes wrong: it can miss a question or take a sentence for one. The whole answer is always one click away. If it misreads a sentence, open an issue with the sentence (change the names first).

## Is there anything like it?

Several good tools show which agent is waiting, and some let you launch and control them. The closest one to the round is [Inbox](https://github.com/petekp/inbox), which also looks for unanswered questions: it runs as a plugin inside the agent and uses a model to read each answer. Waitdeck reads from outside, with rules, and puts all your agents in the same round. If you want better detection and don't mind the calls to a model, try Inbox.

## Privacy

Everything stays on your computer: no account, no telemetry, no internet. It is read-only unless you pass `--allow-replies`. Details in [SECURITY.md](SECURITY.md).

## Contribute

`npm test` runs everything. To add another agent, write one file in `src/adapters/` that follows [the contract](docs/CONTRACT.md). [CONTRIBUTING.md](CONTRIBUTING.md) has the details, and [CHANGELOG.md](CHANGELOG.md) what has changed.

Waitdeck is an independent project. It is not affiliated with T3 Code, Anthropic or OpenAI. MIT licence.
