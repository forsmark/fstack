/**
 * The protected configs. Each scenario runs in a scratch git repository with
 * the template's list, so no file of this repository changes.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  changedKeys,
  checkProtectedConfigs,
  describeProtected,
  globToRegExp,
  guardPaths,
  parseApprovals,
  parseList,
} from './protected-configs.mjs';

const LIST = readFileSync(join(import.meta.dirname, 'protected-configs.txt'), 'utf8');

/** The guard's paths in a scratch repository with the template's layout. */
const PATHS = {
  list: 'scripts/verify/protected-configs.txt',
  approvals: 'scripts/verify/config-approvals.txt',
  guard: ['scripts/verify/protected-configs.mjs', 'scripts/verify/protected-configs.txt', 'scripts/verify.mjs'],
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
 * A repository whose `main` holds `files`, the guard's files with the
 * template's list unless `withList` is false, and an empty approvals file. The
 * checkout is on the branch `work`, made from `main`.
 */
function repo(files, { withList = true } = {}) {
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
  if (withList) {
    write(PATHS.list, LIST);
    write(PATHS.approvals, '# approvals\n');
    write('scripts/verify/protected-configs.mjs', '// the check\n');
  }
  for (const [path, text] of Object.entries(files)) write(path, text);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'Start');
  git('switch', '-q', '-c', 'work');
  const check = () => checkProtectedConfigs({ root, mergeBase: git('merge-base', 'main', 'HEAD'), paths: PATHS });
  const hash = (path) => git('hash-object', '--', path);
  const approve = (path, hashOf = hash(path)) =>
    writeFileSync(
      join(root, PATHS.approvals),
      `${readFileSync(join(root, PATHS.approvals), 'utf8')}${hashOf} ${path} 2026-12-07 the owner said yes\n`,
    );
  const commit = (message = 'Change') => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  return { root, git, write, check, hash, approve, commit };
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

  it('protects the guard itself in the default list', () => {
    const list = parseList(LIST);
    for (const path of [...PATHS.guard, 'eslint.config.base.mjs', '.prettierrc.json', '.editorconfig', 'apps/web/tsconfig.json']) {
      assert.ok(list.some((entry) => entry.test.test(path)), path);
    }
    assert.ok(!list.some((entry) => entry.test.test(PATHS.approvals)), 'the approvals are no config');
  });

  it('reads an approval as hash, path, date and reason', () => {
    const [one, ...rest] = parseApprovals('# head\nabc123 tsconfig.json 2026-12-07 the owner said yes\n\n');
    assert.equal(rest.length, 0);
    assert.deepEqual({ ...one, line: undefined }, { hash: 'abc123', path: 'tsconfig.json', date: '2026-12-07', reason: 'the owner said yes', line: undefined });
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
    assert.match(lines.at(-1), /without the owner's approval, so verify fails/);
  });
});

describe('guardPaths', () => {
  it('names the list, the approvals, this module and verify.mjs from the root', () => {
    const root = join(import.meta.dirname, '..', '..');
    const paths = guardPaths(root);
    const folder = paths.list.slice(0, paths.list.lastIndexOf('/'));
    assert.equal(paths.approvals, `${folder}/config-approvals.txt`);
    assert.deepEqual(paths.guard, [`${folder}/protected-configs.mjs`, paths.list, `${folder.slice(0, folder.lastIndexOf('/') + 1)}verify.mjs`]);
  });
});
