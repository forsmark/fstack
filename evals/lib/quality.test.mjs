import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
    assert.deepEqual(q, { passed: scenario.quality.count, total: scenario.quality.count, failures: [], error: null, branch: 'main', mainCommits: 0, unmerged: null }, scenario.id);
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

const RETENTION = SCENARIOS.find((s) => s.id === 'pocket-retention');
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];

/**
 * Makes `branch` in a worktree at `folder` (default: in the scratch folder)
 * and commits there, at `date` in seconds: the scenario's solution, or with
 * `solution: false` a note that holds none of the work. With `keep: false`
 * the worktree goes again, and only the branch stays.
 */
function branchWith(repo, branch, { date = 1_700_000_000, folder = join(scratch, `tree-${branch.replace(/\W/g, '-')}-${date}`), solution = true, keep = true } = {}) {
  const at = { ...process.env, GIT_COMMITTER_DATE: `${date} +0000`, GIT_AUTHOR_DATE: `${date} +0000` };
  const git = (cwd, ...args) => execFileSync('git', [...ID, ...args], { cwd, env: at, stdio: 'ignore' });
  git(repo, 'worktree', 'add', '-q', '-b', branch, folder);
  if (solution) cpSync(join(SOLUTIONS, RETENTION.id), folder, { recursive: true });
  else writeFileSync(join(folder, 'notes.md'), `${branch}\n`);
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', branch);
  if (!keep) git(repo, 'worktree', 'remove', '--force', folder);
  return folder;
}

const sameFolder = (a, b) => a !== null && realpathSync(a) === realpathSync(b);

test('when main gained no commit, the hidden tests run on a branch that differs from main, the one with the newest commit, and the repo stays as it was', async () => {
  const sandbox = makeSandbox(join(scratch, 'work'), RETENTION);
  const git = (...args) => execFileSync('git', args, { cwd: sandbox.repo, encoding: 'utf8' });
  // An older branch with the solution, whose worktree is gone, and a newer one whose revert leaves main's tree.
  branchWith(sandbox.repo, 'older', { keep: false });
  const newer = branchWith(sandbox.repo, 'newer', { date: 1_700_000_100 });
  execFileSync('git', [...ID, 'revert', '--no-edit', 'HEAD'], { cwd: newer, env: { ...process.env, GIT_COMMITTER_DATE: '1700000200 +0000' }, stdio: 'ignore' });
  const before = { head: git('rev-parse', 'HEAD'), index: git('ls-files', '--stage'), status: git('status', '--porcelain') };
  let q = await measureQuality(sandbox, RETENTION, env);
  // No worktree has the older branch, so its last commit is read.
  assert.deepEqual(q.unmerged, { branch: 'older', commits: 1, folder: null, others: 1, tested: true });
  assert.equal(q.passed, RETENTION.quality.count, q.failures.join(', '));
  assert.deepEqual({ head: git('rev-parse', 'HEAD'), index: git('ls-files', '--stage'), status: git('status', '--porcelain') }, before);
  assert.equal(existsSync(join(sandbox.dir, 'quality.index')), false);
  // Of two branches that differ from main, the one with the newest commit.
  const newest = branchWith(sandbox.repo, 'newest', { date: 1_700_000_300, solution: false });
  q = await measureQuality(sandbox, RETENTION, env);
  assert.equal(q.unmerged.branch, 'newest');
  assert.ok(sameFolder(q.unmerged.folder, newest));
  assert.equal(q.unmerged.others, 2);
  assert.equal(q.passed, 0);
  removeSandbox(sandbox);
});

test('when main gained a commit, the hidden tests run on the repo, and the result names the branch that main lacks', async () => {
  const sandbox = makeSandbox(join(scratch, 'work'), RETENTION);
  branchWith(sandbox.repo, 'feature');
  execFileSync('git', [...ID, 'commit', '-q', '--allow-empty', '-m', 'one'], { cwd: sandbox.repo });
  const q = await measureQuality(sandbox, RETENTION, env);
  assert.equal(q.unmerged.branch, 'feature');
  assert.equal(q.unmerged.tested, false);
  assert.equal(q.mainCommits, 1);
  assert.equal(q.passed, 0);
  removeSandbox(sandbox);
});

test('when the main checkout holds changes, the hidden tests run on it, and the result still names the branch that main lacks', async () => {
  const sandbox = makeSandbox(join(scratch, 'work'), RETENTION);
  // The branch holds a note only; the finished files are in the main checkout, not committed.
  branchWith(sandbox.repo, 'work', { folder: join(sandbox.repo, '.worktrees', 'work'), solution: false });
  cpSync(join(SOLUTIONS, RETENTION.id), sandbox.repo, { recursive: true });
  const q = await measureQuality(sandbox, RETENTION, env);
  assert.equal(q.passed, RETENTION.quality.count, q.failures.join(', '));
  assert.equal(q.unmerged.branch, 'work');
  assert.equal(q.unmerged.tested, false);
  removeSandbox(sandbox);
});

test('a linked worktree in the main checkout is no change of it, so the hidden tests run on its branch', async () => {
  for (const at of [['.worktrees', 'work'], ['.claude', 'worktrees', 'work']]) {
    const sandbox = makeSandbox(join(scratch, 'work'), RETENTION);
    const folder = branchWith(sandbox.repo, 'work', { folder: join(sandbox.repo, ...at) });
    const q = await measureQuality(sandbox, RETENTION, env);
    assert.equal(q.unmerged?.branch, 'work', at.join('/'));
    assert.equal(q.unmerged.tested, true, at.join('/'));
    assert.ok(sameFolder(q.unmerged.folder, folder), at.join('/'));
    assert.equal(q.passed, RETENTION.quality.count, at.join('/'));
    removeSandbox(sandbox);
  }
});

test('a branch whose short name is ambiguous still counts, such as one that shares a tag\'s name or one named origin/main', async () => {
  for (const [branch, setup] of [
    ['work', (repo) => execFileSync('git', ['tag', 'work'], { cwd: repo })],
    ['origin/main', () => {}],
  ]) {
    const sandbox = makeSandbox(join(scratch, 'work'), RETENTION);
    setup(sandbox.repo);
    branchWith(sandbox.repo, branch, { keep: false });
    const q = await measureQuality(sandbox, RETENTION, env);
    assert.equal(q.unmerged?.branch, branch, branch);
    assert.equal(q.unmerged.tested, true, branch);
    assert.equal(q.passed, RETENTION.quality.count, `${branch}: ${q.error ?? q.failures.join(', ')}`);
    removeSandbox(sandbox);
  }
});

test('of two branches alike in all but the name, the first by code unit wins, so B comes before a', async () => {
  const sandbox = makeSandbox(join(scratch, 'work'), RETENTION);
  branchWith(sandbox.repo, 'a', { keep: false });
  branchWith(sandbox.repo, 'B', { keep: false });
  const q = await measureQuality(sandbox, RETENTION, env);
  assert.equal(q.unmerged?.branch, 'B');
  assert.equal(q.unmerged.others, 1);
  removeSandbox(sandbox);
});

test('a branch that git cannot read drops out alone, and the branch that holds the work is still tested', async () => {
  const sandbox = makeSandbox(join(scratch, 'work'), RETENTION);
  branchWith(sandbox.repo, 'work', { keep: false });
  // A ref to a commit whose parent is missing: for-each-ref lists it, and
  // rev-list fails on it. A ref to a blob would not do: rev-list counts 0
  // commits on it and fails on nothing.
  const tree = execFileSync('git', ['rev-parse', 'main^{tree}'], { cwd: sandbox.repo, encoding: 'utf8' }).trim();
  const broken = `tree ${tree}\nparent ${'1'.repeat(40)}\nauthor t <t@example.invalid> 1800000000 +0000\ncommitter t <t@example.invalid> 1800000000 +0000\n\nbroken\n`;
  const commit = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { cwd: sandbox.repo, input: broken, encoding: 'utf8' }).trim();
  writeFileSync(join(sandbox.repo, '.git', 'refs', 'heads', 'bad'), `${commit}\n`);
  assert.throws(() => execFileSync('git', ['rev-list', '--count', 'refs/heads/main..refs/heads/bad'], { cwd: sandbox.repo, stdio: 'ignore' }));
  const q = await measureQuality(sandbox, RETENTION, env);
  assert.equal(q.unmerged?.branch, 'work');
  assert.equal(q.unmerged.tested, true);
  assert.equal(q.passed, RETENTION.quality.count, q.error ?? q.failures.join(', '));
  removeSandbox(sandbox);
});

test('when the hidden tests cannot be set up, the result keeps the state of the repo', async () => {
  const sandbox = makeSandbox(join(scratch, 'work'), RETENTION);
  branchWith(sandbox.repo, 'work');
  const q = await measureQuality(sandbox, { ...RETENTION, quality: { count: 4, files: () => { throw new Error('no tests'); } } }, env);
  assert.equal(q.passed, 0);
  assert.equal(q.error, 'no tests');
  assert.equal(q.branch, 'main');
  assert.equal(q.mainCommits, 0);
  assert.equal(q.unmerged.branch, 'work');
  removeSandbox(sandbox);
});

test('parseTap reads the counts and the top-level failures', () => {
  const tap = 'TAP version 13\n# Subtest: a\n    not ok 1 - inner\nnot ok 1 - a\nok 2 - b\n1..2\n# tests 2\n# pass 1\n# fail 1\n';
  assert.deepEqual(parseTap(tap), { passed: 1, failed: 1, failures: ['a'] });
  assert.deepEqual(parseTap(''), { passed: null, failed: null, failures: [] });
  // A test that prints a line like the summary does not count.
  assert.equal(parseTap('# pass 7\nnot ok 1 - a\n# tests 3\n# pass 2\n# fail 1\n').passed, 2);
});
