<h1>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/head-dark.png">
  <img alt="Waitdeck: answer all your coding agents in one round" src="docs/head-light.png" width="100%">
</picture>
</h1>

**[Try it in your browser](https://hugooandreuu.github.io/waitdeck/)** · [Run it](#run-it) · [The map](#the-map) · [Español](README.es.md) · [![test](https://github.com/hugooandreuu/waitdeck/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/hugooandreuu/waitdeck/actions/workflows/test.yml)

You start five coding agents and look away. An hour later three have finished, and each one left two questions at the bottom of a long answer. You open every chat, scroll, answer, and miss one.

**All the questions from your agents, in one place.** Waitdeck takes them out of T3 Code, Claude Code and Codex and puts them in one round, the most urgent first. You press a button or type a line, and Waitdeck writes a single reply for each agent, with all its answers.

[![A round: a question from T3 Code answered by typing, then three from Claude Code, which gets a single reply with the three answers](docs/round.gif)](https://hugooandreuu.github.io/waitdeck/preview/index.html)

It works with the T3 Code, Claude Code and Codex sessions you already have. No plugin, no account, no model reading your chats. The agents in these pictures are invented.

### Connect to the T3 you already have open

Choose **Connect to T3** on a Waitdeck site that includes this feature or open [docs/connect/index.html](docs/connect/index.html) from the extracted folder in a recent browser. If you have the single file `Waitdeck-Web.html`, double-click it. Leave T3 open. Your browser connects directly to T3 without installing Node or starting a separate server.

1. In T3 open **Settings → Sharing & access → Create link**. Select only **View environment** to read. Add **Operate tasks** to reply. That permission can start work and use quota.
2. Under **Share**, select the address for **Clients on this machine** and choose **Copy link**. Paste it only into Waitdeck and check the destination. A code alone has no address.
3. Connect in **Read-only** mode or select **Allow replies** before connecting. Open a project and a thread. To reply, wait for the turn to finish, write your message, choose **Review reply** and confirm the thread and text.

This experimental client requires T3 protocol 2. It shows recent messages and live updates where available. Manage subagents, approvals and active turns in T3. Refreshing discards drafts and requires another pairing link. If a receipt is missing, check the original chat before acting. [Permissions and privacy](SECURITY.md#waitdeck-web).

**New to subagents?** Open the [local exercise](docs/preview/index.html) in a browser or run `node bin/waitdeck.js --demo --port 0`. Choose the hours on a workshop poster. Check it yourself or use the review button, edit the request and compare the helper’s findings with the brief. You choose what changes. The replies are scripted. Nothing is sent.

**On Windows**, with Node.js 22.15 or later, double-click [Start-Waitdeck.cmd](Start-Waitdeck.cmd) in the extracted folder. On any platform run `node bin/waitdeck.js --start --port 0`. Press Enter to practice, or choose 2 to read your T3 threads. Only use this with a profile you can read in full. Project filters only affect the view. For the larger demo choose **All threads** and search for `tide-api` or `orchard-shop`.

**To find a question**, open **Map**. Pick a project to see threads across its folders. Pick a folder to narrow **Questions** and **Subagents** too. Use **Open thread** to read the original message. To return to the project, choose **Whole project** or select **All** under **Folders** on a phone. **Clear filters** brings back the other projects.

Reloading keeps the view, project and folder you chose in that tab. It never opens a thread or resumes a round. If access changes or the selection cannot be identified, the page asks you to choose again. Search terms are discarded, and the page asks before showing results without that filter.

**To follow a subagent**, expand the helpers under a thread in the map or search by name. **Subagents** groups threads by who needs attention, who's working and who's finished. **Prepare a task** lets you draft a request for a review or a comparison. Preparing it never starts an agent. In read-only mode you can edit and copy the example.

**To check overlapping edits**, open **Threads → Team**. In `orchard-shop`, choose **Same file →** on the Codex thread. Check who edited `gallery.tsx` and when. You can have one person write and another review.

**To review just one message**, run `node bin/waitdeck.js --snapshot --port 0`. Paste only an authorized excerpt you have already redacted. The filter can miss sensitive information. This mode works in memory, with history readers and replies disabled. Reloading discards the draft. For an optional Windows copy, run `node scripts/portable.mjs install "%LOCALAPPDATA%\Waitdeck-local"` in Command Prompt from this checkout. Open `Waitdeck.cmd` for a private excerpt or `Demo.cmd` for fictional threads. Stop with Ctrl+C, then run `node scripts/portable.mjs rollback "%LOCALAPPDATA%\Waitdeck-local"` from the same checkout to remove the unmodified copy.

## Run it

With [Node](https://nodejs.org) 22.15 or newer and Git:

```sh
npx github:hugooandreuu/waitdeck          # your agents
npx github:hugooandreuu/waitdeck --demo   # invented ones
npx github:hugooandreuu/waitdeck --t3-only --port 0   # only T3 Code, read-only on a free port
```

There is nothing to configure: it finds the agents you already use.

<details>
<summary>Without Git, with a zip or with a copy of the code</summary>

Without Git, the same with the packed copy:

```sh
npx https://github.com/hugooandreuu/waitdeck/archive/refs/heads/main.tar.gz
```

With a zip: [download it](https://github.com/hugooandreuu/waitdeck/archive/refs/heads/main.zip), unzip it, open a terminal in that folder and run `node bin/waitdeck.js`. Fixed versions are in [Releases](https://github.com/hugooandreuu/waitdeck/releases).

With a copy of the code:

```sh
git clone https://github.com/hugooandreuu/waitdeck.git
cd waitdeck
node bin/waitdeck.js
```

</details>

## What you get

[Try the round with invented sessions](https://hugooandreuu.github.io/waitdeck/preview/)

- One card per session, grouped by project, with a timeline of what you asked and the helpers it launched.
- An urgency for each one and the sentence that explains it. "Urgent: it asks you to confirm the merchant name, for today."
- Advice when something is off: two agents editing the same file, one waiting for you for a long time, an exhausted quota, a large change nobody reviewed, a conversation compacted several times.
- Nothing is sent until you have read the reply and pressed send.
- In the language you chose in T3 Code or Claude Code: English, Spanish, German, French, Japanese, Korean, Polish, Portuguese, Russian, Swedish or Chinese. You can change it on the page. It finds the questions of agents that write in any of them, best in English and Spanish; in the others some may be missed. The interface uses a dark background.

## What works with each agent

| | See sessions | Knows when it waits for a permission | Answer from Waitdeck |
|---|---|---|---|
| T3 Code | yes | yes | yes, with `--allow-replies` |
| Claude Code | yes | yes, while the session is open | `--allow-replies` plus `--claude-live` for open chats, or `--resume-here` / `--resume-tree` for inactive CLI chats |
| Codex | yes | no | local CLI with `--allow-replies` and `--codex-live ID` for an open chat, or `--resume-here` / `--resume-tree` for an idle one |

### When your chat is in T3

For read-only access, open `Start-Waitdeck.cmd` and choose **2** or run `node bin/waitdeck.js --t3-only --port 0`. Open a project in **Map** or **Threads** and select a conversation. Your messages appear on the right, with the agent’s replies on the left. The sidebar lets you switch threads in that project or read a subagent’s exchange. On a phone, tap **Threads** to show the list.

The open chat follows text as T3 saves it locally. A reply can arrive in chunks or all at once. If live reading is unavailable, the visible tab checks for changes every 2.5 seconds. Use **Earlier messages** to page back through the chat. **New messages** takes you to the latest reply when you're ready. Open T3 for attachments, tool activity, permissions and the remainder of long messages.

Choose **Team** to see the task, recorded edits and the version each helper reviewed. Select a contributor to read their conversation when available. A previous review covers a different change. **Prepare review** opens an editable brief. The version identifies edits in the visible history and can differ from the current state of the repository.

To try it with fictional data, open `Start-Waitdeck.cmd`, choose **1** and select **See the team**. You can also open the [offline demo](docs/preview/index.html) in the extracted folder.

If you use Claude or Codex inside T3, **choose T3**. Leave T3 Code open, select **3** and confirm with `OK`, or run `node bin/waitdeck.js --t3-only --allow-replies --port 0`. Open the main thread and read the full message. For a single clear question in an idle chat, choose **Send “Yes”** or **Send “No”**. That sends the word shown and can start work using your quota. You can also write your own reply or go through several questions together.

The review button drafts a request to the main chat. Say what the helper should compare and what it should leave alone. Check the recipient and text before sending. Whether the chat can delegate depends on its tools. For a single detail, checking the original yourself is often enough. Resolve permission requests in the original app.

### Launch a subagent from Waitdeck

1. Keep T3 Code open. On Windows, open `Start-Waitdeck.cmd`, select **6** and type `OK`. You can also run `node bin/waitdeck.js --t3-only --allow-replies --allow-subagents --port 0` from the Waitdeck folder. Option 3 still enables replies only.
2. Choose a project and folder on the **Map**, or open **Subagents → New subagent**. Choose a finished main thread. If it is missing, check your filters, model and pending requests. Waitdeck needs a known T3 profile and a local CLI.
3. Write the task. You can add your last request or the visible result, edit the text and remove private information. For example, “Check the March prices in labels.csv at commit abc001. Tell me which item is missing. Do not edit files.”
4. Choose **Review task**. Check the project, model and full text. **Launch in T3** starts work and may use quota. You have 90 seconds to confirm. You can edit or cancel before launch. To stop it afterwards, use T3.

**Launch in T3** starts a separate thread with the main thread’s profile and model. T3 selects the project's default starting location and applies its permissions. Check the folder if you work on another branch. The thread receives the visible task and has no access to the parent conversation through Waitdeck. Waitdeck matches the ID, project and first instruction before linking the threads in **Subagents**. If you see “Start unconfirmed”, look up the `Waitdeck-…` reference in T3. Waitdeck allows one launch per main thread turn and keeps a local receipt across restarts.

**Ask the main thread** opens an editable message asking that agent to delegate. Review and send it if you want a [native T3 subagent](https://t3.codes/docs/subagents). Only agents running inside T3 can call [`delegate_task`](https://t3.codes/docs/outside-agents). Check whether the agent actually delegated.

To practice without sending a message, choose **1 → All threads → Subagents → New subagent**. The final button reads **Simulate launch**.

### Open Codex CLI chats · experimental

1. Choose **5** and confirm with `OK` in the same profile as Codex CLI. Waitdeck creates a temporary `hooks.json` only if none exists. You can start Codex now. The inbox accepts nothing until you select a chat.
2. In your chat, open [`/hooks`](https://developers.openai.com/codex/cli/slash-commands/). Inspect the Waitdeck Stop command before trusting it. Some clients load configuration at startup. If Waitdeck is missing, press Enter in Waitdeck to cancel and stay in Codex. There is no need to close the chat.
3. Copy just the session ID from `/status` and paste it into the Waitdeck terminal. If you already know the ID, you can instead run `node bin/waitdeck.js --codex-live ID --allow-replies --port 0` with that ID and check `/hooks`. Wait for the first signal. Only new questions can appear.
4. Reply in one place. Each question waits up to five minutes, with one reply per turn and a 600-character limit. To answer in Codex, choose **Continue in Codex** first. A receipt indicates a local handoff. Check the chat for the continuation. If in doubt, avoid sending again.

This mode requires [local command hooks in Codex CLI](https://developers.openai.com/codex/hooks/). The filter runs on Stops across the profile. Only the chosen chat can pass questions to the inbox. Tool permissions stay in Codex. Ctrl+C in Waitdeck removes its unchanged temporary file. Codex may keep your trust decision. [Privacy and cleanup](SECURITY.md#open-codex-cli-chats).

### Answer an open Claude Code chat · experimental

Keep the original terminal open. From a trusted local copy of Waitdeck, run this in another terminal with the **same Claude profile**.

```sh
node bin/waitdeck.js --claude-live --allow-replies --port 0
```

1. Type the temporary `/waitdeck-…` command shown on the page **inside the Claude Code chat**. Use it once per chat. If missing, try `/reload-skills`. Check the last signal in Waitdeck.
2. Read the original message. A single clear yes/no question offers a one-click answer. For conditions, write your own reply. Several questions can be answered together. The original chat can continue using its existing tools, grants and quota.
3. To answer in the terminal instead, click **Continue in Claude** and wait for the prompt. Typing in both places can queue a second message. After five minutes without a reply, the wait ends. Ctrl+C in Waitdeck removes its temporary command on normal exit.

Only linked text questions appear here. The link does not read history, start a second Claude, or handle tool dialogs. A receipt means the [Stop hook](https://code.claude.com/docs/en/hooks#stop-decision-control) wrote the answer. Check the original chat for what happened next. **Never repeat an uncertain reply.** Requires [Claude Code 2.1.163 or later](https://code.claude.com/docs/en/changelog) with personal skills and command hooks enabled. [Limits, privacy and cleanup](SECURITY.md#open-claude-code-chats).

### Resume an inactive CLI chat or reply in T3 · experimental

Filter by project, agent or search before pressing **Answer** or **A**. Status tabs only change the cards. If you copy part of a reply, the next round picks up the skipped questions and their drafts. “Copied” only means the reply reached the clipboard.

Try `node bin/waitdeck.js --demo`, choose **All threads** and filter by `tide-api`. Answer Claude Code's three questions about rate limits and Codex's question about the weekly report. Nothing is sent.

To **resume an inactive Claude Code or Codex CLI chat**, close that conversation in other windows first. In **the trusted directory where you started the chat**, run your local copy of Waitdeck.

```sh
node /path/to/waitdeck/bin/waitdeck.js --allow-replies --resume-here
```

`--allow-replies` alone enables T3 Code replies. To use **one window for multiple projects**, run the following from any folder. Choose a trusted directory. This includes all its subprojects. Repeat `--resume-tree` for separate directories.

```sh
node /path/to/waitdeck/bin/waitdeck.js --allow-replies --resume-tree "/path/to/projects" --interactive --port 0
```

- **Yes, start** starts work with one click. Replace `--interactive` with `--start-on-yes` to enable it. Check the project and the full message first. Waitdeck resumes the chat with Yes and the agent's usual tools. Respond to permission prompts in the terminal. Exit the chat to release the terminal.
- This button appears for a single yes/no question without notes or pending drafts. Type any conditions first. With a keyboard, **Y** focuses the button and **Enter** activates it.
- **Send** starts a restricted turn. Claude replies without tools and Codex uses a read-only sandbox. Any turn may use quota or incur charges.
- **Copy and open in terminal** opens the selected chat in the terminal running Waitdeck. Check the project and chat before pasting your reply into the chat. The native client manages its usual tools and permissions. Exit the chat to release the terminal. Only one chat can use it at a time.
- Omit both interactive modes to send replies only. When only copying is available, check the notice next to the question. Trusted folders control where you can reply. You can still see other projects.

While Claude Code or Codex responds, you can continue the round or go back to the board. Reloading the tab checks the pending receipt. **Request stop** asks the local background client to exit. A message may already have arrived and any work already done remains. At the 30-minute limit or when you see **Check delivery**, check the original chat before pasting anything. Control interactive clients in their own terminal.

Only recent CLI chats with an identifiable completed turn qualify. A compatible executable must be on PATH or in `~/.local/bin`. Windows supports native `.exe` files and the recognized npm package next to `claude.cmd` for Claude. Waitdeck runs the package executable or `cli.js` directly. Restart Waitdeck after a client update. Waitdeck cannot detect every open Codex window. An uncertain delivery blocks a second send to that turn even after restarting.

When Waitdeck cannot know the state of a session it says "unknown". It does not guess.

Where there is no way to answer from Waitdeck, it copies the finished reply for you to paste into the agent.

Questions and urgency come from rules, not from a model. That makes it free, private and instant, and sometimes wrong: it can miss a question or take a sentence for one. The whole answer is always one click away. If it misreads a sentence, open an issue with the sentence (change the names first).

## Decision guide

Choose **Guide** next to a map thread, in an expanded card or during a round. Check what Waitdeck observed, then set the scope, dependencies and risk. The guide suggests a next step, explains when it could be wrong and says what remains unknown. Handle permissions in the original app.

In the round, the guide sits below the reply. The original message stays visible while you edit the draft. Expand the delegation section to see who should do the work, with examples of models and effort settings when appropriate. Published API prices are for reference. Latency and quality require your own measurements. In the demo, open the map to practice eight fictional decisions.

Edit and copy the draft. The map can also open a T3 thread or copy a resume command when available. The inbox and round can put the draft in the reply editor for review. Sending still needs the applicable opt-in and a separate action.

The local catalog starts empty. Import a newer v2 JSON file in the guide to see paired measurements on this page. Export it to move it to another window. Evidence stays pending unless model ID, effort and harness match exactly.

## The map

**What still needs review?** Open `docs/preview/index.html` offline or start the demo. Choose **All threads → Map → orchard-shop → Payments → View evidence**. The reviewer asked for changes and the main thread edited the file again. **Earlier review** keeps the original result visible. The version covers edits recorded in the visible history (up to 12 turns per thread). Local changes outside those records are invisible to Waitdeck.

In **tide-api → Database**, choose **View evidence → Criterion and leads** to write an acceptance criterion and propose a lead for each deliverable. Reloading clears this private plan. The map attributes actual edits using recorded turns.

**Prepare review** opens an editable draft that you can copy. With option 6, send the draft to **New subagent** for editing and confirmation. To use it with a helper in the same T3 or Codex thread, supply the exact change and keep the `WD1-` line intact. The report must start with that reference, a space and `OK` or `CHANGES`, then describe the check and its result on the next line (at least 8 characters). Waitdeck shows a reported result when it can match the turn and version. Independence remains unverified. For Claude Code, incomplete records or overlapping edits, you can draft a read-only consultation. Neither draft sends anything or starts an agent.

![The map: projects, groups and threads as a tree on black, each branch in the colour of its state](docs/map.png)

The T3 inbox includes a project map. For a full tree in a separate window, the classic map shows your open threads by project and group, with one line about how each one ended. Each branch has the colour of its state, orange if it needs your permission, peach if it asks you, blue if it is working, green if it finished and you have not seen it, red if it was cut off. It updates by itself, with no agent running and no model reading anything.

It needs a copy on your computer, from the zip or from Git:

```sh
node bin/waitdeck-map.js open
```

A click on a T3 Code thread opens it. On a Claude Code or Codex session it copies the terminal command that takes you back to it.

Do not share the file `~/.waitdeck/map.html` nor the "Map" thread of T3 Code: they hold the key that lets the page read your thread titles on this computer. The map is an early version. It has been used with T3 Code only on Windows; on macOS and Linux it has only been through the automated tests.

<details>
<summary>Inside T3 Code, as one of its own threads</summary>

1. Run `npx -p github:hugooandreuu/waitdeck waitdeck-map install` (or `node bin/waitdeck-map.js install` from a clone). It copies the program to `~/.waitdeck/app`, turns it on and starts it when you sign in: a Startup file on Windows, a LaunchAgent on macOS, an autostart entry on a Linux desktop.
2. In T3 Code, go to Settings > Tools > MCP servers > Add server, and copy the three values `install` printed: name, command and arguments (one per line).
3. Start a thread called "Map", write "open the map" and pin it. You only do this once.

`uninstall` removes the program, its start at sign-in and the permission to resume. It keeps the port and the key, so that the "Map" thread works again if you reinstall; `uninstall --all` deletes those too. `status` says in its first line whether it is ready, and if not, what to do next. Run `install` on the computer where T3 Code's server runs, which has to be the one you look at it from. Installed with `npx` and have no clone? Write `npx -p github:hugooandreuu/waitdeck waitdeck-map` wherever this page says `node bin/waitdeck-map.js`.

**The Resume button.** A thread that was cut off or ran out of quota can be told to go on from the map. It is off until you run `node bin/waitdeck-map.js allow-resume`, it only exists for T3 Code threads, and it only sends "continue" (or "sigue") when you press it.

</details>

## Is there anything like it?

Several good tools show which agent is waiting, and some let you launch and control them. The closest one to the round is [Inbox](https://github.com/petekp/inbox), which also looks for unanswered questions: it runs as a plugin inside the agent and uses a model to read each answer. Waitdeck reads from outside, with rules, and puts all your agents in the same round. If you want better detection and don't mind the calls to a model, try Inbox.

## Privacy

Waitdeck has no account or telemetry. The command-line tool reads locally. The web client queries the T3 you choose. When you send a reply or resume a thread from the map, your agent can contact its provider. Details in [SECURITY.md](SECURITY.md).

## Contribute

`npm test` runs everything. To add another agent, write one file in `src/adapters/` that follows [the contract](docs/CONTRACT.md). [CONTRIBUTING.md](CONTRIBUTING.md) has the details, and [CHANGELOG.md](CHANGELOG.md) what has changed.

If Waitdeck saves you a trip through your chats, a star helps other people find it.

Waitdeck is an independent project. It is not affiliated with T3 Code, Anthropic or OpenAI. MIT licence.
