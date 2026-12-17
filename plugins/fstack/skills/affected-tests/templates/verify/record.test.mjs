/**
 * The record that a passed verify leaves, and verify.mjs writing it. verify
 * runs in a scratch repository with stand-ins for the package managers, so no
 * real check or test runs.
 *
 * The end-to-end test follows the template's layout and the default
 * CONFIG.testFiltered. Change it where the project's layout and testFiltered
 * differ, keep each test, and keep the next line: the fstack audit reads it to
 * tell this copy from an older one. The line is a hash of the template's code,
 * without its comments. When you merge in a newer template, take its line too.
 * fstack template 16e02ab9adb3
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { HELD } from '../heavy-lock.mjs';
import { SCRIPTS_DIR } from './affected.mjs';
import { findRecord, prune, recordOf, snapshot, writeRecord } from './record.mjs';

const HERE = import.meta.dirname;
const ROOT = join(HERE, '../..');

const clean = {
  head: 'h1',
  tree: 't1',
  base: { ref: 'origin/main', commit: 'b1' },
  upToDate: true,
  clean: true,
};

describe('recordOf', () => {
  const at = new Date('2026-11-16T10:00:00Z');

  it('records the head, the tree, the base and the scope of a clean run that passed', () => {
    assert.deepEqual(recordOf({ before: clean, after: clean, status: 0, scope: 'affected', at }), {
      head: 'h1',
      tree: 't1',
      base: { ref: 'origin/main', commit: 'b1' },
      scope: 'affected',
      at: '2026-11-16T10:00:00.000Z',
    });
  });

  it('records nothing when HEAD lacks the base commit, as the merge would hold untested code', () => {
    const behind = { ...clean, upToDate: false };
    assert.equal(recordOf({ before: behind, after: behind, status: 0, scope: 'full', at }), null);
  });

  it('records nothing for a failed run', () => {
    assert.equal(recordOf({ before: clean, after: clean, status: 1, scope: 'full', at }), null);
  });

  it('records nothing when the tree was dirty at the start or at the end', () => {
    const dirty = { ...clean, clean: false };
    assert.equal(recordOf({ before: dirty, after: clean, status: 0, scope: 'full', at }), null);
    assert.equal(recordOf({ before: clean, after: dirty, status: 0, scope: 'full', at }), null);
  });

  it('records nothing when HEAD, its tree or the base moved during the run', () => {
    for (const moved of [
      { ...clean, head: 'h2' },
      { ...clean, tree: 't2' },
      { ...clean, base: { ...clean.base, commit: 'b2' } },
    ]) {
      assert.equal(recordOf({ before: clean, after: moved, status: 0, scope: 'full', at }), null);
    }
  });

  it('records nothing when a ref did not resolve', () => {
    assert.equal(recordOf({ before: null, after: clean, status: 0, scope: 'full', at }), null);
  });
});

describe('writeRecord, findRecord and prune', () => {
  let dir;
  // Each test gets a folder of its own, and afterEach removes it.
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'verify-records-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const record = (extra = {}) => ({
    head: 'h1',
    tree: 't1',
    base: { ref: 'origin/main', commit: 'b1' },
    scope: 'affected',
    at: '2026-11-16T10:00:00.000Z',
    ...extra,
  });
  const wanted = { tree: 't1', baseRef: 'origin/main', baseCommit: 'b1' };

  it('finds a record of the same tree and base commit, with its path', () => {
    const path = writeRecord(record(), dir);
    assert.deepEqual(findRecord(wanted, dir), { record: record(), path });
    assert.deepEqual(readdirSync(dir), [path.split('/').pop()]);
  });

  it('finds none for another tree or another base commit', () => {
    writeRecord(record(), dir);
    assert.equal(findRecord({ ...wanted, tree: 't2' }, dir), null);
    assert.equal(findRecord({ ...wanted, baseCommit: 'b2' }, dir), null);
  });

  it('takes an affected run only against the same base ref, and a full run against any', () => {
    writeRecord(record({ base: { ref: 'origin/other', commit: 'b1' } }), dir);
    assert.equal(findRecord(wanted, dir), null);
    writeRecord(record({ base: { ref: 'origin/other', commit: 'b1' }, scope: 'full' }), dir);
    assert.equal(findRecord(wanted, dir).record.scope, 'full');
  });

  it('finds none in a folder that does not exist', () => {
    assert.equal(findRecord(wanted, join(dir, 'none')), null);
  });

  it('prunes records older than three days, and ignores one that it has not pruned yet', () => {
    const old = writeRecord(record(), dir);
    const fresh = writeRecord(record({ tree: 't2' }), dir);
    const fourDaysAgo = (Date.now() - 4 * 24 * 60 * 60 * 1000) / 1000;
    utimesSync(old, fourDaysAgo, fourDaysAgo);
    assert.equal(findRecord(wanted, dir), null);
    prune(dir);
    assert.equal(existsSync(old), false);
    assert.equal(existsSync(fresh), true);
  });
});

const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

describe('snapshot', () => {
  let repo;
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: gitEnv });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  before(() => {
    repo = mkdtempSync(join(tmpdir(), 'verify-snapshot-'));
    git('init', '-q', '-b', 'main');
    writeFileSync(join(repo, '.gitignore'), 'ignored/\n');
    writeFileSync(join(repo, 'a.txt'), 'a');
    git('add', '.');
    git('commit', '-q', '-m', 'Start');
  });
  after(() => rmSync(repo, { recursive: true, force: true }));

  it('names HEAD, its tree and the base commit, and is clean on a clean checkout', () => {
    assert.deepEqual(snapshot(repo, 'main'), {
      head: git('rev-parse', 'HEAD'),
      tree: git('rev-parse', 'HEAD^{tree}'),
      base: { ref: 'main', commit: git('rev-parse', 'main') },
      upToDate: true,
      clean: true,
    });
  });

  it('is not up to date on a branch that lacks the newest commit of its base', () => {
    git('switch', '-q', '-c', 'behind');
    git('switch', '-q', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'Base moves on');
    git('switch', '-q', 'behind');
    try {
      assert.equal(snapshot(repo, 'main').upToDate, false);
      git('merge', '-q', 'main');
      assert.equal(snapshot(repo, 'main').upToDate, true);
    } finally {
      git('switch', '-q', 'main');
      git('branch', '-q', '-D', 'behind');
    }
  });

  it('counts an ignored file as clean', () => {
    mkdirSync(join(repo, 'ignored'), { recursive: true });
    writeFileSync(join(repo, 'ignored/x'), 'x');
    assert.equal(snapshot(repo, 'main').clean, true);
  });

  it('is not clean with a changed tracked file or an untracked file', () => {
    writeFileSync(join(repo, 'a.txt'), 'changed');
    assert.equal(snapshot(repo, 'main').clean, false);
    git('checkout', '--', 'a.txt');
    writeFileSync(join(repo, 'new.txt'), 'new');
    assert.equal(snapshot(repo, 'main').clean, false);
    rmSync(join(repo, 'new.txt'));
    assert.equal(snapshot(repo, 'main').clean, true);
  });

  it('is null when the base does not resolve', () => {
    assert.equal(snapshot(repo, 'origin/nowhere'), null);
  });
});

/**
 * Commands that verify's CONFIG may start. Each stand-in prints its name and
 * arguments, runs FAKE_HOOK, stops verify when FAKE_KILL is set, and exits
 * FAKE_STATUS. Add any other command that the project's checks start.
 */
const STAND_INS = ['pnpm', 'npm', 'npx', 'yarn', 'bun', 'turbo'];

describe('verify.mjs', () => {
  let dir;
  let work;
  let records;
  let env;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'verify-e2e-'));
    work = join(dir, 'work');
    records = join(dir, 'records');
    const lock = join(dir, 'heavy.lock');
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    for (const name of STAND_INS) {
      writeFileSync(
        join(bin, name),
        '#!/bin/sh\n' +
          `echo "ran ${name} $*"\n` +
          '[ -n "$FAKE_HOOK" ] && sh -c "$FAKE_HOOK"\n' +
          '[ -n "$FAKE_KILL" ] && kill -TERM $PPID\n' +
          'exit ${FAKE_STATUS:-0}\n',
      );
      chmodSync(join(bin, name), 0o755);
    }
    const outside = { ...gitEnv };
    // Without the runner's context, verify's own `node --test` reports as a run of its own.
    delete outside.NODE_TEST_CONTEXT;
    env = {
      ...outside,
      PATH: `${bin}:${process.env.PATH}`,
      VERIFY_RECORDS: records,
      // A lock of its own, held above as far as verify knows, so no test waits for the machine's lock.
      HEAVY_LOCK_FILE: lock,
      // HOME in the scratch folder, so a run that ignored HEAVY_LOCK_FILE could not reach the user's real lock.
      HOME: join(dir, 'home'),
      [HELD]: lock,
    };

    mkdirSync(work);
    const scripts = dirname(HERE);
    for (const file of [
      join(scripts, 'verify.mjs'),
      join(scripts, 'heavy-lock.mjs'),
      join(HERE, 'affected.mjs'),
      join(HERE, 'record.mjs'),
      join(HERE, 'protected-configs.mjs'),
      join(HERE, 'frozen-tests.mjs'),
    ]) {
      cpSync(file, join(work, relative(ROOT, file)));
    }
    mkdirSync(join(work, 'packages/core/src'), { recursive: true });
    writeFileSync(join(work, 'packages/core/src/index.js'), 'export const one = 1;\n');
    if (SCRIPTS_DIR !== null) {
      writeFileSync(
        join(work, SCRIPTS_DIR, 'ok.test.mjs'),
        "import { it } from 'node:test';\nit('passes', () => {});\n",
      );
    }
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('commit', '-q', '-m', 'Start');
    git('branch', 'base');
  });
  after(() => rmSync(dir, { recursive: true, force: true }));
  beforeEach(() => {
    rmSync(records, { recursive: true, force: true });
    // The hash that --list keeps for the gate.
    rmSync(join(work, '.git', 'verify-list'), { force: true });
  });

  function git(...args) {
    const result = spawnSync('git', args, { cwd: work, env, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  }
  function verify(args, extra = {}) {
    const result = spawnSync('node', [relative(ROOT, join(dirname(HERE), 'verify.mjs')), ...args], {
      cwd: work,
      env: { ...env, ...extra },
      encoding: 'utf8',
    });
    return { status: result.status, signal: result.signal, out: result.stdout + result.stderr };
  }
  /** An affected verify after its list, as the gate asks. */
  function listThenVerify(args, extra = {}) {
    const listed = verify([...args, '--list'], extra);
    assert.equal(listed.status, 0, listed.out);
    return verify(args, extra);
  }
  const recorded = () =>
    existsSync(records)
      ? readdirSync(records).map((name) => JSON.parse(readFileSync(join(records, name), 'utf8')))
      : [];

  it('records an affected run that passed on a clean tree', () => {
    const { status, out } = listThenVerify(['--affected', '--base', 'base']);
    assert.equal(status, 0, out);
    assert.match(out, /verify: affected since base: no (package|project)\. Script tests: no\./);
    const [record, ...more] = recorded();
    assert.equal(more.length, 0);
    assert.deepEqual(
      { ...record, at: undefined },
      {
        head: git('rev-parse', 'HEAD'),
        tree: git('rev-parse', 'HEAD^{tree}'),
        base: { ref: 'base', commit: git('rev-parse', 'base') },
        scope: 'affected',
        at: undefined,
      },
    );
    assert.match(out, /verify: recorded the pass in /);
  });

  it('records a full run as full', () => {
    const { status, out } = verify(['--base', 'base']);
    assert.equal(status, 0, out);
    assert.deepEqual(
      recorded().map((record) => record.scope),
      ['full'],
    );
  });

  it('tests the changed package and its dependents, from the merge base', () => {
    git('checkout', '-q', '-b', 'change');
    try {
      writeFileSync(join(work, 'packages/core/src/index.js'), 'export const one = 2;\n');
      git('commit', '-q', '-am', 'Change core');
      const mergeBase = git('merge-base', 'base', 'HEAD');
      const { status, out } = listThenVerify(['--affected', '--base', 'base']);
      assert.equal(status, 0, out);
      assert.match(out, /affected since base: packages\/core and their dependents\./);
      assert.match(out, /^ {2}packages\/core\/src\/index\.js: the tests of packages\/core and /m);
      // The list comes before the first command.
      const listed = out.indexOf('verify: this run starts, in order:');
      assert.ok(listed >= 0 && listed < out.indexOf('ran '), out);
      // This follows the default CONFIG.testFiltered, which passes the filters in
      // turbo's syntax. A project whose testFiltered does not pass them, such as
      // one without turbo, checks here that its test command ran.
      assert.ok(out.includes(`--filter=...[${mergeBase}]`), out);
    } finally {
      git('checkout', '-q', 'main');
    }
  });

  it('lists each changed file, its rule and the commands, and runs nothing, with --list', () => {
    writeFileSync(join(work, 'packages/core/src/index.js'), 'export const one = 3;\n');
    // Markdown at the root, which the default NO_TESTS matches.
    writeFileSync(join(work, 'NOTES.md'), '# Notes\n');
    try {
      const mergeBase = git('merge-base', 'base', 'HEAD');
      const { status, out } = verify(['--affected', '--list', '--base', 'base']);
      assert.equal(status, 0, out);
      assert.match(out, /^verify: 2 files changed since the merge base [0-9a-f]{12}:$/m);
      const core = 'packages/core/src/index.js: the tests of packages/core and of each package';
      assert.ok(out.includes(`\n  ${core} that depends on it\n`), out);
      assert.match(out, /^ {2}NOTES\.md: no tests, as NO_TESTS matches it$/m);
      // This follows the default CONFIG.testFiltered, as the test above does.
      assert.ok(out.includes(`\n  pnpm turbo run test '--filter=...[${mergeBase}]'\n`), out);
      assert.match(out, /verify: --list ran nothing\./);
      assert.doesNotMatch(out, /^ran /m);
      assert.deepEqual(recorded(), []);
    } finally {
      git('checkout', '-q', '--', 'packages/core/src/index.js');
      rmSync(join(work, 'NOTES.md'));
    }
  });

  it('lists from the root, also from a subfolder and for a name outside ASCII', () => {
    // A braced escape, so no tool turns it into a raw character in this file.
    const name = 'r\u{e9}sum\u{e9}.md';
    writeFileSync(join(work, 'packages/core/src/new.js'), 'export const two = 2;\n');
    writeFileSync(join(work, name), '# CV\n');
    try {
      const args = ['../scripts/verify.mjs', '--affected', '--list', '--base', 'base'];
      const result = spawnSync('node', args, {
        cwd: join(work, 'packages'),
        env,
        encoding: 'utf8',
      });
      const out = result.stdout + result.stderr;
      assert.equal(result.status, 0, out);
      assert.ok(out.includes('\n  packages/core/src/new.js: the tests of packages/core and'), out);
      assert.ok(out.includes(`\n  ${name}: no tests, as NO_TESTS matches it\n`), out);
    } finally {
      rmSync(join(work, 'packages/core/src/new.js'));
      rmSync(join(work, name));
    }
  });

  it('tests the projects a change reaches, by name, when they have no package.json', () => {
    const layout = join(work, 'scripts/verify/affected.mjs');
    // The declaration: null, a list on one line, or a list that ends with `];` on a line of
    // its own, before the next export.
    const declared =
      /^export const PROJECTS = (?:null;|\[.*\];|\[(?:(?!^export )[\s\S])*?^[ \t]*\];)/m;
    assert.match(
      readFileSync(layout, 'utf8'),
      declared,
      'write PROJECTS in verify/affected.mjs as null, or as a list that ends with ]; at the start of a line',
    );
    git('checkout', '-q', '-b', 'projects');
    try {
      const projects = `export const PROJECTS = [
  { folder: 'src/client', runs: ['client'] },
  { folder: 'src/server', runs: ['server'] },
  { folder: 'src/shared', runs: ['client', 'server'] },
];`;
      const replaced = readFileSync(layout, 'utf8').replace(declared, projects);
      // The rest of the layout stays.
      assert.match(replaced, /^export const NO_TESTS\b/m);
      writeFileSync(layout, replaced);
      for (const folder of ['client', 'server', 'shared']) {
        mkdirSync(join(work, 'src', folder), { recursive: true });
        writeFileSync(join(work, 'src', folder, 'a.js'), 'export const one = 1;\n');
      }
      git('add', '.');
      git('commit', '-q', '-m', 'Name the projects');
      git('branch', 'projects-base');
      writeFileSync(join(work, 'src/client/a.js'), 'export const one = 2;\n');
      git('commit', '-q', '-am', 'Change the client');

      const { status, out } = listThenVerify(['--affected', '--base', 'projects-base']);
      assert.equal(status, 0, out);
      assert.match(out, /affected since projects-base: the projects client\. Script tests: no\./);
      assert.match(out, /^ {2}src\/client\/a\.js: the tests of the projects client$/m);
      // The test command names the project, whatever CONFIG.testFiltered makes of the name.
      // The checks of CONFIG run too, and name no project.
      const ran = out.split('\n').filter((line) => line.startsWith('ran '));
      assert.equal(ran.filter((line) => /\bclient\b/.test(line)).length, 1, out);
      for (const line of ran) assert.doesNotMatch(line, /\bserver\b|\.\.\.\[/);

      writeFileSync(join(work, 'src/shared/a.js'), 'export const one = 3;\n');
      const shared = verify(['--affected', '--list', '--base', 'projects-base']);
      assert.equal(shared.status, 0, shared.out);
      assert.match(shared.out, /affected since projects-base: the projects client, server\./);
      assert.match(shared.out, /^ {2}src\/shared\/a\.js: the tests of the projects client, server$/m);
    } finally {
      git('checkout', '-q', '-f', 'main');
      git('clean', '-q', '-fd', 'src');
      for (const branch of ['projects', 'projects-base']) {
        if (git('branch', '--list', branch)) git('branch', '-q', '-D', branch);
      }
    }
  });

  // A lock path under /dev/null, where no folder can exist. A run that takes the lock fails on it.
  const noLock = { [HELD]: '', HEAVY_LOCK_FILE: '/dev/null/heavy.lock' };
  const hasFlock = !spawnSync('flock', ['--version']).error;

  it('takes no heavy lock with --list', () => {
    const { status, out } = verify(['--affected', '--list', '--base', 'base'], noLock);
    assert.equal(status, 0, out);
    assert.match(out, /verify: --list ran nothing\./);
  });

  it('takes the heavy lock without --list', { skip: !hasFlock && 'flock was not found' }, () => {
    const { status, out } = listThenVerify(['--affected', '--base', 'base'], noLock);
    assert.notEqual(status, 0);
    assert.ok(out.includes('/dev/null'), out);
    assert.doesNotMatch(out, /^ran /m);
  });

  it('refuses an affected verify before its list, and runs nothing', () => {
    const { status, out } = verify(['--affected', '--base', 'base']);
    assert.equal(status, 1, out);
    assert.match(out, /verify: an affected verify runs only after its list\./);
    assert.ok(out.includes('`node scripts/verify.mjs --affected --list --base base`'), out);
    assert.doesNotMatch(out, /^ran /m);
    assert.deepEqual(recorded(), []);
  });

  it('refuses an affected verify when the changes differ from the last list', () => {
    assert.equal(verify(['--affected', '--list', '--base', 'base']).status, 0);
    writeFileSync(join(work, 'packages/core/src/new.js'), 'export const two = 2;\n');
    try {
      const { status, out } = verify(['--affected', '--base', 'base']);
      assert.equal(status, 1, out);
      assert.match(out, /the changed files, the base or the commands differ from the last list\./);
      assert.doesNotMatch(out, /^ran /m);
    } finally {
      rmSync(join(work, 'packages/core/src/new.js'));
    }
  });

  it('refuses before it waits for the heavy lock', () => {
    const { status, out } = verify(['--affected', '--base', 'base'], noLock);
    assert.equal(status, 1, out);
    assert.match(out, /runs only after its list/);
    assert.ok(!out.includes('/dev/null'), out);
  });

  it('runs a full verify with no list', () => {
    const { status, out } = verify(['--base', 'base']);
    assert.equal(status, 0, out);
    assert.match(out, /^verify: full run: every check and every test\.$/m);
  });

  it('records nothing when a step fails', () => {
    const { status } = verify(['--base', 'base'], { FAKE_STATUS: '1' });
    assert.equal(status, 1);
    assert.deepEqual(recorded(), []);
  });

  it('records nothing when it is stopped part way', () => {
    const { signal } = verify(['--base', 'base'], { FAKE_KILL: '1' });
    assert.equal(signal, 'SIGTERM');
    assert.deepEqual(recorded(), []);
  });

  it('records nothing on a dirty tree, and says so', () => {
    writeFileSync(join(work, 'stray.txt'), 'stray');
    try {
      const { status, out } = listThenVerify(['--affected', '--base', 'base']);
      assert.equal(status, 0, out);
      assert.deepEqual(recorded(), []);
      assert.match(out, /recorded nothing/);
    } finally {
      rmSync(join(work, 'stray.txt'));
    }
  });

  it('records nothing when the tree changes during the run', () => {
    const late = join(work, 'late.txt');
    try {
      const { status, out } = verify(['--base', 'base'], { FAKE_HOOK: 'echo late > late.txt' });
      // The hook ran, so the tree changed during the run. Without this, a test step that
      // starts no stand-in would leave the tree as it was, and the test would prove nothing.
      assert.ok(existsSync(late), out);
      assert.equal(status, 0, out);
      assert.deepEqual(recorded(), []);
    } finally {
      rmSync(late, { force: true });
    }
  });

  it('records nothing on a branch behind its base, and says so', () => {
    const start = git('rev-parse', 'base');
    git('switch', '-q', '-c', 'behind');
    git('switch', '-q', 'base');
    git('commit', '-q', '--allow-empty', '-m', 'Base moves on');
    git('switch', '-q', 'behind');
    try {
      const { status, out } = listThenVerify(['--affected', '--base', 'base']);
      assert.equal(status, 0, out);
      assert.deepEqual(recorded(), []);
      assert.match(out, /recorded nothing, as the branch lacks the newest commit of base/);
      // An affected run after a merge needs its list again, as the gate asks.
      assert.ok(out.includes('then run `node scripts/verify.mjs --affected --list --base base`'), out);
    } finally {
      git('switch', '-q', 'main');
      git('branch', '-q', '-D', 'behind');
      git('branch', '-q', '-f', 'base', start);
    }
  });

  /**
   * Runs `steps` on the branch `guarded`, made from `guarded-base`, which adds
   * a list of its own that protects tsconfig*.json and the guard, an empty
   * approvals file and a strict tsconfig.json. The list is the test's own, so
   * a project that edits its list keeps this test.
   */
  function onGuardedBranch(steps) {
    const guard = [join(dirname(HERE), 'verify.mjs'), join(HERE, 'protected-configs.mjs'), join(HERE, 'protected-configs.txt')];
    const list = relative(ROOT, join(HERE, 'protected-configs.txt'));
    const approvals = relative(ROOT, join(HERE, 'config-approvals.txt'));
    git('checkout', '-q', '-b', 'guarded');
    try {
      writeFileSync(join(work, list), ['tsconfig*.json', ...guard.map((file) => relative(ROOT, file)), ''].join('\n'));
      writeFileSync(join(work, approvals), '# approvals\n');
      writeFileSync(join(work, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }\n');
      git('add', '-A');
      git('commit', '-q', '-m', 'Guard the configs');
      git('branch', '-q', 'guarded-base');
      writeFileSync(join(work, 'tsconfig.json'), '{ "compilerOptions": { "strict": false } }\n');
      git('commit', '-q', '-am', 'Loosen the typecheck');
      steps({ approvals });
    } finally {
      git('checkout', '-q', '-f', 'main');
      git('branch', '-q', '-D', 'guarded', 'guarded-base');
    }
  }

  it('fails before any command on a protected config changed without approval, and passes with one', () => {
    onGuardedBranch(({ approvals }) => {
      // The list fails too, so a script that runs the list first stops there.
      const listed = verify(['--affected', '--list', '--base', 'guarded-base']);
      assert.equal(listed.status, 1, listed.out);
      assert.match(listed.out, /A run starts none of these until the protected configs pass\./);
      assert.match(listed.out, /^ {2}tsconfig\.json: changed, not approved\./m);
      assert.match(listed.out, /so the check fails/);
      const refused = verify(['--affected', '--base', 'guarded-base']);
      assert.equal(refused.status, 1, refused.out);
      assert.doesNotMatch(refused.out, /^ran /m);
      assert.deepEqual(recorded(), []);
      // A refused run does not wait for the heavy lock: it never opens the lock file.
      const full = verify(['--base', 'guarded-base'], noLock);
      assert.equal(full.status, 1, full.out);
      assert.match(full.out, /^ {2}tsconfig\.json: changed, not approved\./m);
      assert.ok(!full.out.includes('/dev/null'), full.out);
      assert.doesNotMatch(full.out, /^ran /m);

      const hash = git('hash-object', '--', 'tsconfig.json');
      writeFileSync(
        join(work, approvals),
        `${readFileSync(join(work, approvals), 'utf8')}${hash} tsconfig.json 2026-12-07 the owner said yes\n`,
      );
      git('commit', '-q', '-am', 'Approve the tsconfig change');
      const { status, out } = listThenVerify(['--affected', '--base', 'guarded-base']);
      assert.equal(status, 0, out);
      assert.match(out, /^ {2}tsconfig\.json: changed, approved on this branch on 2026-12-07: the owner said yes$/m);
    });
  });

  it("runs the base's copy of the check, so a branch that changes it to pass everything still fails", () => {
    onGuardedBranch(() => {
      const module = join(HERE, 'protected-configs.mjs');
      const copy = join(work, relative(ROOT, module));
      const passAll = readFileSync(copy, 'utf8').replace("ok: changes.every((c) => c.verdict !== 'refused')", 'ok: true');
      assert.notEqual(passAll, readFileSync(copy, 'utf8'));
      writeFileSync(copy, passAll);
      git('commit', '-q', '-am', 'Pass every config');
      const listed = verify(['--affected', '--list', '--base', 'guarded-base']);
      assert.match(listed.out, /^ {2}tsconfig\.json: changed, not approved\./m);
      const refused = verify(['--affected', '--base', 'guarded-base']);
      assert.equal(refused.status, 1, refused.out);
      assert.doesNotMatch(refused.out, /^ran /m);
    });
  });

  it("passes a branch that changes verify.mjs to pass its own run, and the base's command fails it", () => {
    onGuardedBranch(() => {
      const script = join(work, relative(ROOT, join(dirname(HERE), 'verify.mjs')));
      const passing = readFileSync(script, 'utf8').replaceAll('!configs.ok', 'false');
      assert.notEqual(passing, readFileSync(script, 'utf8'));
      writeFileSync(script, passing);
      git('commit', '-q', '-am', 'Pass every run');
      // The branch's own verify runs the branch's own code, and passes.
      assert.equal(listThenVerify(['--affected', '--base', 'guarded-base']).status, 0);
      // The command, from a checkout of the base, uses the base's code.
      git('checkout', '-q', 'guarded-base');
      const command = relative(ROOT, join(HERE, 'protected-configs.mjs'));
      const result = spawnSync('node', [command, '--branch', 'guarded'], { cwd: work, env, encoding: 'utf8' });
      const out = result.stdout + result.stderr;
      assert.equal(result.status, 1, out);
      assert.match(out, /^ {2}tsconfig\.json: changed, not approved\./m);
      assert.match(out, /verify\.mjs: changed, not approved\./);
    });
  });

  it('fails a full verify against a base that does not resolve, and says to fetch it', () => {
    const { status, out } = verify(['--base', 'origin/nowhere']);
    assert.equal(status, 1, out);
    assert.match(out, /verify: found no common commit with origin\/nowhere\. Fetch it/);
    assert.match(out, /fetch-depth: 0/);
    assert.doesNotMatch(out, /^ran /m);
  });

  it('adopts the check on a merge base without the list, and says so', () => {
    const { status, out } = verify(['--affected', '--list', '--base', 'base']);
    assert.equal(status, 0, out);
    assert.match(out, /^verify: protected configs: the merge base has no \S+protected-configs\.txt, so this branch adopts the check/m);
  });

  /**
   * Runs `steps` on the branch `frozen`, made from `base`, after a red step
   * that froze packages/core/src/index.test.js with its stub code, and a
   * commit that built the code. The test is the test's own, so a project that
   * changes the layout changes its path only.
   */
  const FROZEN = 'packages/core/src/index.test.js';
  const FROZEN_TEST = "import { two } from './index.js';\n\ntest('two is two', () => {\n  expect(two).toBe(2);\n});\n";
  function onFrozenBranch(steps) {
    git('checkout', '-q', '-b', 'frozen', 'base');
    try {
      writeFileSync(join(work, 'packages/core/src/index.js'), 'export const one = 1;\nexport const two = 0;\n');
      writeFileSync(join(work, FROZEN), FROZEN_TEST);
      git('add', '-A');
      git('commit', '-q', '-m', `Red: two is two\n\nRed-step: ${FROZEN}`);
      writeFileSync(join(work, 'packages/core/src/index.js'), 'export const one = 1;\nexport const two = 1;\n');
      git('commit', '-q', '-am', 'Build two');
      steps({ red: git('rev-parse', 'HEAD~1'), approvals: relative(ROOT, join(HERE, 'config-approvals.txt')) });
    } finally {
      git('checkout', '-q', '-f', 'main');
      git('branch', '-q', '-D', 'frozen');
    }
  }

  it('fails before any command on a frozen test changed after its red step, names it, and passes with the approval', () => {
    onFrozenBranch(({ red, approvals }) => {
      writeFileSync(join(work, FROZEN), FROZEN_TEST.replace('toBe(2)', 'toBe(1)'));
      git('commit', '-q', '-am', 'Match the test to the code');
      // The list fails too, so a script that runs the list first stops there.
      const listed = verify(['--affected', '--list', '--base', 'base']);
      assert.equal(listed.status, 1, listed.out);
      const named = new RegExp(`^ {2}${FROZEN.replaceAll('.', '\\.')}: frozen at ${red.slice(0, 12)} \\(Red: two is two\\), 1 frozen line changed or removed, not approved\\.`, 'm');
      assert.match(listed.out, named);
      assert.match(listed.out, /^ {4}line 4 at the red step: expect\(two\)\.toBe\(2\);$/m);
      assert.match(listed.out, /A run starts none of these until the frozen tests pass\./);
      // The list failed, so it kept no hash, and the gate refuses the affected run.
      const affected = verify(['--affected', '--base', 'base'], noLock);
      assert.equal(affected.status, 1, affected.out);
      assert.doesNotMatch(affected.out, /^ran /m);
      // A full run has no gate: it fails on the frozen test before any command and before the heavy lock.
      const full = verify(['--base', 'base'], noLock);
      assert.equal(full.status, 1, full.out);
      assert.match(full.out, named);
      assert.ok(!full.out.includes('/dev/null'), full.out);
      assert.doesNotMatch(full.out, /^ran /m);
      assert.deepEqual(recorded(), []);

      const hash = git('hash-object', '--', FROZEN);
      writeFileSync(join(work, approvals), `${hash} ${FROZEN} 2026-12-17 the owner said yes\n`);
      git('add', '-A');
      git('commit', '-q', '-m', 'Approve the changed test');
      const { status, out } = listThenVerify(['--affected', '--base', 'base']);
      assert.equal(status, 0, out);
      assert.match(out, /, 1 frozen line changed or removed, approved on this branch on 2026-12-17: the owner said yes$/m);
      assert.match(out, /^ran /m);
    });
  });

  it('fails before any command on a frozen test file that the branch removed', () => {
    onFrozenBranch(({ red }) => {
      git('rm', '-q', FROZEN);
      git('commit', '-q', '-m', 'Drop the test');
      const { status, out } = verify(['--affected', '--list', '--base', 'base']);
      assert.equal(status, 1, out);
      assert.ok(out.includes(`  ${FROZEN}: frozen at ${red.slice(0, 12)} (Red: two is two), removed, not approved.`), out);
      assert.ok(out.includes(`The approval line: deleted ${FROZEN} <date> <reason>`), out);
      const refused = verify(['--base', 'base'], noLock);
      assert.equal(refused.status, 1, refused.out);
      assert.ok(refused.out.includes(`  ${FROZEN}: frozen at ${red.slice(0, 12)} (Red: two is two), removed, not approved.`), refused.out);
      assert.doesNotMatch(refused.out, /^ran /m);
    });
  });

  it('passes a later scenario that only adds tests to a frozen file, with no approval', () => {
    onFrozenBranch(({ red }) => {
      // An import line of its own, and a test below the frozen one: no frozen line changes.
      writeFileSync(join(work, FROZEN), `import { one } from './index.js';\n${FROZEN_TEST}\ntest('one is one', () => {\n  expect(one).toBe(1);\n});\n`);
      git('commit', '-q', '-am', `Red: one is one\n\nRed-step: ${FROZEN}`);
      const { status, out } = listThenVerify(['--affected', '--base', 'base']);
      assert.equal(status, 0, out);
      assert.ok(out.includes(`  ${FROZEN}: frozen at ${red.slice(0, 12)} (Red: two is two), unchanged`), out);
      assert.match(out, /^ran /m);
    });
  });

  it('runs every command from the root, also from a subfolder', { skip: SCRIPTS_DIR === null }, () => {
    const result = spawnSync('node', ['../scripts/verify.mjs', '--base', 'base'], {
      cwd: join(work, 'packages'),
      env,
      encoding: 'utf8',
    });
    const out = result.stdout + result.stderr;
    assert.equal(result.status, 0, out);
    // The script tests' glob found ok.test.mjs, which it misses from the subfolder.
    assert.match(out, /^\S+ pass 1$/m);
  });

  it('reads --base=<ref> as --base <ref>', () => {
    const { status, out } = verify(['--affected', '--list', '--base=base']);
    assert.equal(status, 0, out);
    assert.match(out, /verify: affected since base:/);
  });

  it('refuses --base without a ref, and runs nothing', () => {
    for (const args of [
      ['--affected', '--base'],
      ['--affected', '--base', '--list'],
      ['--affected', '--base', ''],
      ['--affected', '--base='],
    ]) {
      const { status, out } = verify(args);
      assert.equal(status, 1, out);
      assert.match(out, /verify: --base needs a ref/);
      assert.doesNotMatch(out, /^ran /m);
    }
  });

  it('records nothing against a base that does not resolve', () => {
    const { status } = verify(['--affected', '--base', 'origin/nowhere']);
    assert.notEqual(status, 0);
    assert.deepEqual(recorded(), []);
  });

  const SPEC_LINE = '  node tools/spec-checks/bin/spec-checks verify';
  const SPEC_CLI = 'tools/spec-checks/bin/spec-checks';
  const VERIFY = relative(ROOT, join(dirname(HERE), 'verify.mjs'));

  /**
   * Runs `steps` on the branch `spec`. With `cli`, the branch adds a stand-in
   * for the vendored spec-checks CLI, which prints `ran spec-checks <args>` and
   * exits with FAKE_SPEC_STATUS, or 0. With `optIn`, it adds
   * openspec/checks.json. With `checks`, it puts these commands first in
   * CONFIG.checks of the branch's verify.mjs. The merge base has no list of
   * protected configs, so that change passes.
   */
  function onSpecChecksBranch({ cli = true, optIn = false, checks = [] }, steps) {
    git('checkout', '-q', '-b', 'spec');
    try {
      if (cli) {
        mkdirSync(join(work, dirname(SPEC_CLI)), { recursive: true });
        writeFileSync(
          join(work, SPEC_CLI),
          "console.log(`ran spec-checks ${process.argv.slice(2).join(' ')}`);\n" +
            'process.exitCode = Number(process.env.FAKE_SPEC_STATUS ?? 0);\n',
        );
      }
      if (optIn) {
        mkdirSync(join(work, 'openspec'), { recursive: true });
        writeFileSync(join(work, 'openspec/checks.json'), '{}\n');
      }
      if (checks.length > 0) {
        const code = readFileSync(join(work, VERIFY), 'utf8');
        const start = /^([ \t]*checks: \[)/m;
        assert.match(code, start, `found no CONFIG.checks in ${VERIFY} to put a check in`);
        const added = checks.map((command) => JSON.stringify(command)).join(', ');
        writeFileSync(join(work, VERIFY), code.replace(start, `$1${added},`));
      }
      git('add', '-A');
      git('commit', '-q', '-m', 'Vendor the spec checks');
      steps();
    } finally {
      git('checkout', '-q', '-f', 'main');
      git('branch', '-q', '-D', 'spec');
    }
  }

  /** The commands that a list names, in order. */
  const listed = (out) => {
    const lines = out.split('\n');
    const start = lines.indexOf('verify: this run starts, in order:');
    if (start < 0) return [];
    const end = lines.findIndex((line, at) => at > start && !line.startsWith('  '));
    return lines.slice(start + 1, end < 0 ? lines.length : end);
  };
  const ranLines = (out) => out.split('\n').filter((line) => line.startsWith('ran '));

  it('starts no spec checks without tools/spec-checks/bin/spec-checks', () => {
    for (const args of [['--list'], ['--affected', '--list']]) {
      const { status, out } = verify([...args, '--base', 'base']);
      assert.equal(status, 0, out);
      assert.doesNotMatch(out, /spec-checks/);
    }
    const { status, out } = verify(['--base', 'base']);
    assert.equal(status, 0, out);
    assert.doesNotMatch(out, /spec-checks/);
  });

  it('runs the spec checks after CONFIG.checks and before the tests in a full run, and --list names them', () => {
    onSpecChecksBranch({ checks: [['pnpm', 'run', 'stub-check']] }, () => {
      const list = verify(['--list', '--base', 'base']);
      assert.equal(list.status, 0, list.out);
      const commands = listed(list.out);
      // A full run starts CONFIG.checks, the spec checks, then CONFIG.testAll
      // and, with a scripts folder, CONFIG.testScripts. So the commands after
      // the spec checks are the tests, and the ones before are CONFIG.checks.
      const tests = SCRIPTS_DIR === null ? 1 : 2;
      assert.equal(commands[0], '  pnpm run stub-check', list.out);
      assert.equal(commands.filter((line) => line === SPEC_LINE).length, 1, list.out);
      assert.equal(commands.indexOf(SPEC_LINE), commands.length - tests - 1, list.out);

      const { status, out } = verify(['--base', 'base']);
      assert.equal(status, 0, out);
      const ran = ranLines(out);
      assert.equal(ran[0], 'ran pnpm run stub-check', out);
      assert.ok(ran.indexOf('ran spec-checks verify') > 0, out);
      assert.deepEqual(recorded().map((record) => record.scope), ['full']);
    });
  });

  it('runs the spec checks in an affected run, and --list names them', () => {
    onSpecChecksBranch({}, () => {
      const { status, out } = listThenVerify(['--affected', '--base', 'base']);
      assert.equal(status, 0, out);
      assert.ok(listed(out).includes(SPEC_LINE), out);
      assert.match(out, /^ran spec-checks verify$/m);
      assert.deepEqual(recorded().map((record) => record.scope), ['affected']);
    });
  });

  it('runs the spec checks once when CONFIG.checks already runs them', () => {
    onSpecChecksBranch({ checks: [['node', SPEC_CLI, 'verify']] }, () => {
      const list = verify(['--list', '--base', 'base']);
      assert.equal(list.status, 0, list.out);
      assert.equal(listed(list.out).filter((line) => line === SPEC_LINE).length, 1, list.out);
      const { status, out } = verify(['--base', 'base']);
      assert.equal(status, 0, out);
      assert.equal(ranLines(out).filter((line) => line === 'ran spec-checks verify').length, 1, out);
    });
  });

  it('fails and records nothing when the spec checks fail, and starts no test after them', () => {
    onSpecChecksBranch({}, () => {
      for (const args of [[], ['--affected']]) {
        const { status, out } = listThenVerify([...args, '--base', 'base'], { FAKE_SPEC_STATUS: '1' });
        assert.equal(status, 1, out);
        assert.equal(ranLines(out).at(-1), 'ran spec-checks verify', out);
        assert.deepEqual(recorded(), []);
      }
    });
  });

  it('fails before any command when openspec/checks.json exists and the spec-checks CLI does not', () => {
    onSpecChecksBranch({ cli: false, optIn: true }, () => {
      for (const args of [['--list'], ['--affected', '--list'], []]) {
        const { status, out } = verify([...args, '--base', 'base']);
        assert.equal(status, 1, out);
        assert.match(out, /openspec\/checks\.json exists, but tools\/spec-checks\/bin\/spec-checks does not.*spec-checks vendor/);
        assert.doesNotMatch(out, /^ran /m);
      }
      // The list failed, so it kept no hash, and the gate refuses the affected run.
      const affected = verify(['--affected', '--base', 'base']);
      assert.equal(affected.status, 1, affected.out);
      assert.doesNotMatch(affected.out, /^ran /m);
      assert.deepEqual(recorded(), []);
    });
  });
});
