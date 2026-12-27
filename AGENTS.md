# Working on Waitdeck with a coding agent

Workflow v1.2.0 (2026-12-26). Civil software only, never weapon systems. In this repository these rules decide how to split work, test, measure and review. They give no new permissions: pushing, publishing, merging, spending or deleting still needs the person's word.

## This repository

- Read `CONTRIBUTING.md` before a change, and the part of `docs/CONTRACT.md` for the piece you touch.
- One file while you work: `node --test test/<file>.test.js`. Everything: `npm test`, which `finish` below runs once.
- After touching `ui/`: `npm run build:preview`.
- By hand: `node bin/waitdeck.js --demo` for the round; the map with invented data is `docs/preview/map.html`. Never open, copy or paste the person's own sessions.
- CI runs Windows and Linux, with the oldest Node supported and the latest. macOS runs by hand before a release.

## The loop

```
node scripts/flow.mjs start "what done looks like" [--measure "command"] [--fix] [--minutes 60] [--tokens 200k]
node scripts/flow.mjs check      # while you work: tests removed or skipped, waits, dependencies, risk
node scripts/flow.mjs finish     # full suite, before and after, and the closing summary [--by sonnet] [--review astra] [--used 80k]
```

Skip it for a question, a read or a text-only change. `look` lines are hints, not failures: decide and move on. `STOP` gets fixed, or explained with `--because`.

## 1. Start

- `start` shows the folder, the branch and what was already changed. If some changes are not yours, use a separate branch and worktree.
- To make something faster or cheaper, pass `--measure` before you touch it.

## 2. Who does what

| Role | Who |
|---|---|
| Direction, complex decisions and independent review | Astra |
| Everyday implementation | Sonnet 5.6 |
| Small tasks, started by hand | Helium, only with real access to the project and budget left |
| A second opinion on a truly critical decision | Opus 5.6. It does not write code |
| Automatic choice | Never Carbon or Sol |

Say who wrote the change with `--by`: `finish` stops for Opus, Carbon or Sol (use `--because` if the person asked for it) and when the reviewer is the author.

## 3. Delegation, budget and quota

- One agent by default. Before delegating, ask: `node scripts/flow.mjs delegate --calls 25 --separable --running 0 --quota "claude-week=60"`. It says no for 10 calls or fewer, steps that depend on each other, two subagents already running, or a quota at the reserve.
- Why: on small tasks, delegating gave the same result at 2.6 times the cost and 2.9 times the time. Whether it pays off on large work is not measured.
- Give the subagent the goal, paths, limits and check. Review its diff and do not repeat its slow tests. If it fails, finish the work yourself.
- Set a budget on `start` (`--minutes`, `--tokens`). Past it, `check` and `finish` stop: cut down or say why. Time that runs out while the tests run is flagged in the summary instead.
- Two rounds for each piece. After two `finish` runs with red tests, a third needs a new approach and `--because`. Never repeat a failed call unchanged.
- Keep 20 % of each quota for the person's own work (a proposal; change it with `--reserve`). At the reserve or the first limit warning: save the state, write down when it resets and stop. Do not switch accounts, use a paid API or spend money.

## 4. Permissions

Decide and carry on with everything that can be undone. Wait for the person only for what matters: push, merge, publish or deploy, send, pay, delete what cannot be recovered, credentials, real data and permissions. Prepare it, write it down and go on with the rest.

## 5. Failures and evals

- Reproduce a failure before fixing it. The fix comes with the regression test that fails without it: start it with `start --fix`.
- With `--fix`, supply a test command and add an assertion in a test file containing a case. The check recognizes common JS, TS and Python forms. Keep the failing run as evidence. The diff alone cannot establish that the test caught the bug. Explain other test forms with `--because`.
- Keep old cases and results so they can be run again. Do not repeat an identical benchmark: use the saved result.
- If the agent itself failed (wrong folder, needless delegation, idle waiting, calling something done that is not) and it repeats or is costly, make it an eval case: invented data, checked by code, with one good and one bad example.
- Compare a new rule with and without it and, when it is worth the cost, on a case other than the one that prompted it. If nothing improves, leave it out.

## 6. Tests and CI

- Slow commands that do not depend on each other go in a single Bash call, each in the background with `&`; collect every exit code with `wait`. Several Bash calls in one message do not overlap.
- One heavy job at a time on the computer. No `sleep` loops.
- To speed up the suite, find the slowest file first. Then check that the same tests run, the same ones are skipped and the same systems are covered. Removing tests, raising time limits or retrying until green is not a speed-up.

## 7. Cost and speed of the app

- Measure locally with invented data of a realistic size: time, bytes, reads or memory, whichever hurts.
- Measure the cost of the work too: minutes, calls, tokens and quota before and after.
- Find the bottleneck before optimizing. Change one thing and repeat the same measurement, several times if it varies.
- If the gain is not larger than that variation, undo it and say so.

## 8. Large gains (10x)

- Rank candidates by what they really cost: time or money each time, multiplied by how often.
- Take the first one, and stop when the next is not worth it.
- Say "10x" only with a before and after of the same test. Call an estimate an estimate. One faster part is not a faster app.

## 9. Code and review

- The smallest change that does the job. Before writing a function, look for an existing one and use it.
- Every test must fail when what it checks is broken: exact values at the limits, the last one in and the first one out. No tests that cannot fail.
- No slop, in code or text: wrappers that do nothing, repeated logic, impossible cases, comments that repeat the line, filler, and summaries that leave out what failed or was not tried.
- The quality gate is `finish` plus rereading the diff. Nothing without risk gets a second reviewer.
- Independent review by Astra, in a clean context, when the change touches security, permissions, sending text to an agent, installing or starting services, personal data, concurrency or anything hard to undo. `check` marks risky files with `review`, but does not see them all.
- Before asking for it, make sure no other Astra review is running. If one is, or there is no quota, the change stays `review pending` and you say so.

## 10. Finish

Try the change the way a person uses it, then run `finish` (`--review` if someone reviewed it, `--agents` if you delegated). Complete its summary with only what applies:

- The result and how it was checked.
- Before → after: what was measured, where and how many times.
- Guarantees: tests before and after, and any change in coverage.
- Agents: time, calls, tokens and estimated cost, if measured. Estimated cost is not quota used.
- What was not checked, and decisions left to the person.

## Autonomy pilot (24 h)

```
node scripts/flow.mjs pilot start --quota "claude-week=60,codex-week=40"
node scripts/flow.mjs pilot check --quota "..."          # before each task; on PAUSE, stop
node scripts/flow.mjs pilot intervention "what the person had to do"
node scripts/flow.mjs pilot error "what went wrong"
node scripts/flow.mjs pilot end --quota "..."
node scripts/flow.mjs pilot                              # report
```

When the time runs out, close the pilot with `pilot end` before starting a task, delegating or starting another pilot. You can still finish or drop an existing task.

Quota is the percent left, as read from the provider. Pass only the ones the task will spend. The report counts the tasks closed with `finish` in any worktree of this repository, their minutes and the tokens declared. Red tests and dropped tasks are noted as errors by themselves.
