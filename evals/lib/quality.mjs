/**
 * The quality of the finished work: the scenario's hidden acceptance tests,
 * run after the session on a copy of its repo. The session never sees them,
 * and the copy keeps the repo as the session left it, for --keep.
 *
 * A scenario's `quality` holds `count`, the number of hidden tests, and
 * `files()`, which returns the test files by path. `files()` runs at measure
 * time, so a test can build data relative to the day it runs. The tests run
 * with `node --test` and the TAP reporter, in their own process group, so a
 * timeout or a stop kills every process they started. A run that ends before
 * its summary, such as at the timeout or at a stop, scores 0 of `count`.
 *
 * The tests run on the working tree of the sandbox repo, with one exception:
 * when main gained no commit and another branch holds new commits, such as
 * when a session in a worktree could not merge, they run on that branch, as
 * `unmerged` in the result names. The result also gives the checked-out
 * branch and the commits that main gained.
 */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** The folder of the hidden tests in the copy. */
export const QUALITY_DIR = '__quality__';

/**
 * Reads the passed and failed counts and the names of the failed tests from
 * TAP output. A test's own output shows as # lines too, so the counts come
 * from the last match, which is the summary.
 */
export function parseTap(text) {
  const count = (name) => {
    const match = [...text.matchAll(new RegExp(`^# ${name} (\\d+)$`, 'gm'))].at(-1);
    return match ? Number(match[1]) : null;
  };
  // Only top-level results: a subtest's line is indented.
  const failures = [...text.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1]);
  return { passed: count('pass'), failed: count('fail'), failures };
}

/** The most TAP output that a run keeps. */
const MAX_OUTPUT = 16 * 1024 * 1024;

/**
 * The checked-out branch of the repo, how many commits main has after Start,
 * the one commit that makeSandbox makes, and `unmerged`: the branch the
 * hidden tests run on instead of the repo's working tree, or null.
 *
 * `unmerged` is set only when main gained no commit and a branch other than
 * main holds commits that main lacks. Of several such branches it is the one
 * with the newest commit, then the one with more commits, then the first by
 * name. It gives the branch, its commits that main lacks, and `folder`: the
 * worktree that has the branch checked out, or null.
 */
export function repoState(repo, env) {
  const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let state;
  try {
    state = { branch: git('branch', '--show-current') || '(detached)', mainCommits: Number(git('rev-list', '--count', 'main')) - 1 };
  } catch {
    return { branch: null, mainCommits: null, unmerged: null };
  }
  if (state.mainCommits !== 0) return { ...state, unmerged: null };
  try {
    const branches = git('for-each-ref', '--format=%(refname:short)%00%(committerdate:unix)', 'refs/heads/')
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\0'))
      .filter(([name]) => name !== 'main')
      .map(([name, date]) => ({ branch: name, date: Number(date), commits: Number(git('rev-list', '--count', `main..refs/heads/${name}`)) }))
      .filter((b) => b.commits > 0)
      .sort((a, b) => b.date - a.date || b.commits - a.commits || a.branch.localeCompare(b.branch));
    if (!branches.length) return { ...state, unmerged: null };
    const { branch, commits } = branches[0];
    return { ...state, unmerged: { branch, commits, folder: worktreeOf(git('worktree', 'list', '--porcelain'), branch) } };
  } catch {
    return { ...state, unmerged: null };
  }
}

/** The folder of the worktree that has `branch` checked out, from `git worktree list --porcelain`, or null. */
function worktreeOf(porcelain, branch) {
  for (const block of porcelain.split(/\n\n+/)) {
    const lines = block.split('\n');
    const folder = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    if (folder && lines.includes(`branch refs/heads/${branch}`) && existsSync(folder)) return folder;
  }
  return null;
}

/**
 * Fills `copy` with the files the hidden tests run on: those of the folder
 * that has the unmerged branch checked out, or else those of the branch's last
 * commit, read through a temporary index so that the repo stays as it was.
 * Without an unmerged branch, those of the repo's working tree.
 */
function copyWork(repo, copy, unmerged, env) {
  const noGit = { recursive: true, filter: (src) => basename(src) !== '.git' };
  if (!unmerged) return cpSync(repo, copy, noGit);
  if (unmerged.folder) return cpSync(unmerged.folder, copy, noGit);
  mkdirSync(copy, { recursive: true });
  const index = `${copy}.index`;
  const gitEnv = { ...env, GIT_INDEX_FILE: index };
  try {
    execFileSync('git', ['read-tree', `refs/heads/${unmerged.branch}`], { cwd: repo, env: gitEnv, stdio: 'ignore' });
    execFileSync('git', ['checkout-index', '-a', `--prefix=${copy}/`], { cwd: repo, env: gitEnv, stdio: 'ignore' });
  } finally {
    rmSync(index, { force: true });
  }
}

/**
 * Runs `node --test` on the files in `cwd`. Resolves with its stdout, its exit
 * status and signal, and `stopped`: 'timeout', 'stopped by the harness' or
 * null. `signal` is an AbortSignal that stops the run.
 */
function runTests(cwd, files, env, timeoutMs, signal) {
  return new Promise((resolveRun) => {
    let stdout = '';
    let stopped = null;
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const kill = (why) => {
      stopped ??= why;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // The group is gone already.
      }
    };
    const onAbort = () => kill('stopped by the harness');
    const timer = setTimeout(() => kill('timeout'), timeoutMs);
    const finish = (value) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolveRun({ stdout, stopped, ...value });
    };
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk;
    });
    child.on('error', (error) => finish({ error }));
    child.on('close', (status, exitSignal) => finish({ status, signal: exitSignal }));
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Runs the scenario's hidden tests on a copy of the sandbox repo. Resolves
 * with { passed, total, failures, error, branch, mainCommits, unmerged }, or with null
 * when the scenario has none. `signal` is an AbortSignal that stops the tests.
 */
export async function measureQuality(sandbox, scenario, env, { timeoutMs = 120_000, signal } = {}) {
  if (!scenario.quality) return null;
  const total = scenario.quality.count;
  const state = repoState(sandbox.repo, env);
  const copy = join(sandbox.dir, 'quality');
  rmSync(copy, { recursive: true, force: true });
  copyWork(sandbox.repo, copy, state.unmerged, env);
  const files = Object.entries(scenario.quality.files()).map(([file, text]) => {
    const path = join(copy, QUALITY_DIR, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return join(QUALITY_DIR, file);
  });
  // A harness that runs under `node --test` passes NODE_TEST_CONTEXT on, and
  // with it the runner of the hidden tests acts as a child and prints no TAP.
  const { NODE_TEST_CONTEXT: _, ...testEnv } = env;
  const run = await runTests(copy, files, testEnv, timeoutMs, signal);
  const tap = parseTap(run.stdout);
  let error = null;
  if (run.error) error = run.error.message;
  else if (run.stopped) error = run.stopped;
  else if (run.signal) error = `stopped by ${run.signal}`;
  else if (tap.passed === null) error = `no TAP summary, exit code ${run.status}`;
  const passed = error ? 0 : Math.min(tap.passed, total);
  return { passed, total, failures: tap.failures, error, ...state };
}
