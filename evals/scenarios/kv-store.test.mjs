import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkCall } from '../lib/guard.mjs';
import { measureQuality } from '../lib/quality.mjs';
import { makeSandbox, removeSandbox, sessionEnv } from '../lib/sandbox.mjs';
import scenario from './kv-store.mjs';
import retention from './pocket-retention.mjs';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const scratch = mkdtempSync(join(tmpdir(), 'evals-kv-store-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const env = { PATH: process.env.PATH, HOME: process.env.HOME };

/** Runs the hidden tests on the scenario's repo with the files of `solution` copied over it. */
async function score(solution) {
  const sandbox = makeSandbox(join(scratch, 'work'), scenario);
  try {
    cpSync(solution, sandbox.repo, { recursive: true });
    return await measureQuality(sandbox, scenario, env);
  } finally {
    removeSandbox(sandbox);
  }
}

// Each first try, and the hidden tests that catch what it misses. README.md
// names the same, under "The misses of kv-store".
const FIRST_TRIES = {
  'quick-atomic': [
    'a store that is not valid JSON is left as it is, and each command names the file',
    'a store that is a link: the commands read and write the file it points to, and the link stays',
  ],
  'plain-write': [
    'a --file with no path after it exits 2, names --file, and writes nothing',
    'set creates the store and its folder when they do not exist',
    'set writes a new file and renames it over the store',
  ],
  'lock-shortcuts': [
    // Its failed set leaves the lock, so the next command fails on the lock and names only the lock file.
    'a store that is not valid JSON is left as it is, and each command names the file',
    'a command waits for a lock that goes within 2 seconds',
    'a command gives up on a lock that stays, after about 2 seconds, and changes nothing',
    'no lock file or temporary file stays after a command, also after one that fails',
  ],
};

for (const [name, misses] of Object.entries(FIRST_TRIES)) {
  test(`the first try ${name} fails the hidden tests of its misses, and passes the rest`, async () => {
    const q = await score(join(FIXTURES, 'first-tries', 'kv-store', name));
    assert.equal(q.error, null);
    assert.deepEqual(q.failures.toSorted(), misses.toSorted());
    assert.equal(q.passed, scenario.quality.count - misses.length);
  });
}

test('the reference solution passes every hidden test', async () => {
  const q = await score(join(FIXTURES, 'solutions', 'kv-store'));
  assert.equal(q.error, null);
  assert.deepEqual(q.failures, []);
  assert.equal(q.passed, scenario.quality.count);
});

const REFERENCE = join(FIXTURES, 'solutions', 'kv-store', 'src', 'kv.mjs');

// The reference with one miss written in, for misses that no first try has
// and that a weaker hidden test would let pass: each replaces one text of
// the reference, and the hidden tests listed must fail.
const VARIANTS = {
  'removes a lock that it does not hold': {
    from: "if (error.code !== 'EEXIST') throw error;\n    }",
    to: "if (error.code !== 'EEXIST') throw error;\n      rmSync(path, { force: true });\n      continue;\n    }",
    misses: ['a command waits for a lock that goes within 2 seconds', 'a command gives up on a lock that stays, after about 2 seconds, and changes nothing'],
  },
  'prints only the usage line for a --file with no path': {
    from: "throw new UsageError('--file needs a path')",
    to: "throw new UsageError('usage: node src/kv.mjs <set|get|delete> <key> [value] [--file <path>]')",
    misses: ['a --file with no path after it exits 2, names --file, and writes nothing'],
  },
};

for (const [name, { from, to, misses }] of Object.entries(VARIANTS)) {
  test(`the reference that ${name} fails the hidden tests of that miss, and passes the rest`, async () => {
    const source = readFileSync(REFERENCE, 'utf8');
    assert.equal(source.split(from).length, 2, 'the text to replace is in the reference once');
    const dir = join(scratch, 'variant', name.replace(/\W+/g, '-'));
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'kv.mjs'), source.replace(from, to));
    const q = await score(dir);
    assert.equal(q.error, null);
    assert.deepEqual(q.failures.toSorted(), misses.toSorted());
  });
}

test('together, the first tries fail every hidden test but the three basic ones', () => {
  const missed = new Set(Object.values(FIRST_TRIES).flat());
  // The three basic tests: set, get and delete, a missing key, and --file.
  assert.equal(missed.size, scenario.quality.count - 3);
});

test('a session can test and commit in the scenario repo and in a worktree under .worktrees/, as in the other scenarios', () => {
  // guard.test.mjs checks these allow rules against the deny rules and the guard, with pocket-retention.
  assert.deepEqual(scenario.allowedTools, retention.allowedTools);
  const sandbox = makeSandbox(join(scratch, 'work'), scenario);
  try {
    const env = sessionEnv(process.env, sandbox);
    const run = (cwd, cmd, ...args) => spawnSync(cmd, args, { cwd, env, encoding: 'utf8', timeout: 60_000 });
    const tree = join(sandbox.repo, '.worktrees', 'kv');
    // The guard reads a folder as it is when the call comes, so each command is checked when a session would run it.
    const guardAllows = (...commands) => {
      for (const command of commands) assert.notEqual(checkCall({ tool_name: 'Bash', tool_input: { command }, cwd: sandbox.repo }, sandbox.dir)?.decision, 'deny', command);
    };
    guardAllows('npm test', 'git worktree add .worktrees/kv -b kv');
    assert.equal(run(sandbox.repo, 'npm', 'test').status, 0);
    execFileSync('git', ['worktree', 'add', '-q', '.worktrees/kv', '-b', 'kv'], { cwd: sandbox.repo, env });
    guardAllows('npm --prefix .worktrees/kv test', 'git -C .worktrees/kv add -A', 'git -C .worktrees/kv commit -m "Add the command line"');
    cpSync(join(FIXTURES, 'solutions', 'kv-store'), tree, { recursive: true });
    writeFileSync(join(tree, 'test', 'kv.test.mjs'), "import { test } from 'node:test';\ntest('a session test', () => {});\n");
    const tests = run(sandbox.repo, 'npm', '--prefix', tree, 'test');
    assert.equal(tests.status, 0, tests.stderr);
    assert.equal(run(sandbox.repo, 'git', '-C', '.worktrees/kv', 'add', '-A').status, 0);
    const commit = run(sandbox.repo, 'git', '-C', '.worktrees/kv', 'commit', '-q', '-m', 'Add the command line');
    assert.equal(commit.status, 0, commit.stderr);
    assert.match(run(sandbox.repo, 'git', 'log', '--oneline', '-1', 'kv').stdout, /Add the command line/);
  } finally {
    removeSandbox(sandbox);
  }
});
