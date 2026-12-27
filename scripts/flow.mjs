#!/usr/bin/env node
// The workflow, as commands: start, check, finish, log. One file, no dependencies, any git repository.
// State lives inside .git: nothing to ignore, nothing to commit.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const HELP = `node flow.mjs start "what done looks like" [--test "npm test"] [--measure "command"] [--runs 3]
                                        [--fix] [--minutes 60] [--tokens 200k]
node flow.mjs check                     look at the change so far
node flow.mjs finish [--by "who wrote it"] [--review "who"] [--used 80k] [--because "reason"] [--agents "2 calls, 40k tokens"]
node flow.mjs delegate --calls 25 --separable [--running 0] [--quota "claude-week=60"] [--reserve 20]
node flow.mjs pilot start --quota "claude-week=60,codex-week=40" [--hours 24] [--reserve 20]
node flow.mjs pilot check --quota "..."   exit 1 means pause
node flow.mjs pilot intervention "text"   or: pilot error "text"
node flow.mjs pilot end --quota "..."
node flow.mjs pilot                       report
node flow.mjs log                       finished tasks in this repository
node flow.mjs drop                      forget the open task; files stay as they are`;

const { values: o, positionals: [command, goal, detail] } = parseArgs({ allowPositionals: true, options: {
  test: { type: 'string' }, measure: { type: 'string' }, runs: { type: 'string', default: '3' },
  review: { type: 'string' }, because: { type: 'string' }, agents: { type: 'string' },
  fix: { type: 'boolean' }, by: { type: 'string' }, minutes: { type: 'string' }, tokens: { type: 'string' }, used: { type: 'string' },
  calls: { type: 'string' }, separable: { type: 'boolean' }, running: { type: 'string', default: '0' },
  quota: { type: 'string' }, reserve: { type: 'string' }, hours: { type: 'string', default: '24' },
} });

const git = (...a) => execFileSync('git', ['-c', 'core.quotePath=false', ...a], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
const stop = (message) => { console.error(message); process.exit(1); };
let top;
try { top = git('rev-parse', '--show-toplevel').trim(); } catch { stop('Not a git repository.'); }
const own = join(resolve(git('rev-parse', '--git-dir').trim()), 'flow');
const shared = join(resolve(git('rev-parse', '--git-common-dir').trim()), 'flow');
process.chdir(top);
const stateFile = join(own, 'task.json'), journal = join(shared, 'journal.jsonl');

const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
const lines = (text) => text.split('\n').filter(Boolean);
const pilotFile = join(shared, 'pilot.jsonl');
const records = (f) => lines(read(f)).map((l) => JSON.parse(l));
function amount(text, name) {
  if (text === undefined) return null;
  const m = /^(\d+(?:\.\d+)?)([km]?)$/i.exec(text.trim());
  if (!m) stop(`${name} must be a number such as 90, 80k or 1.5m.`);
  return Number(m[1]) * ({ k: 1e3, m: 1e6 }[m[2].toLowerCase()] ?? 1);
}
// Quota is what is LEFT, in percent, as read from the provider: "claude-week=60,codex-week=40".
function quotas(text) {
  if (!text) return null;
  return Object.fromEntries(text.split(',').map((part) => {
    const [name, value] = part.split('=').map((x) => x.trim()), n = Number(value);
    if (!name || !value || !(n >= 0 && n <= 100)) stop('--quota looks like "claude-week=60,codex-week=40" (percent left).');
    return [name, n];
  }));
}
// The part of each quota kept for studies. 20 % unless the pilot or --reserve says otherwise.
function low(quota, active) {
  const reserve = o.reserve !== undefined ? amount(o.reserve, '--reserve') : active?.reserve ?? 20;
  return Object.entries(quota ?? {}).filter(([, left]) => left <= reserve).map(([name, left]) => `${name} ${left} % (reserve ${reserve} %)`);
}
// The last pilot: its start, what happened, and its end if there is one.
function pilot() {
  const all = records(pilotFile), from = all.findLastIndex((r) => r.kind === 'start');
  if (from < 0) return null;
  const rest = all.slice(from + 1);
  return { ...all[from], events: rest.filter((r) => r.kind !== 'end'), end: rest.find((r) => r.kind === 'end') ?? null };
}
function open({ pauseOnExpiry = false } = {}) {
  const p = pilot();
  if (!p || p.end) return null;
  if (Date.now() < p.at + p.hours * 3_600_000) return p;
  if (pauseOnExpiry) stop(`PAUSE: the ${p.hours} h of the pilot are over. End it: pilot end --quota "..."`);
  return null;
}
function record(entry) { mkdirSync(shared, { recursive: true }); appendFileSync(pilotFile, `${JSON.stringify({ at: Date.now(), ...entry })}\n`); }
const hash = (f) => createHash('sha256').update(read(f)).digest('hex');
const shown = (list) => list.slice(0, 5).join(', ') + (list.length > 5 ? ` and ${list.length - 5} more` : '');
const dirty = () => [...new Set([...lines(git('diff', '--name-only', 'HEAD')), ...lines(git('ls-files', '--others', '--exclude-standard'))])];

function run(cmd, visible) {
  const t = performance.now();
  const r = spawnSync(cmd, { shell: true, windowsHide: true, stdio: visible ? 'inherit' : 'ignore' });
  return { ok: r.status === 0, seconds: Math.round((performance.now() - t) / 10) / 100 };
}
function measure(cmd, runs) {
  const all = Array.from({ length: runs }, () => run(cmd, false));
  if (all.some((r) => !r.ok)) stop(`The measured command fails: ${cmd}`);
  return all.map((r) => r.seconds).sort((a, b) => a - b);
}
// Faster or slower only if the gap is clearly larger than the noise: 5 %, 0.1 s and the spread itself.
function compare(before, after) {
  const middle = (xs) => xs[Math.floor(xs.length / 2)], spread = (xs) => xs.at(-1) - xs[0];
  const gap = middle(before) - middle(after), noise = Math.max(0.1, middle(before) * 0.05, spread(before), spread(after));
  if (Math.abs(gap) <= noise) return 'no difference beyond the variation';
  return gap > 0 ? 'faster' : 'slower';
}
const range = (xs) => `${xs[Math.floor(xs.length / 2)]} s (${xs[0]}-${xs.at(-1)}, ${xs.length} runs)`;

const TEST_FILE = /(^|\/)(tests?|__tests__|spec)\/|[._-](test|spec)\.\w+$|(^|\/)test_\w+\.py$/i;
const TEST_CASE = /^\s*(?:(?:await\s+)?(?:test|it|t\.test)(?:\.\w+)?\s*\(|(?:async\s+)?def test_)/;
const OFF = /\b(?:test|it|describe|suite|t)\s*\.\s*(?:skip|only|todo)\s*\(|@pytest\.mark\.(?:skip|xfail)/;
const OFF_OPTION = /\b(?:skip|only|todo)\s*:(?!\s*false\s*[,}])/;
const JS_TEXT = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/g;
const WAITS = /\b(?:sleep|setTimeout|waitForTimeout)\s*\(|\btimeout\s*[:=]\s*\d|\bretr(?:y|ies)\s*[:=]\s*[1-9]/i;
const RISKY_PATH = /auth|login|permission|secret|token|password|payment|billing|invoice|migrat|\.sql$|install|daemon|\.github\/workflows|dockerfile/i;
const RISKY_CODE = /\b(?:exec|execFile|spawn|execSync|execFileSync|spawnSync|eval)\s*\(|\bDROP TABLE|\bDELETE FROM|dangerously|rmSync\s*\(|shell\s*[:=]\s*true/i;

// Everything since the start, committed or not, minus files that were already changed by someone else.
function change(task) {
  const untouched = (f) => task.dirty[f] !== undefined && task.dirty[f] === hash(f);
  const files = new Map();
  let file, line = null;
  for (const l of git('diff', '--no-color', '--no-ext-diff', '--no-renames', '--unified=0', task.base).split('\n')) {
    if (l.startsWith('diff --git ')) {
      file = l.slice(l.lastIndexOf(' b/') + 3);
      line = null;
      files.set(file, { added: [], removed: [], addedAt: TEST_FILE.test(file) ? new Set() : null });
    } else if (l.startsWith('@@')) line = Number(l.match(/\+(\d+)/)[1]);
    else if (line !== null && l[0] === '+') {
      files.get(file).addedAt?.add(line);
      files.get(file).added.push(l.slice(1));
      line++;
    } else if (line !== null && l[0] === '-') files.get(file).removed.push(l.slice(1));
    else if (line !== null && l[0] === ' ') line++;
  }
  for (const f of lines(git('ls-files', '--others', '--exclude-standard'))) files.set(f, { added: lines(read(f)), removed: [] });
  return [...files].filter(([f]) => !untouched(f)).map(([f, d]) => ({ file: f, ...d }));
}

// Only inspect options passed to a test. Callback data can have its own skip field.
function disabledOptions(code) {
  const disabled = new Set();
  let line = 1, pos = 0;
  for (const match of code.matchAll(/\b(?:test|it|describe|suite)\s*\((?:[^,;(){}]*,)?\s*\{[^{}]*\}/g)) {
    if (!OFF_OPTION.test(match[0])) continue;
    for (; pos < match.index; pos++) if (code[pos] === '\n') line++;
    disabled.add(line);
    for (const c of match[0]) if (c === '\n') disabled.add(++line);
    pos += match[0].length;
  }
  return disabled;
}

// A changed assertion is evidence to inspect, not proof the old code failed.
function testChanges({ file, added, addedAt }) {
  if (!added.length) return {};
  const python = /\.py$/i.test(file);
  if (!python && !/\.[cm]?[jt]sx?$/i.test(file)) return { off: added.some((l) => OFF.test(l)) };
  // Preserve line numbers and quoted option names while hiding examples in strings and comments.
  const code = python ? read(file) : read(file).replace(JS_TEXT, (s) =>
    /^['"](?:skip|only|todo)['"]$/.test(s) ? s.slice(1, -1) : s.replace(/[^\n]+/g, ' '));
  const disabled = disabledOptions(code);
  const assertion = python ? /^\s*(?:assert\s|self\.assert\w+\s*\()/ :
    /(?:^|=>|[;{])\s*(?:await\s+)?(?:(?:t\.)?assert(?:\.\w+)*|expect)\s*\(/;
  let active = false, check = false;
  for (const [i, line] of code.split('\n').entries()) {
    if (TEST_CASE.test(line)) active = true;
    const off = disabled.has(i + 1) || OFF.test(line);
    if (off) active = false;
    if (addedAt && !addedAt.has(i + 1)) continue;
    if (off) return { off: true };
    if (active && assertion.test(line)) check = true;
  }
  return { check };
}

function inspect(task) {
  const files = change(task), blocks = [], notes = [];
  const added = files.reduce((n, f) => n + f.added.length, 0), removed = files.reduce((n, f) => n + f.removed.length, 0);
  const tests = files.filter((f) => TEST_FILE.test(f.file)), code = files.filter((f) => !TEST_FILE.test(f.file) && !/\.(md|txt)$/i.test(f.file));
  const count = (key) => tests.reduce((n, f) => n + f[key].filter((l) => TEST_CASE.test(l)).length, 0);
  const fewer = count('removed') - count('added');
  if (fewer > 0) blocks.push(`${fewer} fewer test(s) than at the start`);
  const evidence = tests.map((f) => ({ file: f.file, ...testChanges(f) }));
  const off = evidence.filter((f) => f.off).map((f) => f.file);
  if (off.length) blocks.push(`tests skipped or isolated in ${shown(off)}`);
  const waits = files.filter((f) => !/\.(md|txt)$/i.test(f.file) && f.added.some((l) => WAITS.test(l))).map((f) => f.file);
  if (waits.length) notes.push(`waits, time limits or retries added in ${shown(waits)}`);
  for (const { file } of files.filter((f) => /(^|\/)package\.json$/.test(f.file))) {
    const names = (text) => { try { const p = JSON.parse(text); return Object.keys({ ...p.dependencies, ...p.devDependencies }); } catch { return []; } };
    let before = [];
    try { before = names(git('show', `${task.base}:${file}`)); } catch { /* new file */ }
    const fresh = names(read(file)).filter((n) => !before.includes(n));
    if (fresh.length) notes.push(`new dependencies: ${shown(fresh)}`);
  }
  if (code.length && !tests.length) notes.push('code changed and no test did');
  if (added > 400) notes.push(`${added} lines added: can it be split or made smaller?`);
  if (task.fix && !evidence.some((f) => f.check)) blocks.push('a fix with no regression test assertion');
  if (task.fix && !task.test?.trim()) blocks.push('a fix with no test command');
  const spent = (Date.now() - task.at) / 60_000;
  if (task.minutes != null && spent > task.minutes) blocks.push(`over the time budget: ${Math.round(spent)} of ${task.minutes} min`);
  const used = amount(o.used, '--used');
  if (task.tokens != null && used === null) notes.push('token budget not checked: pass --used');
  if (task.tokens != null && used > task.tokens) blocks.push(`over the token budget: ${used} of ${task.tokens}`);
  if (files.some((f) => !/\.(md|txt)$/i.test(f.file)) && /opus|carbon|\bsol\b/i.test(o.by ?? '')) blocks.push(`${o.by} does not write code here unless the person asked for it`);
  const risky = code.filter((f) => RISKY_PATH.test(f.file) || f.added.some((l) => RISKY_CODE.test(l))).map((f) => f.file);
  return { files: files.length, added, removed, blocks, notes, risky };
}
function report(c) {
  console.log(`Change: ${c.files} file(s), +${c.added} -${c.removed}`);
  for (const b of c.blocks) console.log(`  STOP    ${b}`);
  for (const n of c.notes) console.log(`  look    ${n}`);
  if (c.risky.length) console.log(`  review  needs independent review: ${shown(c.risky)}`);
  if (!c.blocks.length && !c.notes.length && !c.risky.length) console.log('  nothing to flag; reread the diff');
}

const task = existsSync(stateFile) ? JSON.parse(read(stateFile)) : null;
if (['check', 'finish', 'drop'].includes(command) && !task) stop('No open task here. Begin with: start "what done looks like"');

if (command === 'start') {
  if (!goal) stop(HELP);
  open({ pauseOnExpiry: true });
  if (task) stop(`Already open: ${task.goal}\nUse finish or drop.`);
  const runs = Number(o.runs);
  if (!Number.isInteger(runs) || runs < 1) stop('--runs must be a whole number, 1 or more.');
  const foreign = dirty(), branch = git('branch', '--show-current').trim() || '(no branch)';
  const test = o.test ?? (/"test"\s*:/.test(read('package.json')) ? 'npm test' : null);
  const next = { goal, branch, fix: o.fix ?? false, minutes: amount(o.minutes, '--minutes'), tokens: amount(o.tokens, '--tokens'), failures: 0, base: git('rev-parse', 'HEAD').trim(), at: Date.now(), test, dirty: Object.fromEntries(foreign.map((f) => [f, hash(f)])) };
  console.log(`Folder: ${top}\nBranch: ${branch}`);
  if (/^(main|master)$/.test(branch)) console.log('  look    this is the main branch; use a separate one unless the project says otherwise');
  if (foreign.length) console.log(`  look    already changed, not yours: ${shown(foreign)}`);
  if (!test) console.log('  look    no test command; pass --test');
  if (o.measure) { next.measure = { cmd: o.measure, runs, before: measure(o.measure, runs) }; console.log(`Before: ${range(next.measure.before)}`); }
  mkdirSync(own, { recursive: true });
  writeFileSync(stateFile, JSON.stringify(next));
  console.log(`Done means: ${goal}`);
} else if (command === 'check') {
  const c = inspect(task);
  report(c);
  if (c.blocks.length) process.exitCode = 1;
} else if (command === 'finish') {
  o.because = o.because?.trim() || null;
  if (task.failures >= 2 && !o.because) stop('Two rounds have failed. Change the approach or hand it over; to try again say why with --because "reason".');
  const review = o.review?.trim() || null;
  if (review && review.toLowerCase() === o.by?.trim().toLowerCase()) stop('Whoever wrote it cannot be the independent review.');
  const c = inspect(task);
  report(c);
  if (c.blocks.length && !o.because) stop('Fix it, or explain it with --because "reason".');
  const same = () => { try { return JSON.parse(read(stateFile)).at === task.at; } catch { return false; } };
  const moved = 'The task was dropped or replaced while this ran. Nothing recorded.';
  let test = null;
  if (task.test) {
    test = run(task.test, true);
    if (!same()) stop(moved);
    if (!test.ok) {
      writeFileSync(stateFile, JSON.stringify({ ...task, failures: (task.failures ?? 0) + 1 }));
      if (open()) record({ kind: 'error', text: `tests failed: ${task.goal}` });
      stop(`\nTests fail (${task.test}). The task stays open.`);
    }
  }
  const after = task.measure && measure(task.measure.cmd, task.measure.runs);
  const verdict = after && compare(task.measure.before, after);
  if (!same()) stop(moved);
  // 6: time that ran out during the tests is told, not stopped: the work is done and checked.
  if (task.minutes != null && (Date.now() - task.at) / 60_000 > task.minutes && !c.blocks.some((b) => b.startsWith('over the time'))) c.notes.push('over the time budget by the end of the tests');
  const entry = { goal: task.goal, branch: task.branch, finished: new Date().toISOString(), minutes: Math.round((Date.now() - task.at) / 6000) / 10,
    files: c.files, added: c.added, removed: c.removed, test: task.test, testSeconds: test?.seconds ?? null, before: task.measure?.before ?? null, after: after ?? null, verdict: verdict ?? null,
    notes: [...c.blocks, ...c.notes], because: o.because ?? null, risky: c.risky, review, agents: o.agents ?? null, by: o.by ?? null, tokens: amount(o.used, '--used'), failures: task.failures ?? 0 };
  mkdirSync(shared, { recursive: true });
  appendFileSync(journal, `${JSON.stringify(entry)}\n`);
  unlinkSync(stateFile);
  console.log(['', `Result: ${task.goal}`, `Tests: ${test ? `${task.test} passed in ${test.seconds} s` : 'NOT RUN'}`,
    after && `Before -> after: ${range(task.measure.before)} -> ${range(after)}: ${verdict}`,
    `Change: ${c.files} file(s), +${c.added} -${c.removed}, ${entry.minutes} min`,
    entry.notes.length && `Flagged: ${entry.notes.join('; ')}${o.because ? ` (${o.because})` : ''}`,
    c.risky.length && `Independent review: ${review ?? `PENDING (${shown(c.risky)})`}`,
    o.agents && `Agents: ${o.agents}`,
    'Not checked / left to the person: write it here'].filter(Boolean).join('\n'));
} else if (command === 'log') {
  for (const e of lines(read(journal)).map((l) => JSON.parse(l))) console.log(`${e.finished.slice(0, 10)}  ${e.minutes} min  +${e.added} -${e.removed}  ${e.goal}${e.verdict ? `  [${e.verdict}]` : ''}${e.risky.length && !e.review ? '  [review pending]' : ''}`);
} else if (command === 'delegate') {
  // One agent is the default. Measured on small tasks: delegating was 2.6x the cost and 2.9x the time, for the same result.
  const calls = amount(o.calls, '--calls'), running = amount(o.running, '--running'), short = low(quotas(o.quota), open({ pauseOnExpiry: true }));
  const no = [calls === null && 'say how many tool calls it needs (--calls)', calls !== null && calls <= 10 && 'small task (10 calls or fewer): do it yourself',
    !o.separable && 'not separable (--separable): the steps depend on each other', running >= 2 && 'two subagents are already running',
    short.length && `quota at the reserve: ${short.join(', ')}`].filter(Boolean);
  if (no.length) stop(`NO\n  ${no.join('\n  ')}`);
  console.log('YES, one subagent. It is not measured that this pays off on large work: note calls, tokens and minutes in --agents.');
} else if (command === 'pilot') {
  const quota = quotas(o.quota);
  if (goal === 'start') {
    if (open({ pauseOnExpiry: true })) stop('A pilot is already open. End it first: pilot end --quota "..."');
    if (!quota) stop('Read the quota first and pass it with --quota.');
    const hours = amount(o.hours, '--hours'), reserve = o.reserve === undefined ? 20 : amount(o.reserve, '--reserve');
    record({ kind: 'start', hours, reserve, quota });
    console.log(`Pilot open for ${hours} h, keeping ${reserve} % of each quota for studies.`);
  } else if (goal === 'check') {
    if (!quota) stop('Pass the quota you just read with --quota.');
    const active = open({ pauseOnExpiry: true });
    if (!active) stop('No open pilot.');
    const short = low(quota, active);
    if (short.length) stop(`PAUSE: ${short.join(', ')}. Save the state, say when it resets and stop.`);
    console.log('Carry on.');
  } else if (goal === 'intervention' || goal === 'error') {
    if (!open() || !detail) stop(open() ? 'Say what happened.' : 'No open pilot.');
    record({ kind: goal, text: detail });
    console.log('Noted.');
  } else if (goal === 'end') {
    if (!pilot() || pilot().end) stop('No open pilot.');
    record({ kind: 'end', quota });
    console.log('Pilot closed. See: pilot');
  } else if (!goal) {
    const p = pilot();
    if (!p) stop('No pilot yet.');
    const until = Math.min(p.end?.at ?? Date.now(), p.at + p.hours * 3_600_000);
    const done = records(journal).filter((e) => { const t = Date.parse(e.finished); return t >= p.at && t <= until; });
    const of = (kind) => p.events.filter((e) => e.kind === kind);
    const minutes = done.reduce((n, e) => n + e.minutes, 0), tokens = done.reduce((n, e) => n + (e.tokens ?? 0), 0);
    console.log([`Pilot: ${new Date(p.at).toISOString()}, ${Math.round((until - p.at) / 360_000) / 10} of ${p.hours} h, ${p.end ? 'closed' : open() ? 'open' : 'time over, not ended'}`,
      `Tasks closed: ${done.length} (${Math.round(minutes * 10) / 10} min of work, ${tokens || 'no'} tokens declared, ${done.filter((e) => e.risky.length && !e.review).length} waiting for review)`,
      ...done.map((e) => `  - ${e.goal}`),
      `Interventions: ${of('intervention').length}`, ...of('intervention').map((e) => `  - ${e.text}`),
      `Errors: ${of('error').length}`, ...of('error').map((e) => `  - ${e.text}`),
      ...Object.entries(p.quota).map(([k, v]) => `Quota ${k}: ${v} % -> ${p.end?.quota?.[k] === undefined ? 'not read' : `${p.end.quota[k]} %`}`)].join('\n'));
  } else stop(HELP);
} else if (command === 'drop') {
  if (open()) record({ kind: 'error', text: `dropped: ${task.goal}` });
  unlinkSync(stateFile);
  console.log(`Dropped: ${task.goal}`);
} else stop(HELP);
