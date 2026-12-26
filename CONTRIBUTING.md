# Contributing

Issues and pull requests are welcome, in English or Spanish.

## Report something

- **It misread an answer.** The most useful report there is. Open an issue with the sentence, what Waitdeck did with it and what it should have done. Change the names first: an issue is public.
- **It broke.** Say your system, your Node version, which agent and its version, and what you saw. Never paste `~/.waitdeck/map.json`, `map.html` or a whole conversation.
- **A security problem.** Not in an issue: see [SECURITY.md](SECURITY.md).

## Change something

You need Node 22.15 or newer. There is nothing to install.

```sh
node bin/waitdeck.js --demo   # invented sessions, to try the interface
npm test                      # everything, under a minute
npm run build:preview         # after touching ui/, so that the public demo matches
```

Before you open a pull request:

- Read [docs/CONTRACT.md](docs/CONTRACT.md): what each piece gives to the others.
- No runtime dependencies. Everything visible goes in English and in Spanish, in `ui/i18n.js`, and in the other languages, in `ui/lang/`. `npm test` says which words are missing.
- When something is not known, say "unknown". Never guess a state.
- Nothing is sent to an agent without the person pressing send.
- A fix comes with the test that fails without it. Tests use invented data and temporary folders, never your own sessions.

## Add an agent

One file in `src/adapters/` with `detect`, `list` and, if there is an official way, `send`. Add it to `src/adapters/index.js` and write its tests next to the others.

## Correct or add a language

Nobody who speaks them from birth has read the languages in `ui/lang/` yet, so a correction of one sentence is a good first pull request. Each language is two files: `<code>.js` for the round, the cards and the public page, and `<code>.map.js` for the map. A new one also needs its name in `names` and `spoken`, at the end of `ui/i18n.js`, and two entries in `ui/reply.js`: its Yes, No and Done in `WORDS`, and in `OTHER` the small words it does not share with English or Spanish, or its letters if it has another alphabet. Then run `npm run build:preview`.

## Tests on GitHub

Windows and Linux run on every pull request and on `main`; for a branch without a pull request, run `test` by hand. macOS runs by hand (`test-mac`) before each release, because there is not always a machine free.
