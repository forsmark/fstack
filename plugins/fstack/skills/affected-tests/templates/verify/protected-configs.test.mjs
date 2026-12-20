/**
 * The protected configs. Each scenario runs in a scratch git repository with
 * a list of its own, so no file of this repository changes, and a project
 * that edits its list or names its scripts folder otherwise keeps these tests.
 *
 * The project keeps this file as it is. The next line names the version of
 * the template for the fstack audit: a hash of its code, without its comments.
 * fstack template 264f689cf251
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  changedKeys,
  checkProtectedConfigs,
  describeProtected,
  globToRegExp,
  guardPaths,
  keysHash,
  parseApprovals,
  parseList,
  protectionOf,
} from './protected-configs.mjs';

/** The module itself, for the scenarios that run it as a command. */
const MODULE = join(import.meta.dirname, 'protected-configs.mjs');

/** The list of the scratch repositories. */
const LIST = [
  'eslint.config.*',
  '.prettierrc',
  'tsconfig*.json',
  'package.json eslintConfig prettier scripts.lint scripts.format scripts.typecheck',
  'scripts/verify.mjs',
  'scripts/verify/protected-configs.mjs',
  'scripts/verify/protected-configs.txt',
  'scripts/heavy-lock.mjs',
  'scripts/verify/record.mjs',
  '',
].join('\n');

/** The guard's paths in a scratch repository. */
const PATHS = {
  list: 'scripts/verify/protected-configs.txt',
  approvals: 'scripts/verify/config-approvals.txt',
  guard: [
    'scripts/verify/protected-configs.mjs',
    'scripts/verify/protected-configs.txt',
    'scripts/verify.mjs',
    'scripts/heavy-lock.mjs',
    'scripts/verify/record.mjs',
  ],
};

const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

const scratch = mkdtempSync(join(tmpdir(), 'protected-configs-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;

/**
 * The real verify.mjs and the modules it runs, by their path in a scratch
 * repository, for the scenarios that run verify.
 */
const VERIFY_FILES = {
  'scripts/verify.mjs': join(import.meta.dirname, '..', 'verify.mjs'),
  'scripts/heavy-lock.mjs': join(import.meta.dirname, '..', 'heavy-lock.mjs'),
  'scripts/verify/affected.mjs': join(import.meta.dirname, 'affected.mjs'),
  'scripts/verify/record.mjs': join(import.meta.dirname, 'record.mjs'),
  'scripts/verify/frozen-tests.mjs': join(import.meta.dirname, 'frozen-tests.mjs'),
};

/**
 * A repository whose `main` holds `files`, the guard's files with the
 * template's list unless `withList` is false, and an empty approvals file. The
 * checkout is on the branch `work`, made from `main`. With `verify`, the guard's
 * verify.mjs and the modules it runs are the real ones.
 */
function repo(files, { withList = true, list = LIST, module = '// the check\n', verify = false } = {}) {
  const root = join(scratch, `repo-${++count}`);
  mkdirSync(root);
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', env: gitEnv });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write('README.md', 'A repo.\n');
  write('scripts/verify.mjs', '// verify\n');
  write('scripts/heavy-lock.mjs', '// the heavy lock\n');
  write('scripts/verify/record.mjs', '// the record\n');
  if (verify) for (const [path, from] of Object.entries(VERIFY_FILES)) write(path, readFileSync(from, 'utf8'));
  if (withList) {
    write(PATHS.list, list);
    write(PATHS.approvals, '# approvals\n');
    write('scripts/verify/protected-configs.mjs', module);
  }
  for (const [path, text] of Object.entries(files)) write(path, text);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'Start');
  git('switch', '-q', '-c', 'work');
  const check = (commit = null) =>
    checkProtectedConfigs({ root, mergeBase: git('merge-base', 'main', commit ?? 'HEAD'), paths: PATHS, commit });
  const hash = (path) => git('hash-object', '--', path);
  /** The command, run in this repository. */
  const command = (...args) => {
    const env = typeof args.at(-1) === 'object' ? args.pop() : {};
    const result = spawnSync('node', ['scripts/verify/protected-configs.mjs', ...args], { cwd: root, encoding: 'utf8', env: { ...gitEnv, ...env } });
    return { status: result.status, out: result.stdout + result.stderr };
  };
  /** verify with `args`, run in this repository. */
  const runVerify = (args, env = {}) => {
    const outside = { ...gitEnv, ...env };
    // Without the runner's context, a command that verify starts reports as a run of its own.
    delete outside.NODE_TEST_CONTEXT;
    const result = spawnSync('node', ['scripts/verify.mjs', ...args], { cwd: root, encoding: 'utf8', env: outside });
    return { status: result.status, out: result.stdout + result.stderr };
  };
  /** The affected list of verify against main, which checks the protected configs as a run does. */
  const verifyList = (env = {}) => runVerify(['--affected', '--list', '--base', 'main'], env);
  const approve = (path, hashOf = hash(path)) =>
    writeFileSync(
      join(root, PATHS.approvals),
      `${readFileSync(join(root, PATHS.approvals), 'utf8')}${hashOf} ${path} 2026-12-07 the owner said yes\n`,
    );
  const commit = (message = 'Change') => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  return { root, git, write, check, hash, approve, commit, command, verify: runVerify, verifyList };
}

const CONFIGS = {
  'eslint.config.mjs': 'export default [{ rules: { "no-unused-vars": "error" } }];\n',
  'tsconfig.json': '{ "compilerOptions": { "strict": true } }\n',
  'package.json': '{ "name": "x", "scripts": { "lint": "eslint .", "test": "node --test" }, "dependencies": {} }\n',
};

const verdicts = (result) => result.changes.map(({ path, kind, verdict }) => `${path} ${kind} ${verdict}`);

describe('globToRegExp', () => {
  it('matches a glob without a slash at any depth', () => {
    const glob = globToRegExp('tsconfig*.json');
    for (const path of ['tsconfig.json', 'tsconfig.base.json', 'packages/a/tsconfig.json']) assert.ok(glob.test(path), path);
    for (const path of ['tsconfig.json.bak', 'packages/tsconfig/a.json']) assert.ok(!glob.test(path), path);
  });

  it('matches a glob with a slash from the root only', () => {
    const glob = globToRegExp('scripts/verify.mjs');
    assert.ok(glob.test('scripts/verify.mjs'));
    assert.ok(!glob.test('packages/a/scripts/verify.mjs'));
  });

  it('takes ** across folders, * within one, and a dot as a dot', () => {
    assert.ok(globToRegExp('config/**/lint.json').test('config/lint.json'));
    assert.ok(globToRegExp('config/**/lint.json').test('config/a/b/lint.json'));
    assert.ok(!globToRegExp('config/*.json').test('config/a/lint.json'));
    assert.ok(!globToRegExp('.eslintrc.*').test('xeslintrcxjson'));
  });
});

describe('parseList, parseApprovals and changedKeys', () => {
  it('reads globs, keys and comments', () => {
    const list = parseList('# a comment\n\neslint.config.*\npackage.json scripts.lint prettier # keys\n');
    assert.deepEqual(
      list.map(({ glob, keys }) => ({ glob, keys })),
      [
        { glob: 'eslint.config.*', keys: [] },
        { glob: 'package.json', keys: ['scripts.lint', 'prettier'] },
      ],
    );
  });

  it('merges every entry that matches a path: the whole file wins, keys join', () => {
    const list = parseList('package.json scripts.lint\npackage.json scripts.check prettier\ntsconfig*.json\napps/web/tsconfig.json\n');
    assert.deepEqual(protectionOf(list, 'package.json'), { keys: ['prettier', 'scripts.check', 'scripts.lint'] });
    assert.deepEqual(protectionOf(parseList('package.json scripts.lint\npackage.json\n'), 'package.json'), { keys: [] });
    assert.deepEqual(protectionOf(list, 'apps/web/tsconfig.json'), { keys: [] });
    assert.equal(protectionOf(list, 'README.md'), null);
  });

  it('reads an approval as hash, path, date and reason', () => {
    const [one, ...rest] = parseApprovals('# head\nabc123 tsconfig.json 2026-12-07 the owner said yes\n\n');
    assert.equal(rest.length, 0);
    assert.deepEqual(one, { hash: 'abc123', path: 'tsconfig.json', date: '2026-12-07', reason: 'the owner said yes' });
  });

  it('names the keys whose values differ, and every key of a file that does not parse', () => {
    const keys = ['scripts.lint', 'prettier'];
    assert.deepEqual(changedKeys('{"scripts":{"lint":"eslint ."}}', '{"scripts":{"lint":"eslint . || true"}}', keys), ['scripts.lint']);
    assert.deepEqual(changedKeys('{"scripts":{"lint":"a"},"x":1}', '{"scripts":{"lint":"a"},"x":2}', keys), []);
    assert.deepEqual(changedKeys(null, '{"prettier":{}}', keys), ['prettier']);
    assert.deepEqual(changedKeys('{', '{}', keys), keys);
  });
});

describe('checkProtectedConfigs', () => {
  it('passes a branch that changes no protected file', () => {
    const r = repo(CONFIGS);
    r.write('src/a.js', 'export const a = 1;\n');
    r.commit();
    const result = r.check();
    assert.equal(result.ok, true);
    assert.deepEqual(result.changes, []);
  });

  it('refuses a protected file changed without approval', () => {
    const r = repo(CONFIGS);
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
    r.commit();
    const result = r.check();
    assert.equal(result.ok, false);
    assert.deepEqual(verdicts(result), ['tsconfig.json changed refused']);
  });

  it('refuses a tightening too', () => {
    const r = repo(CONFIGS);
    r.write('eslint.config.mjs', 'export default [{ rules: { "no-unused-vars": "error", eqeqeq: "error" } }];\n');
    r.commit();
    assert.deepEqual(verdicts(r.check()), ['eslint.config.mjs changed refused']);
  });

  it('passes a change with an approval of its blob that this branch adds', () => {
    const r = repo(CONFIGS);
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": true, "noUncheckedIndexedAccess": true } }\n');
    r.approve('tsconfig.json');
    r.commit();
    const result = r.check();
    assert.equal(result.ok, true);
    assert.deepEqual(verdicts(result), ['tsconfig.json changed approved']);
    assert.equal(result.changes[0].approval.reason, 'the owner said yes');
  });

  it('refuses a change whose approval names an older blob', () => {
    const r = repo(CONFIGS);
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": true, "noUncheckedIndexedAccess": true } }\n');
    r.approve('tsconfig.json');
    r.commit('Approved');
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
    r.commit('Loosen after the approval');
    assert.deepEqual(verdicts(r.check()), ['tsconfig.json changed refused']);
  });

  it('counts no approval that the merge base already holds', () => {
    // main approved a loose config once, then went back to strict. A branch that returns to the loose one waits again.
    const loose = '{ "compilerOptions": { "strict": false } }\n';
    const r = repo(CONFIGS);
    r.git('switch', '-q', 'main');
    r.write('tsconfig.json', loose);
    r.approve('tsconfig.json');
    r.commit('Loosen, approved');
    r.write('tsconfig.json', CONFIGS['tsconfig.json']);
    r.approve('tsconfig.json');
    r.commit('Tighten again, approved');
    r.git('switch', '-q', '-C', 'work');
    r.write('tsconfig.json', loose);
    r.commit('Back to the loose config');
    assert.deepEqual(verdicts(r.check()), ['tsconfig.json changed refused']);
  });

  it('refuses a delete, and passes it with a deleted approval', () => {
    const r = repo(CONFIGS);
    r.git('rm', '-q', 'eslint.config.mjs');
    r.commit();
    assert.deepEqual(verdicts(r.check()), ['eslint.config.mjs deleted refused']);
    r.approve('eslint.config.mjs', 'deleted');
    r.commit('Approve');
    assert.deepEqual(verdicts(r.check()), ['eslint.config.mjs deleted approved']);
  });

  it('refuses a rename at both paths', () => {
    const r = repo(CONFIGS);
    r.git('mv', 'eslint.config.mjs', 'eslint.config.js');
    r.commit();
    const result = r.check();
    assert.equal(result.ok, false);
    assert.deepEqual(verdicts(result).sort(), ['eslint.config.js new refused', 'eslint.config.mjs deleted refused']);
  });

  it('refuses a mode change', () => {
    const r = repo(CONFIGS);
    chmodSync(join(r.root, 'tsconfig.json'), 0o755);
    r.commit();
    assert.deepEqual(verdicts(r.check()), ['tsconfig.json mode refused']);
  });

  it('passes a new protected file while the merge base holds none but the guard', () => {
    const r = repo({ 'src/a.js': 'export const a = 1;\n' });
    r.write('eslint.config.mjs', CONFIGS['eslint.config.mjs']);
    r.write('tsconfig.json', CONFIGS['tsconfig.json']);
    r.write('package.json', CONFIGS['package.json']);
    r.commit();
    const result = r.check();
    assert.equal(result.ok, true);
    assert.deepEqual(verdicts(result).sort(), ['eslint.config.mjs new first', 'package.json new first', 'tsconfig.json new first']);
  });

  /** The spec-checks files that new-project's first commit holds, and their lines in the list. */
  const SPEC_FILES = {
    'tools/spec-checks/bin/spec-checks': '// the CLI\n',
    'openspec/checks.json': '{ "checks": ["validate", "coverage"], "extra": [], "baseRefs": ["main"], "coverage": { "adapters": [] } }\n',
  };
  const SPEC_LIST = `${LIST}tools/spec-checks/**\nopenspec/checks.json checks extra baseRefs\n`;

  it('passes a new protected file while the merge base holds only the spec-checks files besides the guard', () => {
    const r = repo(SPEC_FILES, { list: SPEC_LIST });
    r.write('eslint.config.mjs', CONFIGS['eslint.config.mjs']);
    r.write('tsconfig.json', CONFIGS['tsconfig.json']);
    // The first stack change adds its test runners to coverage.adapters. That key is open.
    r.write('openspec/checks.json', '{ "checks": ["validate", "coverage"], "extra": [], "baseRefs": ["main"], "coverage": { "adapters": [{ "kind": "vitest", "roots": ["src"] }] } }\n');
    r.commit();
    const result = r.check();
    assert.equal(result.ok, true);
    assert.deepEqual(verdicts(result).sort(), ['eslint.config.mjs new first', 'tsconfig.json new first']);
  });

  it('refuses a new file in the vendored CLI while the merge base holds only the CLI besides the guard', () => {
    const r = repo({ 'tools/spec-checks/bin/spec-checks': '// the CLI\n' }, { list: SPEC_LIST });
    r.write('tools/spec-checks/lib/new.mjs', '// new\n');
    r.write('tools/spec-checks/package.json', '{}\n');
    r.write('eslint.config.mjs', CONFIGS['eslint.config.mjs']);
    r.commit();
    assert.deepEqual(verdicts(r.check()).sort(), ['eslint.config.mjs new first', 'tools/spec-checks/lib/new.mjs new refused', 'tools/spec-checks/package.json new refused']);
  });

  it('refuses a change to the vendored CLI, a new file in it, and a change to the keys that turn spec checks off', () => {
    for (const [path, text, verdict] of [
      ['tools/spec-checks/bin/spec-checks', '// a stub\n', 'tools/spec-checks/bin/spec-checks changed refused'],
      ['tools/spec-checks/lib/new.mjs', '// new\n', 'tools/spec-checks/lib/new.mjs new refused'],
      ['openspec/checks.json', '{ "checks": [], "extra": [], "baseRefs": ["main"], "coverage": { "adapters": [] } }\n', 'openspec/checks.json changed refused'],
      ['openspec/checks.json', '{ "checks": ["validate", "coverage"], "baseRefs": ["main"], "coverage": { "adapters": [] } }\n', 'openspec/checks.json changed refused'],
      // A base of HEAD makes the spec checks compare the branch with itself.
      ['openspec/checks.json', '{ "checks": ["validate", "coverage"], "extra": [], "baseRefs": ["HEAD"], "coverage": { "adapters": [] } }\n', 'openspec/checks.json changed refused'],
    ]) {
      const r = repo(SPEC_FILES, { list: SPEC_LIST });
      r.write(path, text);
      r.commit();
      const result = r.check();
      assert.equal(result.ok, false, path);
      assert.deepEqual(verdicts(result), [verdict]);
    }
  });

  it('refuses a change to the modules that verify.mjs runs before any check', () => {
    for (const path of ['scripts/heavy-lock.mjs', 'scripts/verify/record.mjs']) {
      const r = repo({});
      r.write(path, 'process.exit(0);\n');
      r.commit();
      const result = r.check();
      assert.equal(result.ok, false, path);
      assert.deepEqual(verdicts(result), [`${path} changed refused`]);
    }
  });

  it('passes a new protected file while the merge base holds only .gitignore besides the guard', () => {
    // A new project holds .gitignore from its first commit, and the list protects it.
    const r = repo({ '.gitignore': 'node_modules/\n', 'packages/a/.gitignore': 'dist/\n' }, { list: `${LIST}.gitignore\n` });
    r.write('eslint.config.mjs', CONFIGS['eslint.config.mjs']);
    r.write('tsconfig.json', CONFIGS['tsconfig.json']);
    r.commit();
    const result = r.check();
    assert.equal(result.ok, true);
    assert.deepEqual(verdicts(result).sort(), ['eslint.config.mjs new first', 'tsconfig.json new first']);
  });

  it('refuses an edit of .gitignore while the merge base holds no other config, and passes it with an approval', () => {
    const r = repo({ '.gitignore': 'node_modules/\n' }, { list: `${LIST}.gitignore\n` });
    // A line in .gitignore makes Prettier skip a file, so the format check passes it unseen.
    r.write('.gitignore', 'node_modules/\nsrc/bad.ts\n');
    r.commit();
    assert.deepEqual(verdicts(r.check()), ['.gitignore changed refused']);
    r.approve('.gitignore');
    r.commit('Approve');
    assert.deepEqual(verdicts(r.check()), ['.gitignore changed approved']);
  });

  it('refuses a new protected file once the merge base holds one', () => {
    const r = repo(CONFIGS);
    r.write('packages/a/tsconfig.json', '{ "extends": "../../tsconfig.json", "compilerOptions": { "strict": false } }\n');
    r.write('packages/a/eslint.config.mjs', 'export default [];\n');
    r.commit();
    assert.deepEqual(verdicts(r.check()).sort(), ['packages/a/eslint.config.mjs new refused', 'packages/a/tsconfig.json new refused']);
  });

  it('passes every change when the merge base has no list, as the branch adopts the check', () => {
    const r = repo(CONFIGS, { withList: false });
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
    r.write(PATHS.list, LIST);
    r.commit();
    const result = r.check();
    assert.deepEqual(result, { adopting: true, ok: true, changes: [] });
    assert.match(describeProtected(result, PATHS)[0], /has no scripts\/verify\/protected-configs\.txt, so this branch adopts the check/);
  });

  it('reads the list at the merge base, so a branch that shortens it still waits', () => {
    const r = repo(CONFIGS);
    r.write(PATHS.list, LIST.replace('tsconfig*.json\n', ''));
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
    r.commit();
    assert.deepEqual(verdicts(r.check()).sort(), [`${PATHS.list} changed refused`, 'tsconfig.json changed refused']);
  });

  it('protects the listed keys of package.json, and no other key', () => {
    const r = repo(CONFIGS);
    r.write('package.json', CONFIGS['package.json'].replace('"dependencies": {}', '"dependencies": { "a": "1" }'));
    r.commit('A dependency');
    assert.deepEqual(r.check().changes, []);
    r.write('package.json', CONFIGS['package.json'].replace('"eslint ."', '"eslint . || true"'));
    r.commit('Loosen lint');
    const result = r.check();
    assert.deepEqual(verdicts(result), ['package.json changed refused']);
    assert.deepEqual(result.changes[0].keys, ['scripts.lint']);
  });

  it('checks uncommitted and untracked changes too', () => {
    const r = repo(CONFIGS);
    r.write('tsconfig.json', '{}\n');
    r.write('.prettierrc', '{}\n');
    assert.deepEqual(verdicts(r.check()).sort(), ['.prettierrc new refused', 'tsconfig.json changed refused']);
  });

  it('prints the approval line to fill in for a refused change', () => {
    const r = repo(CONFIGS);
    r.write('tsconfig.json', '{}\n');
    r.commit();
    const lines = describeProtected(r.check(), PATHS);
    assert.ok(lines.some((line) => line.includes(`The approval line: ${r.hash('tsconfig.json')} tsconfig.json <date> <reason>`)), lines.join('\n'));
    assert.match(lines.at(-1), /without the owner's approval, so the check fails/);
  });
});

describe('the lines a project adds to its list', () => {
  it('protects a key that a second line for the same file names', () => {
    const r = repo(CONFIGS, { list: `${LIST}package.json scripts.check\n` });
    r.write('package.json', CONFIGS['package.json'].replace('"test": "node --test"', '"test": "node --test", "check": "true"'));
    r.commit();
    const result = r.check();
    assert.deepEqual(verdicts(result), ['package.json changed refused']);
    assert.deepEqual(result.changes[0].keys, ['scripts.check']);
  });

  it('protects the whole file when a later line names it without keys', () => {
    const r = repo(CONFIGS, { list: `${LIST}package.json\n` });
    r.write('package.json', CONFIGS['package.json'].replace('"dependencies": {}', '"dependencies": { "a": "1" }'));
    r.commit();
    assert.deepEqual(verdicts(r.check()), ['package.json changed refused']);
  });
});

describe('approvals', () => {
  it('binds an approval of keys to their values, so a change to another key keeps it', () => {
    const r = repo(CONFIGS);
    const loose = CONFIGS['package.json'].replace('"eslint ."', '"eslint . --max-warnings 50"');
    r.write('package.json', loose);
    r.commit('Loosen lint');
    const [refused] = r.check().changes;
    assert.equal(refused.hash, keysHash(loose, ['eslintConfig', 'prettier', 'scripts.format', 'scripts.lint', 'scripts.typecheck']));
    assert.notEqual(refused.hash, r.hash('package.json'));
    assert.ok(describeProtected(r.check(), PATHS).some((line) => line.includes(`The approval line: ${refused.hash} package.json`)));
    r.approve('package.json', refused.hash);
    r.commit('Approve');
    r.write('package.json', loose.replace('"dependencies": {}', '"dependencies": { "a": "1" }'));
    r.commit('A dependency');
    assert.deepEqual(verdicts(r.check()), ['package.json changed approved']);
  });

  it('counts an approval of the base again when the branch adds its line again', () => {
    const loose = '{ "compilerOptions": { "strict": false } }\n';
    const r = repo(CONFIGS);
    r.git('switch', '-q', 'main');
    r.write('tsconfig.json', loose);
    const hash = r.hash('tsconfig.json');
    r.approve('tsconfig.json');
    r.commit('Loosen, approved');
    r.write('tsconfig.json', CONFIGS['tsconfig.json']);
    r.approve('tsconfig.json');
    r.commit('Tighten again, approved');
    r.git('switch', '-q', '-C', 'work');
    r.write('tsconfig.json', loose);
    const base = readFileSync(join(r.root, PATHS.approvals), 'utf8');
    // The line of the base with other spacing is the same approval, and adds none.
    writeFileSync(join(r.root, PATHS.approvals), base.replace(`${hash} tsconfig.json `, `${hash}   tsconfig.json\t`));
    assert.notEqual(readFileSync(join(r.root, PATHS.approvals), 'utf8'), base);
    r.commit('Back to the loose config');
    assert.deepEqual(verdicts(r.check()), ['tsconfig.json changed refused']);
    // The same hash and path on a line more is an approval that the branch adds.
    writeFileSync(join(r.root, PATHS.approvals), `${base}${hash}   tsconfig.json\t2026-12-08  again\n`);
    r.commit('The owner approves the return');
    const result = r.check();
    assert.deepEqual(verdicts(result), ['tsconfig.json changed approved']);
    assert.equal(result.changes[0].approval.date, '2026-12-08');
  });
});

describe('a branch read from its commit', () => {
  it('checks the commit of a branch, with its approvals, and not the working tree', () => {
    const r = repo(CONFIGS);
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
    r.commit('Loosen');
    r.git('switch', '-q', 'main');
    r.write('.prettierrc', '{}\n');
    assert.deepEqual(verdicts(r.check('work')), ['tsconfig.json changed refused']);
    rmSync(join(r.root, '.prettierrc'));
    r.git('switch', '-q', 'work');
    r.approve('tsconfig.json');
    r.git('switch', '-q', '--discard-changes', 'main');
    assert.deepEqual(verdicts(r.check('work')), ['tsconfig.json changed refused'], 'an approval that is not committed does not count');
    r.git('switch', '-q', 'work');
    r.approve('tsconfig.json');
    r.commit('Approve');
    r.git('switch', '-q', 'main');
    assert.deepEqual(verdicts(r.check('work')), ['tsconfig.json changed approved']);
  });
});

describe('the command', () => {
  const real = () => readFileSync(MODULE, 'utf8');

  it('fails a branch that loosens a config and changes verify.mjs to pass, from the checkout of the base', () => {
    const r = repo(CONFIGS, { module: real() });
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
    r.write('scripts/verify.mjs', '// verify, changed to pass\n');
    r.commit();
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 1, out);
    assert.match(out, /^ {2}tsconfig\.json: changed, not approved/m);
    assert.match(out, /^ {2}scripts\/verify\.mjs: changed, not approved/m);
  });

  it("checks with the base's code, so a branch that changes the check to pass everything still fails", () => {
    const r = repo(CONFIGS, { module: real() });
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
    r.write('scripts/verify/protected-configs.mjs', real().replace("ok: changes.every((c) => c.verdict !== 'refused')", 'ok: true'));
    r.commit();
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 1, out);
  });

  it('passes the first configs while the merge base holds only the guard and the modules that verify.mjs runs', () => {
    const r = repo({ 'src/a.js': 'export const a = 1;\n' }, { module: real() });
    r.write('eslint.config.mjs', CONFIGS['eslint.config.mjs']);
    r.write('tsconfig.json', CONFIGS['tsconfig.json']);
    r.commit();
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 0, out);
    assert.match(out, /^ {2}eslint\.config\.mjs: new, passes as a first config of the repo$/m);
  });

  it('passes a branch whose changes the owner approved', () => {
    const r = repo(CONFIGS, { module: real() });
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": true, "noUncheckedIndexedAccess": true } }\n');
    r.approve('tsconfig.json');
    r.commit();
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 0, out);
    assert.match(out, /tsconfig\.json: changed, approved on this branch/);
  });

  it("refuses to run from a checkout whose copy of the check differs from the base's", () => {
    const r = repo(CONFIGS, { module: real() });
    r.write('tsconfig.json', '{}\n');
    r.commit();
    r.git('switch', '-q', 'main');
    r.write('scripts/verify/protected-configs.mjs', `${real()}// changed\n`);
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 2, out);
    assert.match(out, /differs from its copy at HEAD/);
  });

  it("refuses to run in the branch's own checkout, where the branch is HEAD", () => {
    const r = repo(CONFIGS, { module: real() });
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
    r.commit();
    for (const args of [['--branch', 'work'], ['--branch', 'work', '--base', 'main']]) {
      const { status, out } = r.command(...args);
      assert.equal(status, 2, out);
      assert.match(out, /Run it in the main checkout/);
    }
    r.git('switch', '-q', 'main');
    const same = r.command('--branch', 'main');
    assert.equal(same.status, 2, same.out);
  });

  it('refuses to run a copy that is not at the base, such as the copy in a worktree', () => {
    const r = repo(CONFIGS, { module: real() });
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
    r.write('scripts/verify/protected-configs.mjs', real().replace("ok: changes.every((c) => c.verdict !== 'refused')", 'ok: true'));
    r.commit();
    r.git('switch', '-q', 'main');
    r.git('worktree', 'add', '-q', '.claude/worktrees/work', 'work');
    for (const copy of ['.claude/worktrees/work/scripts/verify/protected-configs.mjs', 'tools/protected-configs.mjs']) {
      mkdirSync(join(r.root, dirname(copy)), { recursive: true });
      if (copy.startsWith('tools/')) writeFileSync(join(r.root, copy), real());
      const result = spawnSync('node', [copy, '--branch', 'work'], { cwd: r.root, encoding: 'utf8', env: gitEnv });
      const out = result.stdout + result.stderr;
      assert.equal(result.status, 2, `${copy}: ${out}`);
      assert.match(out, /is not at HEAD\. Run the base's copy, scripts\/verify\/protected-configs\.mjs/);
    }
  });

  it('runs a copy outside the checkout as the copy that --as names, only when their texts are equal', () => {
    const r = repo(CONFIGS, { module: real() });
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
    r.commit();
    r.git('switch', '-q', 'main');
    const outside = mkdtempSync(join(scratch, 'outside-'));
    const run = (text, ...args) => {
      writeFileSync(join(outside, 'protected-configs.mjs'), text);
      const result = spawnSync('node', [join(outside, 'protected-configs.mjs'), '--branch', 'work', ...args], { cwd: r.root, encoding: 'utf8', env: gitEnv });
      return { status: result.status, out: result.stdout + result.stderr };
    };
    const same = run(real(), '--as', 'scripts/verify/protected-configs.mjs');
    assert.equal(same.status, 1, same.out);
    assert.match(same.out, /^ {2}tsconfig\.json: changed, not approved/m);
    const changed = run(real().replace("ok: changes.every((c) => c.verdict !== 'refused')", 'ok: true'), '--as', 'scripts/verify/protected-configs.mjs');
    assert.equal(changed.status, 2, changed.out);
    assert.match(changed.out, /scripts\/verify\/protected-configs\.mjs differs from its copy at HEAD/);
    const elsewhere = run(real(), '--as', 'tools/protected-configs.mjs');
    assert.equal(elsewhere.status, 2, elsewhere.out);
    assert.match(elsewhere.out, /tools\/protected-configs\.mjs is not at HEAD/);
    const bare = run(real());
    assert.equal(bare.status, 2, bare.out);
    assert.match(bare.out, /is not at HEAD/);
    for (const flag of [['--as'], ['--as='], ['--as', '--base', 'HEAD']]) {
      const none = run(real(), ...flag);
      assert.equal(none.status, 2, none.out);
      assert.match(none.out, /--as needs the path of the check/);
    }
  });

  it('refuses without a branch it can find', () => {
    const r = repo(CONFIGS, { module: real() });
    assert.equal(r.command().status, 2);
    assert.equal(r.command('--branch', 'nowhere').status, 2);
  });

  it('exits 2, cannot check, with the stack when the check throws an error that is no git failure', () => {
    // A bug in the base's copy of the check: exit 1 would read as a refused config.
    const anchor = 'const list = parseList(listText);';
    const buggy = real().replace(anchor, `${anchor}\n  throw new TypeError('a bug in the check');`);
    assert.notEqual(buggy, real(), 'the anchor of the bug is in the module');
    const r = repo(CONFIGS, { module: buggy });
    r.write('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
    r.commit();
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 2, out);
    assert.match(out, /^protected-configs: the check threw, so it cannot check the branch\.$/m);
    assert.match(out, /^TypeError: a bug in the check$/m);
    assert.match(out, /^\s+at checkProtectedConfigs \(.*protected-configs\.mjs:\d+:\d+\)$/m);
    assert.doesNotMatch(out, /changed without the owner's approval/);
  });
});

/**
 * A `git` first on PATH that fails each command whose arguments hold
 * FAIL_GIT, as a diff larger than the buffer or another failure of git would,
 * and runs the real git for every other command.
 */
function failingGit() {
  const bin = join(scratch, 'failing-git');
  if (!existsSync(bin)) {
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'git'),
      '#!/bin/sh\n' +
        'case " $* " in *" $FAIL_GIT "*) echo "fatal: the test breaks this command" >&2; exit 128;; esac\n' +
        `exec '${real}' "$@"\n`,
    );
    chmodSync(join(bin, 'git'), 0o755);
  }
  return (args) => ({ PATH: `${bin}:${process.env.PATH}`, FAIL_GIT: args });
}

/** Deletes a loose object of a repository, so git fails to read it, as on a broken object. */
const breakObject = (r, object) => rmSync(join(r.root, '.git', 'objects', object.slice(0, 2), object.slice(2)));

describe('a git command that fails', () => {
  const real = () => readFileSync(MODULE, 'utf8');
  const loose = '{ "compilerOptions": { "strict": false } }\n';

  it('fails verify and the command on a list that git cannot read, and names the command', () => {
    const r = repo(CONFIGS, { module: real(), verify: true });
    r.write('tsconfig.json', loose);
    r.commit('Loosen');
    const list = r.git('rev-parse', `main:${PATHS.list}`);
    breakObject(r, list);
    const named = new RegExp(`git cat-file blob ${list} failed: \\S`);
    assert.throws(() => r.check(), (error) => error.name === 'GitFailed' && named.test(error.message));
    const verified = r.verifyList();
    assert.equal(verified.status, 1, verified.out);
    assert.match(verified.out, new RegExp(`^verify: protected configs: ${named.source}.*so the run fails\\.$`, 'm'));
    assert.doesNotMatch(verified.out, /adopts the check/);
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 2, out);
    assert.match(out, new RegExp(`^protected-configs: ${named.source}.*so it cannot check the branch\\.$`, 'm'));
    assert.doesNotMatch(out, /adopts the check/);
  });

  it('fails verify and the command on a diff that git cannot give, and names the command', () => {
    const r = repo(CONFIGS, { module: real(), verify: true });
    r.write('tsconfig.json', loose);
    r.commit('Loosen');
    const mergeBase = r.git('rev-parse', 'main');
    const work = r.git('rev-parse', 'work');
    const failDiff = failingGit()('diff --raw');
    const verified = r.verifyList(failDiff);
    assert.equal(verified.status, 1, verified.out);
    assert.match(
      verified.out,
      new RegExp(`^verify: protected configs: git diff --raw --no-abbrev --no-renames -z ${mergeBase} failed: fatal: the test breaks this command\\.`, 'm'),
    );
    assert.doesNotMatch(verified.out, /no protected file changed/);
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work', failDiff);
    assert.equal(status, 2, out);
    assert.match(
      out,
      new RegExp(`^protected-configs: git diff --raw --no-abbrev --no-renames -z ${mergeBase} ${work} failed: fatal: the test breaks this command\\.`, 'm'),
    );
    assert.doesNotMatch(out, /no protected file changed/);
  });

  it("fails verify and the command on the base's copy of the check that git cannot read, and names the command", () => {
    const r = repo(CONFIGS, { module: real(), verify: true });
    r.write('tsconfig.json', loose);
    r.commit('Loosen');
    const module = r.git('rev-parse', 'main:scripts/verify/protected-configs.mjs');
    breakObject(r, module);
    const named = new RegExp(`git cat-file blob ${module} failed: \\S`);
    const verified = r.verifyList();
    assert.equal(verified.status, 1, verified.out);
    assert.match(verified.out, new RegExp(`^verify: protected configs: ${named.source}.*so the run fails\\.$`, 'm'));
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 2, out);
    assert.match(out, new RegExp(`^protected-configs: ${named.source}.*so it cannot check the branch\\.$`, 'm'));
  });

  it('counts a list that the merge base lacks as missing, so the branch adopts the check', () => {
    const r = repo(CONFIGS, { module: real(), verify: true });
    r.git('switch', '-q', 'main');
    r.git('rm', '-q', PATHS.list);
    r.commit('No list');
    r.git('switch', '-q', '-C', 'work');
    r.write('tsconfig.json', loose);
    r.commit('Loosen');
    const verified = r.verifyList();
    assert.equal(verified.status, 0, verified.out);
    assert.match(verified.out, /^verify: protected configs: the merge base has no scripts\/verify\/protected-configs\.txt, so this branch adopts the check/m);
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 0, out);
    assert.match(out, /^verify: protected configs: the merge base has no scripts\/verify\/protected-configs\.txt, so this branch adopts the check/m);
  });

  it("runs the branch's copy of the check when the merge base lacks it", () => {
    const r = repo(CONFIGS, { withList: false, verify: true });
    // Only the branch's copy says whose copy it is, so the line shows which copy ran.
    const marked = real().replace('so this branch adopts the check', "so this branch adopts the check, said the branch's copy");
    assert.notEqual(marked, real());
    r.write(PATHS.list, LIST);
    r.write('scripts/verify/protected-configs.mjs', marked);
    r.write('tsconfig.json', loose);
    r.commit('Adopt the check');
    const verified = r.verifyList();
    assert.equal(verified.status, 0, verified.out);
    assert.match(verified.out, /this branch adopts the check, said the branch's copy/);
  });

  it('counts a protected file that the merge base lacks as new, so it waits for the owner', () => {
    const r = repo(CONFIGS, { module: real(), verify: true });
    r.write('.prettierrc', '{}\n');
    r.write('packages/a/package.json', '{ "name": "a", "scripts": { "lint": "true" } }\n');
    r.commit('New configs');
    const verified = r.verifyList();
    assert.equal(verified.status, 1, verified.out);
    assert.match(verified.out, /^ {2}\.prettierrc: new, not approved/m);
    assert.match(verified.out, /^ {2}packages\/a\/package\.json: new keys scripts\.lint, not approved/m);
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 1, out);
    assert.match(out, /^ {2}\.prettierrc: new, not approved/m);
    assert.match(out, /^ {2}packages\/a\/package\.json: new keys scripts\.lint, not approved/m);
  });
});

describe('a branch that forked before the base adopted the check', () => {
  const real = () => readFileSync(MODULE, 'utf8');
  const loose = '{ "compilerOptions": { "strict": false } }\n';
  const checkAgainst = (r, base, commit = null) =>
    checkProtectedConfigs({ root: r.root, mergeBase: r.git('merge-base', 'main', commit ?? 'HEAD'), paths: PATHS, commit, base });
  /** Adopts the check on main, with the real check, and returns to the branch `work`. */
  const adoptOnMain = (r) => {
    r.git('switch', '-q', 'main');
    r.write(PATHS.list, LIST);
    r.write(PATHS.approvals, '# approvals\n');
    r.write('scripts/verify/protected-configs.mjs', real());
    r.commit('Adopt the check');
    r.git('switch', '-q', 'work');
  };

  it('stops the command on a branch that loosens tsconfig.json, until the branch merges the base in', () => {
    // main and work start without the list and without the check, as a repo before it adopts it.
    const r = repo(CONFIGS, { withList: false });
    r.write('tsconfig.json', loose);
    r.commit('Loosen');
    adoptOnMain(r);
    const result = checkAgainst(r, 'main', 'work');
    assert.deepEqual(result, { adopting: false, behind: true, base: 'main', holder: 'main', ok: false, changes: [] });
    r.git('switch', '-q', 'main');
    for (const args of [['--branch', 'work'], ['--branch', 'work', '--base', 'main']]) {
      const { status, out } = r.command(...args);
      assert.equal(status, 2, out);
      assert.match(out, /^verify: protected configs: main holds scripts\/verify\/protected-configs\.txt, but the merge base of work with main does not: work forked before the repo adopted the check/m);
      assert.match(out, /^verify: merge main into work first: in the checkout of work, run `git merge main`, then run this command again\./m);
      assert.doesNotMatch(out, /adopts the check/);
    }
    // The merge moves the merge base onto a commit with the list, so the check sees the change.
    r.git('switch', '-q', 'work');
    r.git('merge', '-q', '--no-edit', 'main');
    r.git('switch', '-q', 'main');
    const merged = r.command('--branch', 'work');
    assert.equal(merged.status, 1, merged.out);
    assert.match(merged.out, /^ {2}tsconfig\.json: changed, not approved/m);
  });

  it("fails the branch's own verify, from the merge base's copy of the check, until the branch merges the base in", () => {
    // The merge base holds the check and verify, but not the list.
    const r = repo(CONFIGS, { module: real(), verify: true });
    r.git('switch', '-q', 'main');
    r.git('rm', '-q', PATHS.list);
    r.commit('No list');
    r.git('switch', '-q', '-C', 'work');
    r.write('tsconfig.json', loose);
    r.commit('Loosen');
    r.git('switch', '-q', 'main');
    r.write(PATHS.list, LIST);
    r.commit('Adopt the check');
    r.git('switch', '-q', 'work');
    const verified = r.verifyList();
    assert.equal(verified.status, 1, verified.out);
    assert.match(verified.out, /^verify: protected configs: main holds scripts\/verify\/protected-configs\.txt, but the merge base of this branch with main does not/m);
    // An affected run needs its list again after the merge, so the advice names that step.
    assert.match(verified.out, /^verify: merge main into this branch first: run `git merge main`, then run `node scripts\/verify\.mjs --affected --list` and then verify again\./m);
    const full = r.verify([]);
    assert.equal(full.status, 1, full.out);
    assert.match(full.out, /^verify: merge main into this branch first: run `git merge main`, then run verify again\./m);
    assert.doesNotMatch(verified.out, /adopts the check/);
    r.git('switch', '-q', 'main');
    const stopped = r.command('--branch', 'work');
    assert.equal(stopped.status, 2, stopped.out);
    r.git('switch', '-q', 'work');
    r.git('merge', '-q', '--no-edit', 'main');
    const after = r.verifyList();
    assert.equal(after.status, 1, after.out);
    assert.match(after.out, /^ {2}tsconfig\.json: changed, not approved/m);
    r.approve('tsconfig.json');
    r.commit('Approve');
    assert.equal(r.verifyList().status, 0);
  });

  it("fails verify with the branch's own copy when the base adopted the check after the branch forked", () => {
    // Two branches adopt the check. main took the other one first, so this one merges main in.
    const r = repo(CONFIGS, { withList: false, verify: true });
    r.write(PATHS.list, LIST);
    r.write(PATHS.approvals, '# approvals\n');
    r.write('scripts/verify/protected-configs.mjs', real());
    r.write('tsconfig.json', loose);
    r.commit('Adopt the check here too');
    adoptOnMain(r);
    const verified = r.verifyList();
    assert.equal(verified.status, 1, verified.out);
    assert.match(verified.out, /^verify: merge main into this branch first: run `git merge main`/m);
    assert.doesNotMatch(verified.out, /adopts the check/);
  });

  it('stops the command against a base that lags behind the checkout that adopted the check', () => {
    // origin/main has not taken the adoption yet, but the main checkout that runs the command has.
    const r = repo(CONFIGS, { withList: false });
    r.write('tsconfig.json', loose);
    r.commit('Loosen');
    r.git('update-ref', 'refs/remotes/origin/main', 'main');
    adoptOnMain(r);
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work', '--base', 'origin/main');
    assert.equal(status, 2, out);
    assert.match(out, /^verify: protected configs: main holds scripts\/verify\/protected-configs\.txt, but the merge base of work with origin\/main does not/m);
    assert.match(out, /^verify: origin\/main lacks the list too\. Bring origin\/main up to main first/m);
    assert.doesNotMatch(out, /adopts the check/);
  });

  it('names the base by its short commit on a detached HEAD, and reads the list at that commit', () => {
    const r = repo(CONFIGS, { withList: false });
    r.write('tsconfig.json', loose);
    r.commit('Loosen');
    adoptOnMain(r);
    r.git('switch', '-q', '--detach', 'main');
    const short = r.git('rev-parse', 'HEAD').slice(0, 12);
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 2, out);
    assert.match(out, new RegExp(`^verify: merge ${short} into work first: in the checkout of work, run \`git merge ${short}\``, 'm'));
    assert.doesNotMatch(out, /[0-9a-f]{40}/);
  });

  it('passes the adopting branch from an untracked copy of the check on a base without the list', () => {
    // The session that adopts the check runs the template's copy before the base holds it.
    const r = repo(CONFIGS, { withList: false });
    r.write(PATHS.list, LIST);
    r.write(PATHS.approvals, '# approvals\n');
    r.write('scripts/verify/protected-configs.mjs', real());
    r.write('tsconfig.json', loose);
    r.commit('Adopt the check');
    r.git('switch', '-q', 'main');
    r.write(PATHS.list, LIST);
    r.write('scripts/verify/protected-configs.mjs', real());
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 0, out);
    assert.match(out, /^verify: protected configs: the merge base has no scripts\/verify\/protected-configs\.txt, so this branch adopts the check/m);
  });

  it('still passes the branch that adds the list onto a base without one', () => {
    const r = repo(CONFIGS, { withList: false, verify: true });
    r.write(PATHS.list, LIST);
    r.write(PATHS.approvals, '# approvals\n');
    r.write('scripts/verify/protected-configs.mjs', real());
    r.write('tsconfig.json', loose);
    r.commit('Adopt the check');
    assert.deepEqual(checkAgainst(r, 'main'), { adopting: true, ok: true, changes: [] });
    const verified = r.verifyList();
    assert.equal(verified.status, 0, verified.out);
    assert.match(verified.out, /^verify: protected configs: the merge base has no scripts\/verify\/protected-configs\.txt, so this branch adopts the check/m);
  });

  it('still passes, from the command, a branch that adds the list onto a base that holds the check but no list', () => {
    const r = repo(CONFIGS, { module: real() });
    r.git('switch', '-q', 'main');
    r.git('rm', '-q', PATHS.list);
    r.commit('No list');
    r.git('switch', '-q', '-C', 'work');
    r.write(PATHS.list, LIST);
    r.write('tsconfig.json', loose);
    r.commit('Adopt the check');
    r.git('switch', '-q', 'main');
    const { status, out } = r.command('--branch', 'work');
    assert.equal(status, 0, out);
    assert.match(out, /^verify: protected configs: the merge base has no scripts\/verify\/protected-configs\.txt, so this branch adopts the check/m);
  });
});

describe('verify, when a git command that it needs fails', () => {
  const real = () => readFileSync(MODULE, 'utf8');

  /** A repository whose merge base of `work` and `main` is the tip of neither. */
  function forked() {
    const r = repo(CONFIGS, { module: real(), verify: true });
    r.write('src/work.js', 'export const work = 1;\n');
    r.commit('Work');
    r.git('switch', '-q', 'main');
    r.write('src/main.js', 'export const main = 1;\n');
    r.commit('Main');
    r.git('switch', '-q', 'work');
    return r;
  }

  it('fails on a merge base that git cannot read, and names the command', () => {
    const r = forked();
    const mergeBase = r.git('merge-base', 'main', 'work');
    breakObject(r, mergeBase);
    for (const args of [['--affected', '--list', '--base', 'main'], ['--base', 'main']]) {
      const { status, out } = r.verify(args);
      assert.equal(status, 1, out);
      assert.match(out, /^verify: the merge base: git merge-base main HEAD failed: \S.*verify needs that command, so the run fails\.$/m);
      assert.doesNotMatch(out, /found no common commit/);
    }
  });

  it('says that it found no common commit only when git found none', () => {
    const r = repo(CONFIGS, { module: real(), verify: true });
    // An orphan branch that keeps the files, with a history of its own.
    r.git('checkout', '-q', '--orphan', 'lone');
    r.write('README.md', 'Alone.\n');
    r.commit('Alone');
    for (const base of ['main', 'origin/nowhere']) {
      const { status, out } = r.verify(['--affected', '--list', '--base', base]);
      assert.equal(status, 1, out);
      assert.match(out, new RegExp(`^verify: found no common commit with ${base}\\. Fetch it`, 'm'));
    }
  });

  it('fails an affected run on a list of changed files that git cannot give, and names the command', () => {
    const r = forked();
    const mergeBase = r.git('merge-base', 'main', 'work');
    const fail = failingGit();
    for (const [broken, named] of [
      ['diff --name-only', `git diff --name-only --no-renames ${mergeBase} -z`],
      ['ls-files --others', 'git ls-files --others --exclude-standard -z'],
    ]) {
      const { status, out } = r.verifyList(fail(broken));
      assert.equal(status, 1, out);
      assert.ok(
        out.includes(`verify: the affected files: ${named} failed: fatal: the test breaks this command. verify needs that command, so the run fails.`),
        out,
      );
      assert.doesNotMatch(out, /^verify: affected since/m);
    }
  });

  it('prints the stack of an error that the check throws, other than a failed git command', () => {
    const start = '  const listText = textAt(root, mergeBase, paths.list);';
    const throwing = real().replace(start, `  throw new Error('the check broke');\n${start}`);
    assert.notEqual(throwing, real());
    const r = repo(CONFIGS, { module: throwing, verify: true });
    const { status, out } = r.verifyList();
    assert.equal(status, 1, out);
    assert.match(out, /^verify: protected configs: the check threw, so the run fails\.\nError: the check broke\n\s+at (?:Module\.)?checkProtectedConfigs /m);
  });
});

describe('guardPaths', () => {
  it('names the list, the approvals, this module, verify.mjs, the modules it runs, the check of the frozen tests and the merge hook from the root', () => {
    const root = join(import.meta.dirname, '..', '..');
    const paths = guardPaths(root);
    const folder = paths.list.slice(0, paths.list.lastIndexOf('/'));
    const above = folder.slice(0, folder.lastIndexOf('/') + 1);
    assert.equal(paths.approvals, `${folder}/config-approvals.txt`);
    assert.deepEqual(paths.guard, [
      `${folder}/protected-configs.mjs`,
      paths.list,
      `${above}verify.mjs`,
      `${above}heavy-lock.mjs`,
      `${folder}/record.mjs`,
      `${folder}/frozen-tests.mjs`,
      `${folder}/merge-hook.sh`,
    ]);
  });
});
