# Security

Waitdeck reads the conversations you have with your coding agents, so it is built to keep them on your computer.

- Waitdeck listens on `127.0.0.1` only. It has no telemetry or update check. Agent programs can contact their providers using their existing accounts, settings and quota.
- Every start creates a new random key. Reading the data needs it, not just writing. Requests that come from another website or under another host name are refused.
- It is read-only by default. With `--allow-replies` the page can send the text you type to agents that accept it. It never approves permissions for you and never sends anything by itself. It looks at the session again right before sending, and stops if it has moved on. T3 Code's command takes a thread and a text, not the message it answers, so if the agent writes in the instant between that look and the sending, the reply lands under the new message. When it answers an interrupted T3 thread it also leaves a digest of that turn, never the text, in `~/.waitdeck/map-sent/`, so that the map does not send to it a second time.
- It opens the agents' databases in read-only mode. It does not read credentials, tokens or `.env` files. To know your language it opens the settings of T3 Code and Claude Code (`client-settings.json`, `settings.json`) on this computer and uses only their `language` field. Nothing else in them is kept, shown or given to the page.
- It shows the name of the file or tool an agent is using, never the command it runs, because commands can carry secrets. What an agent writes in its answers is shown as it is.
- It has no runtime dependencies.

Experimental CLI replies

- Adding `--resume-here` to `--allow-replies` permits requests with the page key to start a turn in eligible local CLI chats. Use a trusted folder, PATH, agent installation and agent configuration. The confirmation dialog is a UI safeguard. Anyone with the key can call the local API.
- Close the original chat in other windows before replying. A completed log entry cannot prove exclusive ownership. Another client can still write between the checks and the send. Waitdeck does not inject input into a running terminal or answer permission prompts.
- Claude Code must report a valid list of active sessions without this ID. Print mode skips the workspace trust prompt. Waitdeck requests safe mode, no tools, no slash commands and no extra MCP configuration. It checks the session ID on the result, after sending. Managed policies may still apply.
- Codex runs a local app server over stdio. Waitdeck checks the resumed thread, path, directory, sandbox and last completed turn before passing the reply. A read-only shell sandbox does not isolate a provider, its hooks or external integrations.
- Replies travel through stdin. The native tools may save them in their own history. Waitdeck writes a digest of the session and turn under `~/.waitdeck/map-sent/`. An interrupted send can leave that turn blocked. Check the original conversation before continuing there. Removing those marks also removes duplicate protection.

The decision guide runs in the page. It uses closed choices and observed flags. It never inserts titles or agent messages in the draft. A changed revision disables draft actions. Passing a draft to the inbox or round uses the existing reply editor and its session storage. A guide draft on a T3 card also asks for confirmation at send time. Links to the public guides open only on request, without a referrer. Catalog import reads a user-selected JSON file into memory on this page. Export contains only validated catalog fields. The file's provenance is self-declared.

The map (`waitdeck-map`) is a separate program and differs in this:

- Its key is kept in `~/.waitdeck/map.json`, because the page inside T3 Code has to work after a restart. The page carries that key, so the "Map" thread of T3 Code and the file `~/.waitdeck/map.html` should not be shared. `waitdeck-map uninstall` keeps the key, so that the thread works again if you reinstall; `uninstall --all` deletes the key and that file.
- It gives the page titles, project and group names, and one line for each thread. That line is a short piece, copied as it is, of the last thing you asked or the agent answered or asked, so it can show whatever is written there or in a title, a folder's path or a command included. It gives nothing else of the conversation. The guide also receives a revision digest, harness, validated model ID and effort when known, activity counts, quota flags and opaque collision identifiers. These identifiers can correlate edits to the same file. They contain no literal path. Mutes are local to the page origin, or the document if storage is unavailable. The map has no route for submitting draft text.
- It also shows the names you gave to your accounts in T3 Code, read from `~/.t3/userdata/settings.json`, to say which one is out of quota. If you named one with an email address, that is what it shows.
- Each thread links to `https://app.t3.codes`, with the identifiers of your T3 Code environment and of the thread in the address. Inside T3 Code the app opens the thread itself. If you open `map.html` in a browser and press a thread, the browser goes to that website and it gets those identifiers. Nothing is asked there until you press.
- It only reads until you run `waitdeck-map allow-resume`. After that, the "Resume" button sends one fixed word to a T3 Code thread, only when you press it. It cannot send any other text.
- `install` adds one file that starts the service when you sign in: in your Startup folder on Windows, in `~/Library/LaunchAgents` on macOS, in `~/.config/autostart` on Linux. `uninstall` removes it, and also takes back the permission to resume. They tell their own files by what is written in them, and leave anything else where it is. That avoids accidents; it does not prove who wrote a file, so one made on purpose to look like theirs is taken for theirs.
- `status` and `install` read T3 Code's `~/.t3/userdata/settings.json` to tell whether the connector is already there. They look only at the MCP servers in it, change nothing and print nothing from it.
- The key never travels. The page signs each request with it, and each signature is good once, for that request only and for 30 seconds. The service signs its answers, and the page ignores one that is not signed. So if the service is off and a program of another user of the same computer takes the port, it gets neither the key nor your threads, and cannot show you invented ones. It does see that the map asks, how often, and, if you press "Resume", the identifier of that thread.
- The first versions did send the key. The first time a newer service starts, it changes that key, so a map left open from before stops working and has to be opened again.

What it does not protect you from: another program running under your own user can already read the same files Waitdeck reads.

To report a vulnerability, use "Report a vulnerability" in the Security tab of the repository. Please do not open a public issue.
