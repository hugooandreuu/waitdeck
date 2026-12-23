# Security

Waitdeck reads the conversations you have with your coding agents, so it is built to keep them on your computer.

- It listens on `127.0.0.1` only and makes no requests to the internet. There is no telemetry and no update check.
- Every start creates a new random key. Reading the data needs it, not just writing. Requests that come from another website or under another host name are refused.
- It is read-only by default. With `--allow-replies` the page can send the text you type to agents that accept it. It never approves permissions for you and never sends anything by itself.
- It opens the agents' databases in read-only mode. It does not read credentials, tokens or `.env` files.
- It shows the name of the file or tool an agent is using, never the command it runs, because commands can carry secrets. What an agent writes in its answers is shown as it is.
- It has no runtime dependencies.

What it does not protect you from: another program running under your own user can already read the same files Waitdeck reads.

To report a vulnerability, use "Report a vulnerability" in the Security tab of the repository. Please do not open a public issue.
