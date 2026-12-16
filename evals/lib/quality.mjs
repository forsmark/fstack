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
 * when main gained no commit, the main checkout holds no change, and another
 * branch holds commits that main lacks, such as when a session in a worktree
 * could not merge, they run on that branch. `unmerged` in the result names
 * such a branch, also when the tests ran on the repo. The result also gives
 * the checked-out branch and the commits that main gained.
 */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';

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

/** Compares two strings by code unit, so the order does not hang on the locale. */
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The worktrees of the repo, from `git worktree list --porcelain`: each with
 * its folder and the full ref of its branch, or null on a detached HEAD.
 * The first is the main checkout.
 */
function worktrees(porcelain) {
  return porcelain
    .split(/\n\n+/)
    .map((block) => block.split('\n'))
    .map((lines) => ({
      folder: lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length) ?? null,
      ref: lines.find((l) => l.startsWith('branch '))?.slice('branch '.length) ?? null,
    }))
    .filter((w) => w.folder);
}

/**
 * True when the main checkout holds a change, tracked or untracked, outside
 * the folders of the linked worktrees in it, such as `.worktrees/<name>`.
 */
function checkoutChanged(git, repo, linked) {
  const root = realpathSync(repo);
  const inside = linked
    .filter((w) => existsSync(w.folder))
    .map((w) => relative(root, realpathSync(w.folder)).split(sep).join('/'))
    .filter((rel) => rel && !rel.startsWith('..'));
  const paths = git('status', '--porcelain', '-z', '--untracked-files=all')
    .split('\0')
    .filter(Boolean)
    .map((entry) => entry.slice(3).replace(/\/$/, ''));
  return paths.some((path) => !inside.some((rel) => path === rel || path.startsWith(`${rel}/`)));
}

/**
 * The checked-out branch of the repo, how many commits main has after Start,
 * the one commit that makeSandbox makes, and `unmerged`: a branch that holds
 * commits main lacks, or null.
 *
 * Of several such branches, `unmerged` is one whose tree differs from main's,
 * then the one with the newest commit, then the one with more commits, then
 * the first by name. It gives the branch, its commits that main lacks,
 * `folder`: the worktree that has it checked out, or null, `others`: how many
 * other branches hold commits that main lacks, and `tested`: true when the
 * hidden tests run on it. They do when main gained no commit and the main
 * checkout holds no change. Otherwise they run on the repo's working tree.
 * A branch that git cannot read drops out alone.
 */
export function repoState(repo, env) {
  const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const MAIN = 'refs/heads/main';
  let state;
  try {
    state = { branch: git('branch', '--show-current') || '(detached)', mainCommits: Number(git('rev-list', '--count', MAIN)) - 1 };
  } catch {
    return { branch: null, mainCommits: null, unmerged: null };
  }
  let refs;
  let trees;
  let mainTree;
  try {
    refs = git('for-each-ref', '--format=%(refname)%00%(committerdate:unix)', 'refs/heads/').split('\n').filter(Boolean);
    trees = worktrees(git('worktree', 'list', '--porcelain'));
    mainTree = git('rev-parse', `${MAIN}^{tree}`);
  } catch {
    return { ...state, unmerged: null };
  }
  const branches = [];
  for (const line of refs) {
    const [ref, date] = line.split('\0');
    if (ref === MAIN) continue;
    try {
      const commits = Number(git('rev-list', '--count', `${MAIN}..${ref}`));
      if (commits > 0) branches.push({ ref, date: Number(date), commits, differs: git('rev-parse', `${ref}^{tree}`) !== mainTree });
    } catch {
      // This branch drops out; the others still count.
    }
  }
  if (!branches.length) return { ...state, unmerged: null };
  branches.sort((a, b) => Number(b.differs) - Number(a.differs) || b.date - a.date || b.commits - a.commits || byCode(a.ref, b.ref));
  const [{ ref, commits }] = branches;
  let tested = state.mainCommits === 0;
  if (tested) {
    try {
      tested = !checkoutChanged(git, repo, trees.slice(1));
    } catch {
      tested = false;
    }
  }
  const folder = trees.find((w) => w.ref === ref && existsSync(w.folder))?.folder ?? null;
  return { ...state, unmerged: { branch: ref.slice('refs/heads/'.length), commits, folder, others: branches.length - 1, tested } };
}

/**
 * Fills `copy` with the files the hidden tests run on: those of the folder
 * that has the unmerged branch checked out, or else those of the branch's last
 * commit, read through a temporary index so that the repo stays as it was.
 * When the tests do not run on an unmerged branch, those of the repo's
 * working tree.
 */
function copyWork(repo, copy, unmerged, env) {
  const noGit = { recursive: true, filter: (src) => basename(src) !== '.git' };
  if (!unmerged?.tested) return cpSync(repo, copy, noGit);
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
  let files;
  try {
    rmSync(copy, { recursive: true, force: true });
    copyWork(sandbox.repo, copy, state.unmerged, env);
    files = Object.entries(scenario.quality.files()).map(([file, text]) => {
      const path = join(copy, QUALITY_DIR, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      return join(QUALITY_DIR, file);
    });
  } catch (error) {
    // The run scores 0, and the report still shows the repo's state.
    return { passed: 0, total, failures: [], error: error.message, ...state };
  }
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
