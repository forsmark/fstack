/**
 * The merge hook. Each scenario installs merge-hook.sh, as its header says, in
 * a scratch git repository that holds the real check, and merges a branch
 * there with git itself.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

const HOOK = join(import.meta.dirname, 'merge-hook.sh');
const CHECK = join(import.meta.dirname, 'protected-configs.mjs');

/** The install command from the hook's header. */
const INSTALL = readFileSync(HOOK, 'utf8')
  .split('\n')
  .filter((line) => /^# {3}/.test(line))
  .map((line) => line.slice('#   '.length))
  .join('\n');

const LIST = ['tsconfig*.json', 'scripts/verify/protected-configs.mjs', 'scripts/verify/protected-configs.txt', ''].join('\n');

const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

const scratch = mkdtempSync(join(tmpdir(), 'merge-hook-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;

/**
 * A repository whose `main` holds the real check, its list, a tsconfig.json
 * and the hook, installed. The checkout is on the branch `work`, made from
 * `main`. With `check: false`, `main` holds no check. `check` as a string is
 * the text of `main`'s check.
 */
function repo({ check = true, install = true } = {}) {
  const root = join(scratch, `repo-${++count}`);
  mkdirSync(root);
  const run = (cmd, args, cwd = root) => {
    const result = spawnSync(cmd, args, { cwd, encoding: 'utf8', env: gitEnv });
    return { status: result.status, out: result.stdout + result.stderr };
  };
  const git = (...args) => {
    const result = run('git', args);
    if (result.status !== 0) throw new Error(result.out);
    return result.out.trim();
  };
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commit = (message = 'Change') => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  write('tsconfig.json', '{ "compilerOptions": { "strict": true } }\n');
  write('scripts/verify/merge-hook.sh', readFileSync(HOOK, 'utf8'));
  if (check) {
    write('scripts/verify/protected-configs.mjs', typeof check === 'string' ? check : readFileSync(CHECK, 'utf8'));
    write('scripts/verify/protected-configs.txt', LIST);
    write('scripts/verify/config-approvals.txt', '# approvals\n');
  }
  git('init', '-q', '-b', 'main');
  commit('Start');
  if (install) {
    const installed = run('sh', ['-c', INSTALL]);
    assert.equal(installed.status, 0, installed.out);
  }
  git('switch', '-q', '-c', 'work');
  /** Back on main, with a commit of its own, so a merge cannot fast-forward. */
  const toMain = () => {
    git('switch', '-q', 'main');
    write('README.md', `main ${count}\n`);
    commit('Main moves on');
  };
  const head = () => git('rev-parse', 'HEAD');
  return { root, run, git, write, commit, toMain, head };
}

const LOOSE = '{ "compilerOptions": { "strict": false } }\n';

describe('the merge hook', () => {
  it('installs with the command in its header', () => {
    const r = repo();
    const hook = r.git('rev-parse', '--git-path', 'hooks/prepare-commit-msg');
    assert.equal(readFileSync(join(r.root, hook), 'utf8'), readFileSync(HOOK, 'utf8'));
  });

  it('refuses to install while core.hooksPath names a folder, and writes no hook', () => {
    const r = repo({ install: false });
    r.git('config', 'core.hooksPath', '.githooks');
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.notEqual(status, 0, out);
    assert.match(out, /core\.hooksPath/);
    assert.equal(existsSync(join(r.root, '.githooks', 'prepare-commit-msg')), false);
    assert.equal(existsSync(join(r.root, '.git', 'hooks', 'prepare-commit-msg')), false);
  });

  it('installs into a hooks folder that does not exist yet', () => {
    const r = repo({ install: false });
    rmSync(join(r.root, '.git', 'hooks'), { recursive: true, force: true });
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.equal(status, 0, out);
    assert.equal(readFileSync(join(r.root, '.git', 'hooks', 'prepare-commit-msg'), 'utf8'), readFileSync(HOOK, 'utf8'));
  });

  it('stops the merge commit of a branch that the check refuses, and names the refused file', () => {
    const r = repo();
    r.write('tsconfig.json', LOOSE);
    r.commit();
    r.toMain();
    const before = r.head();
    const { status, out } = r.run('git', ['merge', '--no-ff', '-m', 'Merge work', 'work']);
    assert.notEqual(status, 0, out);
    assert.match(out, /^merge hook: checks the merge of work with the check of HEAD\.$/m);
    assert.match(out, /^ {2}tsconfig\.json: changed, not approved/m);
    assert.match(out, /git commits no merge\. Run `git merge --abort`/);
    assert.equal(r.head(), before, 'the merge made no commit');
    r.git('merge', '--abort');
    assert.equal(r.git('status', '--porcelain'), '');
  });

  it('passes a branch that changes no protected config, and git makes the merge commit', () => {
    const r = repo();
    r.write('src/a.js', 'export const a = 1;\n');
    r.commit();
    r.toMain();
    const before = r.head();
    const { status, out } = r.run('git', ['merge', '--no-ff', '-m', 'Merge work', 'work']);
    assert.equal(status, 0, out);
    assert.match(out, /protected configs: no protected file changed/);
    assert.equal(r.git('rev-parse', 'HEAD^1'), before);
    assert.equal(r.git('rev-parse', 'HEAD^2'), r.git('rev-parse', 'work'));
  });

  it('passes a config change with the approval that the branch adds', () => {
    const r = repo();
    r.write('tsconfig.json', LOOSE);
    const hash = r.git('hash-object', 'tsconfig.json');
    r.write('scripts/verify/config-approvals.txt', `# approvals\n${hash} tsconfig.json 2026-12-17 the owner said yes\n`);
    r.commit();
    r.toMain();
    const { status, out } = r.run('git', ['merge', '--no-ff', '-m', 'Merge work', 'work']);
    assert.equal(status, 0, out);
    assert.match(out, /tsconfig\.json: changed, approved on this branch on 2026-12-17: the owner said yes/);
  });

  it("runs HEAD's copy of the check, so a branch that changes the check to pass everything still stops", () => {
    const r = repo();
    r.write('tsconfig.json', LOOSE);
    const check = readFileSync(CHECK, 'utf8');
    const loosened = check.replace("ok: changes.every((c) => c.verdict !== 'refused')", 'ok: true');
    assert.notEqual(loosened, check, 'the anchor of the change is in the check');
    r.write('scripts/verify/protected-configs.mjs', loosened);
    r.commit();
    r.toMain();
    const before = r.head();
    const { status, out } = r.run('git', ['merge', '--no-ff', '-m', 'Merge work', 'work']);
    assert.notEqual(status, 0, out);
    assert.match(out, /^ {2}tsconfig\.json: changed, not approved/m);
    assert.match(out, /^ {2}scripts\/verify\/protected-configs\.mjs: changed, not approved/m);
    assert.equal(r.head(), before);
  });

  it('also stops a merge with --no-verify, and the git commit that would end a stopped merge', () => {
    const r = repo();
    r.write('tsconfig.json', LOOSE);
    r.commit();
    r.toMain();
    const before = r.head();
    const skipped = r.run('git', ['merge', '--no-ff', '--no-verify', '-m', 'Merge work', 'work']);
    assert.notEqual(skipped.status, 0, skipped.out);
    assert.match(skipped.out, /tsconfig\.json: changed, not approved/);
    const ended = r.run('git', ['commit', '--no-verify', '-m', 'Merge work']);
    assert.notEqual(ended.status, 0, ended.out);
    assert.match(ended.out, /tsconfig\.json: changed, not approved/);
    assert.equal(r.head(), before);
  });

  it('stops the git commit that ends a merge after a conflict', () => {
    const r = repo();
    r.write('tsconfig.json', LOOSE);
    r.write('README.md', 'work\n');
    r.commit();
    r.toMain();
    const before = r.head();
    const conflict = r.run('git', ['merge', '--no-ff', 'work']);
    assert.notEqual(conflict.status, 0, conflict.out);
    assert.match(conflict.out, /CONFLICT/);
    r.write('README.md', 'both\n');
    r.git('add', 'README.md');
    const ended = r.run('git', ['commit', '-m', 'Merge work']);
    assert.notEqual(ended.status, 0, ended.out);
    assert.match(ended.out, /tsconfig\.json: changed, not approved/);
    assert.equal(r.head(), before);
  });

  it('checks what the merge commits, so a config edited after --no-commit stops it too', () => {
    const r = repo();
    r.write('src/a.js', 'export const a = 1;\n');
    r.commit();
    r.toMain();
    const before = r.head();
    const merged = r.run('git', ['merge', '--no-commit', '--no-ff', 'work']);
    assert.equal(merged.status, 0, merged.out);
    r.write('tsconfig.json', LOOSE);
    r.git('add', 'tsconfig.json');
    const ended = r.run('git', ['commit', '-m', 'Merge work']);
    assert.notEqual(ended.status, 0, ended.out);
    assert.match(ended.out, /^ {2}tsconfig\.json: changed, not approved/m);
    assert.match(ended.out, /the merge of work/);
    assert.equal(r.head(), before);
  });

  it('skips, and says why, while HEAD holds a check older than --as, as on the merge that brings the new check in', () => {
    const check = readFileSync(CHECK, 'utf8');
    const old = check.replace("valueOf('--as')", 'undefined');
    assert.notEqual(old, check, 'the anchor of --as is in the check');
    const r = repo({ check: old });
    r.write('src/a.js', 'export const a = 1;\n');
    r.commit();
    r.toMain();
    const { status, out } = r.run('git', ['merge', '--no-ff', '-m', 'Merge work', 'work']);
    assert.equal(status, 0, out);
    assert.match(out, /older than the merge hook, so the hook checks nothing on this merge/);
    assert.equal(r.git('rev-parse', 'HEAD^2'), r.git('rev-parse', 'work'));
  });

  it('checks nothing in a linked worktree, where the base comes into a task branch', () => {
    const r = repo();
    r.write('src/a.js', 'export const a = 1;\n');
    r.commit();
    r.git('switch', '-q', 'main');
    r.write('tsconfig.json', LOOSE);
    r.commit('A config change on main');
    const tree = join(r.root, '.claude', 'worktrees', 'work');
    r.git('worktree', 'add', '-q', tree, 'work');
    const { status, out } = r.run('git', ['merge', '--no-ff', '-m', 'Merge main', 'main'], tree);
    assert.equal(status, 0, out);
    assert.doesNotMatch(out, /merge hook/);
  });

  it('checks nothing while HEAD holds no check, as before the repo adopted it', () => {
    const r = repo({ check: false });
    r.write('tsconfig.json', LOOSE);
    r.commit();
    r.toMain();
    const { status, out } = r.run('git', ['merge', '--no-ff', '-m', 'Merge work', 'work']);
    assert.equal(status, 0, out);
    assert.doesNotMatch(out, /merge hook/);
  });
});
