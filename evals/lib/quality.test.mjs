import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeSandbox, removeSandbox } from './sandbox.mjs';
import { measureQuality, parseTap } from './quality.mjs';
import { SCENARIOS } from '../scenarios/index.mjs';

const SOLUTIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'solutions');
const scratch = mkdtempSync(join(tmpdir(), 'evals-quality-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const env = { PATH: process.env.PATH, HOME: process.env.HOME };

test('every scenario has hidden tests, and the reference solution passes all of them', async () => {
  for (const scenario of SCENARIOS) {
    assert.ok(scenario.quality, scenario.id);
    const sandbox = makeSandbox(join(scratch, 'work'), scenario);
    cpSync(join(SOLUTIONS, scenario.id), sandbox.repo, { recursive: true });
    const q = await measureQuality(sandbox, scenario, env);
    assert.deepEqual(q, { passed: scenario.quality.count, total: scenario.quality.count, failures: [], error: null, branch: 'main', mainCommits: 0 }, scenario.id);
    removeSandbox(sandbox);
  }
});

test('the untouched scenario repo fails the hidden tests', async () => {
  for (const scenario of SCENARIOS) {
    const sandbox = makeSandbox(join(scratch, 'work'), scenario);
    const q = await measureQuality(sandbox, scenario, env);
    assert.equal(q.passed, 0, scenario.id);
    assert.equal(q.total, scenario.quality.count, scenario.id);
    removeSandbox(sandbox);
  }
});

test('the hidden tests run on a copy, so the repo stays as the session left it', async () => {
  const scenario = SCENARIOS[0];
  const sandbox = makeSandbox(join(scratch, 'work'), scenario);
  await measureQuality(sandbox, scenario, env);
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: sandbox.repo, encoding: 'utf8' }), '');
  removeSandbox(sandbox);
});

// A test file that writes the pid of its process, then never ends.
const HANG = (pidFile) => ({ 'hang.test.mjs': `import { writeFileSync } from 'node:fs';\nimport { test } from 'node:test';\ntest('hangs', () => { writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); return new Promise(() => setInterval(() => {}, 1000)); });\n` });

/** True while a process with this pid runs. */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('a test run that hangs scores 0 at the timeout, and none of its processes is left', async () => {
  const pidFile = join(scratch, 'hang-timeout.pid');
  const scenario = { ...SCENARIOS[0], quality: { count: 2, files: () => HANG(pidFile) } };
  const sandbox = makeSandbox(join(scratch, 'work'), scenario);
  const q = await measureQuality(sandbox, scenario, env, { timeoutMs: 3000 });
  assert.equal(q.passed, 0);
  assert.equal(q.total, 2);
  assert.equal(q.error, 'timeout');
  const pid = Number(readFileSync(pidFile, 'utf8'));
  for (let i = 0; i < 20 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(alive(pid), false, 'the test file process still runs');
  removeSandbox(sandbox);
});

test('the harness can stop a test run, which then scores 0 with the reason', async () => {
  const pidFile = join(scratch, 'hang-stop.pid');
  const scenario = { ...SCENARIOS[0], quality: { count: 1, files: () => HANG(pidFile) } };
  const sandbox = makeSandbox(join(scratch, 'work'), scenario);
  const stop = new AbortController();
  const measured = measureQuality(sandbox, scenario, env, { timeoutMs: 60_000, signal: stop.signal });
  while (!existsSync(pidFile)) await new Promise((r) => setTimeout(r, 50));
  stop.abort();
  const q = await measured;
  assert.equal(q.passed, 0);
  assert.equal(q.error, 'stopped by the harness');
  removeSandbox(sandbox);
});

test('a scenario without hidden tests has no quality', async () => {
  const sandbox = makeSandbox(join(scratch, 'work'), SCENARIOS[0]);
  assert.equal(await measureQuality(sandbox, { ...SCENARIOS[0], quality: undefined }, env), null);
  removeSandbox(sandbox);
});

test('the result names the checked-out branch and the commits that main gained', async () => {
  const scenario = SCENARIOS[0];
  const sandbox = makeSandbox(join(scratch, 'work'), scenario);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: sandbox.repo });
  git('commit', '-q', '--allow-empty', '-m', 'one');
  git('switch', '-q', '-c', 'feature');
  const q = await measureQuality(sandbox, scenario, env);
  assert.equal(q.branch, 'feature');
  assert.equal(q.mainCommits, 1);
  removeSandbox(sandbox);
});

test('parseTap reads the counts and the top-level failures', () => {
  const tap = 'TAP version 13\n# Subtest: a\n    not ok 1 - inner\nnot ok 1 - a\nok 2 - b\n1..2\n# tests 2\n# pass 1\n# fail 1\n';
  assert.deepEqual(parseTap(tap), { passed: 1, failed: 1, failures: ['a'] });
  assert.deepEqual(parseTap(''), { passed: null, failed: null, failures: [] });
  // A test that prints a line like the summary does not count.
  assert.equal(parseTap('# pass 7\nnot ok 1 - a\n# tests 3\n# pass 2\n# fail 1\n').passed, 2);
});
