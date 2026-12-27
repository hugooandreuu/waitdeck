import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, test } from 'node:test';

const exec = promisify(execFile);

const FLOW = process.env.FLOW_SCRIPT ?? fileURLToPath(new URL('../scripts/flow.mjs', import.meta.url));

async function repo(t, prefix = 'flow-', inherited = process.env) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  // A hook can point even a fresh git init or a nested flow command at the caller's repository.
  const env = Object.fromEntries(Object.entries(inherited).filter(([key]) => !/^GIT_/i.test(key)));
  env.GIT_CONFIG_GLOBAL = join(dir, '.git', 'fixture-global-config');
  env.GIT_CONFIG_NOSYSTEM = '1';
  const options = { cwd: dir, env, windowsHide: true };
  const git = (...a) => exec('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...a], options);
  const put = (f, text) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); };
  const flow = (...a) => exec(process.execPath, [FLOW, ...a], options).then((r) => ({ code: 0, out: r.stdout + r.stderr }), (e) => ({ code: e.code, out: e.stdout + e.stderr }));
  put('src/a.js', 'export const a = 1;\n');
  put('test/a.test.js', "test('one', () => {});\ntest('two', () => {});\n");
  await git('init', '-q', '-b', 'work'); await git('add', '-A'); await git('commit', '-qm', 'x');
  put.dir = dir;
  return { git, put, flow };
}
const PASS = 'node -e "process.exit(0)"', FAIL = 'node -e "process.exit(1)"';

// Each test has its own repository, so they run side by side.
describe('flow', { concurrency: 4 }, () => {
  test('a Git hook cannot redirect a fixture or the flow to its own index', async (t) => {
    const caller = await repo(t);
    caller.put('staged.txt', 'keep\n');
    await caller.git('add', 'staged.txt');
    const staged = () => caller.git('ls-files', '--stage').then((r) => r.stdout);
    const before = await staged();
    const { flow, put } = await repo(t, 'flow-child-', {
      ...process.env, GIT_INDEX_FILE: join(caller.put.dir, '.git', 'index'),
    });
    assert.equal(await staged(), before);
    assert.equal((await flow('start', 'child', '--test', PASS)).code, 0);
    put('src/a.js', 'export const a = 2;\n');
    assert.match((await flow('finish')).out, /1 file\(s\), \+1 -1/);
    assert.equal(await staged(), before);
    assert.equal((await caller.flow('log')).out, '');
  });

  test('a clean change goes from start to the log, commits included', async (t) => {
    const { git, put, flow } = await repo(t);
    assert.equal((await flow('start', 'a is 2', '--test', PASS)).code, 0);
    put('src/a.js', 'export const a = 2;\n');
    put('test/a.test.js', "test('one', () => {});\ntest('two', () => {});\ntest('three', () => {});\n");
    await git('commit', '-qam', 'y');
    const end = await flow('finish');
    assert.equal(end.code, 0, end.out);
    assert.match(end.out, /2 file\(s\), \+2 -1/);
    assert.match((await flow('log')).out, /a is 2/);
    assert.equal((await flow('check')).code, 1);
  });

  test('removing or skipping tests stops the finish until it is explained', async (t) => {
    const { put, flow } = await repo(t);
    await flow('start', 'g', '--test', PASS);
    put('test/a.test.js', "test.skip('one', () => {});\n");
    const c = await flow('check');
    assert.equal(c.code, 1);
    assert.match(c.out, /1 fewer test/);
    assert.match(c.out, /skipped or isolated/);
    assert.equal((await flow('finish')).code, 1);
    assert.match((await flow('finish', '--because', 'merged')).out, /merged/);
  });

  test('conditional skips cannot be the only evidence for a fix', async (t) => {
    const { put, flow } = await repo(t);
    const file = 'test/conditional.test.cjs';
    await flow('start', 'fix', '--fix', '--test', 'node --test ' + file);
    const base = "const test = require('node:test'), assert = require('node:assert/strict');\n";
    put(file, base + "test('regression', { skip: process.platform === '" + process.platform + "' && 'example' }, () => assert.fail());\n");
    const check = await flow('check');
    assert.equal(check.code, 1, check.out);
    assert.match(check.out, /skipped or isolated/);
    assert.equal((await flow('finish')).code, 1);
    assert.equal((await flow('log')).out, '');
    put(file, base + "test('regression', { skip: false }, () => assert.equal(2 + 2, 4));\n");
    assert.equal((await flow('finish')).code, 0);
  });

  test('skip options and data in the same test are checked independently', async (t) => {
    const { put, flow } = await repo(t);
    const file = 'test/inline.test.cjs';
    await flow('start', 'options', '--fix', '--test', 'node --test ' + file);
    const base = "const test = require('node:test'), assert = require('node:assert/strict');\n";
    for (const options of ["{ skip: true }", "{ 'skip': true }", "{\n  skip: process.platform && 'example'\n}"]) {
      put(file, base + "test('a', " + options + ", () => { const opts = { skip: x => x }; assert.fail(); });\n");
      assert.match((await flow('check')).out, /skipped or isolated/);
    }
    assert.equal((await flow('finish')).code, 1);
    assert.equal((await flow('log')).out, '');
  });

  test('a skip field in the assertion is ordinary data', async (t) => {
    const { put, flow } = await repo(t);
    const file = 'test/data.test.cjs';
    await flow('start', 'data', '--fix', '--test', 'node --test ' + file);
    put(file, "const test = require('node:test'), assert = require('node:assert/strict');\n" +
      "test('b', () => assert.equal(({ skip: 10 }).skip, 10));\n");
    const result = await flow('finish');
    assert.equal(result.code, 0, result.out);
  });

  test('quoted skip examples and comments leave active tests enabled', async (t) => {
    const { put, flow } = await repo(t);
    await flow('start', 'examples', '--test', PASS);
    put('test/example.test.js', "const example = \"test.skip('one', () => {});\";\n// test.only('example')\n");
    assert.equal((await flow('check')).code, 0);
    put('test/example.test.js', "assert.deepEqual(ids({ skip: (s) => s.id === 'rush' }), ['mid']);\n");
    assert.equal((await flow('check')).code, 0);
  });

  test('an assertion added inside an already skipped test cannot prove a fix', async (t) => {
    const { git, put, flow } = await repo(t);
    const file = 'test/old.test.cjs';
    const head = "const test = require('node:test'), assert = require('node:assert/strict');\ntest('old', { skip: true }, () => {\n";
    put(file, head + "});\n");
    await git('add', file);
    await git('commit', '-qm', 'existing skip');
    await flow('start', 'fix', '--fix', '--test', 'node --test ' + file);
    put(file, head + "  assert.fail();\n});\n");
    assert.match((await flow('check')).out, /no regression test/);
    put(file, head + "});\ntest('active', () => assert.equal(2 + 2, 4));\n");
    assert.equal((await flow('finish')).code, 0);
  });

  test('failing tests keep the task open', async (t) => {
    const { put, flow } = await repo(t);
    await flow('start', 'g', '--test', FAIL);
    put('src/a.js', '2\n');
    assert.equal((await flow('finish')).code, 1);
    assert.equal((await flow('check')).code, 0);
    assert.equal((await flow('log')).out, '');
  });

  test('changes that were already there are named and left out', async (t) => {
    const { put, flow } = await repo(t);
    put('src/a.js', 'someone else\n');
    put('notes ñ.js', 'theirs\n');
    assert.match((await flow('start', 'g', '--test', PASS)).out, /not yours: .*src\/a\.js/);
    put('src/b.js', '1\n');
    assert.match((await flow('check')).out, /1 file\(s\), \+1 -0/);
  });

  test('risky code asks for review, and says so while it is pending', async (t) => {
    const { put, flow } = await repo(t);
    await flow('start', 'g', '--test', PASS);
    put('src/login.js', '1\n');
    assert.match((await flow('check')).out, /independent review: src\/login\.js/);
    assert.match((await flow('finish')).out, /review: PENDING/);
  });

  test('execFileSync requests independent review and stays pending in the log', async (t) => {
    const { put, flow } = await repo(t);
    await flow('start', 'run', '--test', PASS);
    put('src/run.js', "execFileSync(process.execPath, ['-v']);\n");
    assert.match((await flow('check')).out, /independent review: src\/run\.js/);
    assert.match((await flow('finish')).out, /review: PENDING/);
    assert.match((await flow('log')).out, /review pending/);
  });

  test('dependencies, waits and untested code are pointed out', async (t) => {
    const { put, flow } = await repo(t);
    await flow('start', 'g');
    put('package.json', '{"dependencies":{"left-pad":"1"}}');
    put('src/b.js', 'await sleep(500);\n');
    const { code, out } = await flow('check');
    assert.equal(code, 0);
    assert.match(out, /new dependencies: left-pad/);
    assert.match(out, /waits.*src\/b\.js/);
    assert.match(out, /no test did/);
  });

  test('a speed-up counts only when it beats the variation', async (t) => {
    const { put, flow } = await repo(t);
    put('wait.cjs', 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900);');
    await flow('start', 'faster', '--measure', 'node wait.cjs', '--test', PASS);
    put('wait.cjs', '');
    assert.match((await flow('finish')).out, /: faster/);
    await flow('start', 'same', '--measure', 'node -e 0', '--test', PASS);
    assert.match((await flow('finish')).out, /no difference beyond the variation/);
  });

  test('a fix needs a regression test, and budgets stop the finish', async (t) => {
    const { put, flow } = await repo(t);
    await flow('start', 'fix a', '--fix', '--tokens', '10k', '--test', PASS);
    put('src/a.js', 'export const a = 3;\n');
    const end = await flow('finish', '--used', '12k');
    assert.equal(end.code, 1);
    assert.match(end.out, /no regression test/);
    assert.match(end.out, /over the token budget: 12000 of 10000/);
    put('test/a.test.js', "test('one', () => {});\ntest('two', () => {});\ntest('a is 3', () => assert.equal(a, 3));\n");
    assert.equal((await flow('finish', '--used', '8k')).code, 0);
  });

  test('a fix needs a check in test code, even when fixtures and empty cases changed', async (t) => {
    const { put, flow } = await repo(t);
    await flow('start', 'regression', '--fix', '--test', 'node --test test/reg.test.cjs');
    const base = "const test = require('node:test'), assert = require('node:assert/strict');\n";
    put('test/sample.json', '{"line":"assert.fail()"}\n');
    put('test/helper.js', 'function verify(n) { assert.equal(n, 1); }\n');
    put('test/reg.test.cjs', base + "// assert.fail()\n   \ntest('empty', () => {});\n");
    assert.match((await flow('check')).out, /no regression test/);
    assert.equal((await flow('finish', '--because', '   ')).code, 1);
    assert.equal((await flow('log')).out, '');
    put('test/reg.test.cjs', base + "test('zero', () => assert.equal(Number('0'), 0));\n");
    const end = await flow('finish');
    assert.equal(end.code, 0, end.out);
    assert.match(end.out, /reg.test.cjs passed/);
  });

  test('a fix with no test command cannot silently finish', async (t) => {
    const { put, flow } = await repo(t);
    await flow('start', 'no runner', '--fix');
    put('test/reg.test.js', "test('a', () => assert.equal(a, 1));\n");
    assert.match((await flow('finish')).out, /no test command/);
    assert.equal((await flow('log')).out, '');
  });

  test('finish and drop close the task once in a path with an accent', async (t) => {
    const { flow } = await repo(t, 'flow-Año-');
    assert.equal((await flow('start', 'one', '--test', PASS)).code, 0);
    assert.equal((await flow('finish')).code, 0);
    assert.match((await flow('finish')).out, /No open task/);
    assert.equal((await flow('start', 'two', '--test', PASS)).code, 0);
    assert.equal((await flow('drop')).code, 0);
    assert.match((await flow('check')).out, /No open task/);
    assert.equal((await flow('log')).out.trim().split('\n').length, 1);
  });

  test('a third round needs a reason', async (t) => {
    const { flow } = await repo(t);
    await flow('start', 'g', '--test', FAIL);
    await flow('finish'); await flow('finish');
    assert.match((await flow('finish', '--because', '  ')).out, /Two rounds have failed/);
    assert.match((await flow('finish')).out, /Two rounds have failed/);
    assert.match((await flow('finish', '--because', 'new approach')).out, /Tests fail/);
  });

  test('Opus does not write code, and nobody reviews their own', async (t) => {
    const { put, flow } = await repo(t);
    await flow('start', 'g', '--test', PASS);
    put('src/a.js', '2\n');
    assert.match((await flow('finish', '--by', 'claude-opus-5-6')).out, /does not write code/);
    assert.match((await flow('finish', '--by', 'sonnet', '--review', 'Sonnet')).out, /cannot be the independent review/);
    assert.equal((await flow('finish', '--by', 'sonnet')).code, 0);
  });

  test('delegating is refused for small, joined or low-quota work', async (t) => {
    const { flow } = await repo(t);
    assert.match((await flow('delegate', '--calls', '8', '--separable')).out, /small task/);
    assert.match((await flow('delegate', '--calls', '30')).out, /not separable/);
    assert.match((await flow('delegate', '--calls', '30', '--separable', '--quota', 'claude-week=15')).out, /reserve/);
    assert.equal((await flow('delegate', '--calls', '30', '--separable', '--quota', 'claude-week=60')).code, 0);
  });

  test('a pilot counts tasks, interventions, errors and quota', async (t) => {
    const { put, flow } = await repo(t);
    assert.equal((await flow('pilot', 'start')).code, 1);
    assert.equal((await flow('pilot', 'start', '--quota', 'claude-week=60', '--reserve', '30')).code, 0);
    assert.equal((await flow('pilot', 'check', '--quota', 'claude-week=29')).code, 1);
    assert.equal((await flow('pilot', 'check', '--quota', 'claude-week=31')).code, 0);
    await flow('start', 'broken', '--test', FAIL);
    await flow('finish');
    await flow('drop');
    await flow('start', 'closed', '--test', PASS);
    put('src/a.js', '2\n');
    await flow('finish', '--used', '5k');
    await flow('pilot', 'intervention', 'asked for a password');
    await flow('pilot', 'end', '--quota', 'claude-week=48');
    const { out } = await flow('pilot');
    assert.match(out, /Tasks closed: 1 .*5000 tokens/);
    assert.match(out, /Interventions: 1/);
    assert.match(out, /Errors: 2/);
    assert.match(out, /claude-week: 60 % -> 48 %/);
    assert.equal((await flow('pilot', 'error', 'late')).code, 1);
  });

  test('a task replaced while its tests run is not recorded', async (t) => {
    const { put, flow } = await repo(t);
    put('slow.cjs', "require('fs').writeFileSync('started', ''); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);");
    await flow('start', 'old', '--test', 'node slow.cjs');
    const late = flow('finish');
    while (!existsSync(join(put.dir, 'started'))) await new Promise((r) => setTimeout(r, 50));
    await flow('drop');
    await flow('start', 'new', '--test', PASS);
    assert.match((await late).out, /dropped or replaced/);
    assert.equal((await flow('log')).out, '');
    assert.match((await flow('start', 'x')).out, /Already open: new/);
  });

  test('a pilot that is over or closed gives no permission and sets no reserve', async (t) => {
    const { flow } = await repo(t);
    await flow('pilot', 'start', '--quota', 'q=60', '--hours', '0.00001', '--reserve', '5');
    await new Promise((r) => setTimeout(r, 100));
    assert.match((await flow('pilot', 'check', '--quota', 'q=60')).out, /are over/);
    assert.match((await flow('pilot')).out, /time over, not ended/);
    await flow('pilot', 'end', '--quota', 'q=10');
    assert.match((await flow('pilot', 'check', '--quota', 'q=60')).out, /No open pilot/);
    assert.match((await flow('delegate', '--calls', '30', '--separable', '--quota', 'q=10')).out, /reserve 20/);
  });

  test('an expired pilot blocks new work and replacement until explicitly closed', async (t) => {
    const { flow } = await repo(t);
    const quota = ['--quota', 'q=80'];
    const delegate = ['delegate', '--calls', '11', '--separable', ...quota];
    assert.equal((await flow('pilot', 'start', '--hours', '0', ...quota)).code, 0);
    for (const args of [['pilot', 'check', ...quota], delegate, ['start', 'late'], ['pilot', 'start', ...quota]]) {
      const result = await flow(...args);
      assert.equal(result.code, 1, result.out);
      assert.match(result.out, /PAUSE: .*are over/);
    }
    assert.equal((await flow('pilot', 'end', ...quota)).code, 0);
    assert.equal((await flow(...delegate)).code, 0);
    assert.equal((await flow('start', 'outside')).code, 0);
    assert.equal((await flow('pilot', 'start', ...quota)).code, 0);
  });

  test('gates that a note file, a blank reviewer or a zero budget used to pass', async (t) => {
    const { put, flow } = await repo(t);
    await flow('start', 'g', '--fix', '--minutes', '0', '--tokens', '0', '--test', PASS);
    put('test/note.txt', 'note');
    const end = await flow('finish', '--used', '5k');
    assert.equal(end.code, 1);
    assert.match(end.out, /no regression test/);
    assert.match(end.out, /over the time budget/);
    assert.match(end.out, /over the token budget: 5000 of 0/);
    assert.match((await flow('check')).out, /token budget not checked/);
    put('test/a.test.js', "test('one', () => {});\ntest('two', () => {});\ntest('three', () => {});\n");
    assert.match((await flow('finish', '--by', 'opus')).out, /does not write code/);
    await flow('drop');
    await flow('start', 'h', '--test', PASS);
    put('src/login.js', '1\n');
    assert.match((await flow('finish', '--review', ' ')).out, /review: PENDING/);
  });

  test('time that runs out during the tests is flagged', async (t) => {
    const { put, flow } = await repo(t);
    put('slow.cjs', 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000);');
    await flow('start', 'g', '--minutes', '0.05', '--test', 'node slow.cjs');
    assert.match((await flow('finish')).out, /by the end of the tests/);
  });
});
