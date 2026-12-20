/**
 * The merge hook. Each scenario installs merge-hook.sh with its --install, in
 * a scratch git repository that holds the real check, and merges a branch
 * there with git itself. The last scenarios run verify.mjs, which installs the
 * base's copy of the hook by itself.
 *
 * The project keeps this file as it is. The next line names the version of
 * the template for the fstack audit: a hash of its code, without its comments.
 * fstack template d112c2b63287
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

const HOOK = join(import.meta.dirname, 'merge-hook.sh');
const CHECK = join(import.meta.dirname, 'protected-configs.mjs');
/** The scripts folder, with verify.mjs and the rest of the templates. */
const SCRIPTS = dirname(import.meta.dirname);

/** The install command from the hook's header, run from the root of a checkout. */
const INSTALL = 'sh scripts/verify/merge-hook.sh --install';
/** The line that a hook in the folder of core.hooksPath adds, as the install names it. */
const CALL = 'h="$(git rev-parse --git-common-dir)/hooks/prepare-commit-msg"; [ ! -f "$h" ] || sh "$h" "$@"';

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

// verify, run below, reports as a run of its own, not as a part of this test run.
delete gitEnv.NODE_TEST_CONTEXT;

const scratch = mkdtempSync(join(tmpdir(), 'merge-hook-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;

/**
 * A repository whose `main` holds the real check, its list, a tsconfig.json
 * and the hook, installed. The checkout is on the branch `work`, made from
 * `main`. With `check: false`, `main` holds no check. `check` as a string is
 * the text of `main`'s check.
 */
function repo({ check = true, install = true, scripts = false } = {}) {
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
  if (scripts) cpSync(SCRIPTS, join(root, 'scripts'), { recursive: true });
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
  const hook = () => join(root, '.git', 'hooks', 'prepare-commit-msg');
  const config = (key) => run('git', ['config', '--get', key]).out.trim();
  return { root, run, git, write, commit, toMain, head, hook, config };
}

const LOOSE = '{ "compilerOptions": { "strict": false } }\n';

describe('the merge hook', () => {
  it('installs with the command in its header, and says what it did', () => {
    const r = repo({ install: false });
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.equal(status, 0, out);
    assert.match(out, /^merge hook: installed \.git\/hooks\/prepare-commit-msg\.$/m);
    const hook = r.git('rev-parse', '--git-path', 'hooks/prepare-commit-msg');
    assert.equal(readFileSync(join(r.root, hook), 'utf8'), readFileSync(HOOK, 'utf8'));
    assert.notEqual(statSync(r.hook()).mode & 0o111, 0, 'the hook is executable');
  });

  it('installs from a subfolder and from a linked worktree into the one hooks folder, and says nothing when the hook is in place', () => {
    const r = repo({ install: false });
    r.git('switch', '-q', 'main');
    const tree = join(r.root, '.claude', 'worktrees', 'work');
    r.git('worktree', 'add', '-q', tree, 'work');
    const installed = r.run('sh', ['merge-hook.sh', '--install'], join(tree, 'scripts', 'verify'));
    assert.equal(installed.status, 0, installed.out);
    assert.equal(readFileSync(r.hook(), 'utf8'), readFileSync(HOOK, 'utf8'));
    const again = r.run('sh', ['-c', INSTALL]);
    assert.equal(again.status, 0, again.out);
    assert.equal(again.out, '');
  });

  it('replaces an older copy of the merge hook', () => {
    const r = repo({ install: false });
    const old = readFileSync(HOOK, 'utf8').replace('merge hook: checks the merge', 'merge hook: checked the merge');
    mkdirSync(dirname(r.hook()), { recursive: true });
    writeFileSync(r.hook(), old, { mode: 0o755 });
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.equal(status, 0, out);
    assert.match(out, /replaced an older copy of the merge hook/);
    assert.equal(readFileSync(r.hook(), 'utf8'), readFileSync(HOOK, 'utf8'));
    assert.equal(existsSync(`${r.hook()}.d`), false, 'an older copy is no hook of the project');
  });

  it('installs in the own hooks folder while core.hooksPath names a folder, and exits 1 with the line that calls it', () => {
    const r = repo({ install: false });
    r.git('config', 'core.hooksPath', '.githooks');
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.equal(status, 1, out);
    assert.match(out, /core\.hooksPath sends git to \.githooks, so git runs no hook from/);
    assert.ok(out.includes(`  ${CALL}\n`), out);
    assert.equal(existsSync(join(r.root, '.githooks', 'prepare-commit-msg')), false, 'the install writes nothing in the folder of core.hooksPath');
    assert.equal(readFileSync(r.hook(), 'utf8'), readFileSync(HOOK, 'utf8'));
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

describe('a merge that could fast-forward', () => {
  it('runs the check, as the install sets merge.ff=false, so git makes a merge commit', () => {
    const r = repo();
    assert.equal(r.config('merge.ff'), 'false');
    r.write('tsconfig.json', LOOSE);
    r.commit();
    r.git('switch', '-q', 'main');
    const before = r.head();
    const { status, out } = r.run('git', ['merge', '-m', 'Merge work', 'work']);
    assert.notEqual(status, 0, out);
    assert.match(out, /^ {2}tsconfig\.json: changed, not approved/m);
    assert.equal(r.head(), before, 'main did not fast-forward');
  });

  it('makes a merge commit of a branch that passes', () => {
    const r = repo();
    r.write('src/a.js', 'export const a = 1;\n');
    r.commit();
    r.git('switch', '-q', 'main');
    const before = r.head();
    const { status, out } = r.run('git', ['merge', '-m', 'Merge work', 'work']);
    assert.equal(status, 0, out);
    assert.match(out, /merge hook: checks the merge of work/);
    assert.equal(r.git('rev-parse', 'HEAD^1'), before);
    assert.equal(r.git('rev-parse', 'HEAD^2'), r.git('rev-parse', 'work'));
  });

  it('keeps git pull a fast-forward, as the install sets pull.ff=only', () => {
    const r = repo();
    assert.equal(r.config('pull.ff'), 'only');
    r.git('switch', '-q', 'main');
    const clone = join(scratch, `clone-${++count}`);
    assert.equal(r.run('git', ['clone', '-q', r.root, clone]).status, 0);
    const installed = r.run('sh', ['-c', INSTALL], clone);
    assert.equal(installed.status, 0, installed.out);
    r.write('README.md', 'news\n');
    r.commit('News');
    const pulled = r.run('git', ['pull', '-q'], clone);
    assert.equal(pulled.status, 0, pulled.out);
    assert.equal(r.run('git', ['rev-parse', 'HEAD'], clone).out.trim(), r.head(), 'the clone fast-forwarded');
  });

  it('keeps the merge.ff and pull.ff that the project set', () => {
    const kept = repo({ install: false });
    kept.git('config', 'merge.ff', 'only');
    assert.equal(kept.run('sh', ['-c', INSTALL]).status, 0);
    assert.equal(kept.config('merge.ff'), 'only');
    assert.equal(kept.config('pull.ff'), '');
    const pullFf = repo({ install: false });
    pullFf.git('config', 'pull.ff', 'false');
    assert.equal(pullFf.run('sh', ['-c', INSTALL]).status, 0);
    assert.equal(pullFf.config('merge.ff'), 'false');
    assert.equal(pullFf.config('pull.ff'), 'false');
  });

  it("keeps git's own pull: pull.ff=true with a pull.rebase of false in any spelling, and no pull.ff with a rebase", () => {
    for (const value of ['false', 'no', 'off', '0', 'FALSE']) {
      const r = repo({ install: false });
      r.git('config', 'pull.rebase', value);
      assert.equal(r.run('sh', ['-c', INSTALL]).status, 0);
      assert.equal(r.config('merge.ff'), 'false', value);
      assert.equal(r.config('pull.ff'), 'true', `pull.rebase=${value}: a pull fast-forwards when it can, and merges when it must`);
    }
    for (const value of ['true', 'merges', 'interactive']) {
      const r = repo({ install: false });
      r.git('config', 'pull.rebase', value);
      assert.equal(r.run('sh', ['-c', INSTALL]).status, 0);
      assert.equal(r.config('merge.ff'), 'false', value);
      assert.equal(r.config('pull.ff'), '', `pull.rebase=${value}: pull.ff=only would stop the rebase of a diverged pull`);
    }
  });

  it('reads pull.rebase from the global config too, as git does', () => {
    const r = repo({ install: false });
    const global = join(r.root, '..', `global-${count}`);
    writeFileSync(global, '[pull]\n\trebase = false\n');
    const env = { ...gitEnv, GIT_CONFIG_GLOBAL: global };
    const installed = spawnSync('sh', ['-c', INSTALL], { cwd: r.root, encoding: 'utf8', env });
    assert.equal(installed.status, 0, installed.stderr);
    assert.equal(r.config('pull.ff'), 'true');
  });

  it('makes no merge commit on a git pull that can fast-forward, with pull.rebase=false', () => {
    const r = repo();
    r.git('switch', '-q', 'main');
    const clone = join(scratch, `clone-${++count}`);
    assert.equal(r.run('git', ['clone', '-q', r.root, clone]).status, 0);
    assert.equal(r.run('git', ['config', 'pull.rebase', 'false'], clone).status, 0);
    const installed = r.run('sh', ['-c', INSTALL], clone);
    assert.equal(installed.status, 0, installed.out);
    r.write('README.md', 'news\n');
    r.commit('News');
    const pulled = r.run('git', ['pull', '-q'], clone);
    assert.equal(pulled.status, 0, pulled.out);
    assert.equal(r.run('git', ['rev-parse', 'HEAD'], clone).out.trim(), r.head(), 'the clone fast-forwarded');
  });
});

describe("a project's own prepare-commit-msg hook", () => {
  /** A hook of the project that marks each commit message, and fails when FAIL_OWN_HOOK is set. */
  const OWN = '#!/bin/sh\n[ -n "$FAIL_OWN_HOOK" ] && { echo "own hook failed" >&2; exit 3; }\necho "own hook ran: $2" >>"$1"\n';
  const message = (r) => r.git('log', '-1', '--format=%B');

  /** A repo with its own hook in the repo's own hooks folder, and then the merge hook installed. */
  function withOwnHook() {
    const r = repo({ install: false });
    mkdirSync(dirname(r.hook()), { recursive: true });
    writeFileSync(r.hook(), OWN, { mode: 0o755 });
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.equal(status, 0, out);
    assert.match(out, /moved the repo's own prepare-commit-msg hook to \.git\/hooks\/prepare-commit-msg\.project/);
    assert.equal(readFileSync(`${r.hook()}.project`, 'utf8'), OWN);
    return r;
  }

  it('moves it beside the merge hook, which runs it on each commit and on a merge commit after the check', () => {
    const r = withOwnHook();
    r.write('src/a.js', 'export const a = 1;\n');
    r.commit('A plain commit');
    assert.match(message(r), /own hook ran: message/);
    r.toMain();
    const { status, out } = r.run('git', ['merge', '--no-ff', '-m', 'Merge work', 'work']);
    assert.equal(status, 0, out);
    assert.match(out, /merge hook: checks the merge of work/);
    assert.match(message(r), /own hook ran: merge/);
  });

  it('stops a refused merge before the own hook, and a commit when the own hook fails', () => {
    const r = withOwnHook();
    r.write('tsconfig.json', LOOSE);
    r.commit();
    r.toMain();
    const refused = r.run('git', ['merge', '--no-ff', '-m', 'Merge work', 'work']);
    assert.notEqual(refused.status, 0, refused.out);
    assert.match(refused.out, /tsconfig\.json: changed, not approved/);
    r.git('merge', '--abort');
    r.write('src/b.js', 'export const b = 2;\n');
    r.git('add', '-A');
    const before = r.head();
    const failed = spawnSync('git', ['commit', '-q', '-m', 'B'], { cwd: r.root, encoding: 'utf8', env: { ...gitEnv, FAIL_OWN_HOOK: '1' } });
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /own hook failed/);
    assert.equal(r.head(), before);
  });

  it('moves nothing and installs nothing when prepare-commit-msg.project is taken', () => {
    const r = repo({ install: false });
    mkdirSync(dirname(r.hook()), { recursive: true });
    writeFileSync(`${r.hook()}.project`, OWN, { mode: 0o755 });
    writeFileSync(r.hook(), '#!/bin/sh\necho other >>"$1"\n', { mode: 0o755 });
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.equal(status, 1, out);
    assert.match(out, /prepare-commit-msg\.project, which exists, so the install moves nothing and installs nothing\. Ask the owner/);
    assert.equal(readFileSync(r.hook(), 'utf8'), '#!/bin/sh\necho other >>"$1"\n');
  });

  it('moves nothing and installs nothing when the hook sources a file beside it by its own path, as husky 4 and yorkie do', () => {
    const r = repo({ install: false });
    mkdirSync(dirname(r.hook()), { recursive: true });
    const sourcing = '#!/bin/sh\n. "$(dirname "$0")/husky.sh"\n';
    writeFileSync(join(dirname(r.hook()), 'husky.sh'), 'echo "husky 4 ran: $(basename "$0")" >>"$1"\n');
    writeFileSync(r.hook(), sourcing, { mode: 0o755 });
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.equal(status, 1, out);
    assert.match(out, /reads its own path or name, which a move would change, so the install moves nothing and installs nothing\. Ask the owner/);
    assert.equal(readFileSync(r.hook(), 'utf8'), sourcing);
    assert.equal(existsSync(`${r.hook()}.project`), false);
    r.write('src/a.js', 'export const a = 1;\n');
    r.commit('Still runs');
    assert.match(message(r), /husky 4 ran: prepare-commit-msg/);
  });

  it('moves nothing and installs nothing when the hook is a symbolic link', () => {
    const r = repo({ install: false });
    mkdirSync(dirname(r.hook()), { recursive: true });
    r.write('tools/hook.sh', OWN);
    chmodSync(join(r.root, 'tools/hook.sh'), 0o755);
    symlinkSync('../../tools/hook.sh', r.hook());
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.equal(status, 1, out);
    assert.match(out, /is a symbolic link, which a move would break, so the install moves nothing and installs nothing\. Ask the owner/);
    assert.ok(lstatSync(r.hook()).isSymbolicLink());
    assert.equal(readlinkSync(r.hook()), '../../tools/hook.sh');
  });

  it('waits for the lock of another install, and then names it, writes nothing and leaves the lock', () => {
    const r = repo({ install: false });
    mkdirSync(dirname(r.hook()), { recursive: true });
    writeFileSync(r.hook(), OWN, { mode: 0o755 });
    const lock = `${r.hook()}.lock`;
    mkdirSync(lock);
    const hooks = () => readdirSync(dirname(r.hook())).sort();
    const before = hooks();
    const installed = spawnSync('sh', ['-c', INSTALL], { cwd: r.root, encoding: 'utf8', env: { ...gitEnv, MERGE_HOOK_LOCK_WAIT: '0' } });
    assert.equal(installed.status, 1, installed.stdout + installed.stderr);
    assert.match(installed.stderr, /^merge hook: another install holds \.git\/hooks\/prepare-commit-msg\.lock\. When no install runs, remove that folder, and install again\.$/m);
    assert.deepEqual(hooks(), before, 'the hooks folder is as it was');
    assert.equal(readFileSync(r.hook(), 'utf8'), OWN);
    assert.ok(statSync(lock).isDirectory(), 'the lock of the other install stays');
    assert.equal(r.config('merge.ff'), '');
  });

  it('runs two installs at once in a clone with a project hook: both pass, and the project hook stays', async () => {
    for (let round = 0; round < 8; round++) {
      const r = repo({ install: false });
      mkdirSync(dirname(r.hook()), { recursive: true });
      writeFileSync(r.hook(), OWN, { mode: 0o755 });
      const both = r.run('sh', ['-c', `(${INSTALL} >a.out 2>&1; echo "a=$?") & (${INSTALL} >b.out 2>&1; echo "b=$?") & wait`]);
      const said = `${both.out}${readFileSync(join(r.root, 'a.out'), 'utf8')}${readFileSync(join(r.root, 'b.out'), 'utf8')}`;
      assert.match(both.out, /a=0/, said);
      assert.match(both.out, /b=0/, said);
      assert.equal(readFileSync(r.hook(), 'utf8'), readFileSync(HOOK, 'utf8'), said);
      assert.equal(readFileSync(`${r.hook()}.project`, 'utf8'), OWN, said);
      assert.equal(r.config('merge.ff'), 'false');
      assert.deepEqual(
        readdirSync(dirname(r.hook())).filter((name) => /^prepare-commit-msg\.(?!project$|sample$)/.test(name)),
        [],
        'no temp file or lock stays',
      );
    }
  });

  /**
   * A repo with husky 9's layout: core.hooksPath is .husky/_, whose
   * prepare-commit-msg sources the runner h, which runs .husky/prepare-commit-msg
   * with sh -e, when that file exists.
   */
  function husky({ calls = true } = {}) {
    const r = repo({ install: false });
    r.write('.husky/_/.gitignore', '*\n');
    r.write('.husky/_/h', '#!/usr/bin/env sh\nn=$(basename "$0")\ns=$(dirname "$(dirname "$0")")/$n\n[ ! -f "$s" ] && exit 0\nsh -e "$s" "$@"\nc=$?\n[ $c != 0 ] && echo "husky - $n script failed (code $c)"\nexit $c\n');
    r.write('.husky/_/prepare-commit-msg', '#!/usr/bin/env sh\n. "$(dirname "$0")/h"\n');
    chmodSync(join(r.root, '.husky/_/prepare-commit-msg'), 0o755);
    r.write('.husky/prepare-commit-msg', `echo "husky hook ran: $2" >>"$1"\n${calls ? `${CALL}\n` : ''}`);
    r.git('config', 'core.hooksPath', '.husky/_');
    r.git('switch', '-q', 'main');
    r.commit('Husky');
    r.git('switch', '-q', 'work');
    r.git('merge', '-q', '--ff-only', 'main');
    return r;
  }

  it("runs from husky's hook with the line that the install names, together with that hook", () => {
    const r = husky();
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.equal(status, 0, out);
    assert.doesNotMatch(out, /core\.hooksPath/);
    r.write('tsconfig.json', LOOSE);
    r.commit();
    assert.match(message(r), /husky hook ran: message/);
    r.git('switch', '-q', 'main');
    const before = r.head();
    const refused = r.run('git', ['merge', '-m', 'Merge work', 'work']);
    assert.notEqual(refused.status, 0, refused.out);
    assert.match(refused.out, /^ {2}tsconfig\.json: changed, not approved/m);
    assert.equal(r.head(), before);
    r.git('merge', '--abort');
    r.git('switch', '-q', '-c', 'fine');
    r.write('src/a.js', 'export const a = 1;\n');
    r.commit();
    r.git('switch', '-q', 'main');
    const passed = r.run('git', ['merge', '-m', 'Merge fine', 'fine']);
    assert.equal(passed.status, 0, passed.out);
    assert.match(passed.out, /merge hook: checks the merge of fine/);
    assert.match(message(r), /husky hook ran: merge/);
  });

  it("says that husky's hook lacks the line, names it, and says where it goes and how far it holds", () => {
    const r = husky({ calls: false });
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.equal(status, 1, out);
    assert.match(out, /core\.hooksPath sends git to \.husky\/_.*such as husky's \.husky\/prepare-commit-msg/);
    assert.ok(out.includes(`  ${CALL}\n`), out);
    assert.match(out, /first line/);
    assert.match(out, /a branch that drops the line merges unchecked/);
  });

  it('says how far a hook in the repo that calls it holds, when it installs', () => {
    const r = husky();
    const { status, out } = r.run('sh', ['-c', INSTALL]);
    assert.equal(status, 0, out);
    assert.match(out, /\.husky\/prepare-commit-msg calls the merge hook\. git runs the merged branch's copy of it, so a branch that drops the line merges unchecked/);
  });

  it('expands a core.hooksPath that starts with ~', () => {
    const r = repo({ install: false });
    const home = join(r.root, '..', `home-${count}`);
    mkdirSync(join(home, 'githooks'), { recursive: true });
    writeFileSync(join(home, 'githooks', 'prepare-commit-msg'), `#!/bin/sh\n${CALL}\n`, { mode: 0o755 });
    r.git('config', 'core.hooksPath', '~/githooks');
    const installed = spawnSync('sh', ['-c', INSTALL], { cwd: r.root, encoding: 'utf8', env: { ...gitEnv, HOME: home } });
    assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  });
});

describe('verify puts the merge hook in place', () => {
  /**
   * A repo whose main holds every template, as new-project leaves it, with a
   * task branch `work` in a linked worktree, and no merge hook.
   */
  function project() {
    const r = repo({ install: false, scripts: true });
    const tree = join(r.root, '.claude', 'worktrees', 'work');
    r.write('.gitignore', '.claude/worktrees/\n');
    r.git('switch', '-q', 'main');
    r.commit('Ignore the worktrees');
    r.git('switch', '-q', 'work');
    r.git('merge', '-q', '--ff-only', 'main');
    r.git('switch', '-q', 'main');
    r.git('worktree', 'add', '-q', tree, 'work');
    const verify = (args, env = {}) => {
      const result = spawnSync('node', ['scripts/verify.mjs', ...args], { cwd: tree, encoding: 'utf8', env: { ...gitEnv, ...env } });
      return { status: result.status, out: result.stdout + result.stderr };
    };
    return { ...r, tree, verify };
  }

  it("installs the base's copy in a clone without the hook, from a task's worktree, and sets merge.ff=false", () => {
    const r = project();
    assert.equal(existsSync(r.hook()), false);
    const { status, out } = r.verify(['--affected', '--list']);
    assert.equal(status, 0, out);
    assert.match(out, /^verify: merge hook: installed .*hooks\/prepare-commit-msg\.$/m);
    assert.equal(readFileSync(r.hook(), 'utf8'), readFileSync(HOOK, 'utf8'));
    assert.equal(r.config('merge.ff'), 'false');
    const again = r.verify(['--affected', '--list']);
    assert.equal(again.status, 0, again.out);
    assert.doesNotMatch(again.out, /merge hook/, 'a hook in place makes no line');
  });

  it('replaces an older copy', () => {
    const r = project();
    mkdirSync(dirname(r.hook()), { recursive: true });
    writeFileSync(r.hook(), readFileSync(HOOK, 'utf8').replace('merge hook: checks the merge', 'merge hook: checked the merge'), { mode: 0o755 });
    const { status, out } = r.verify(['--affected', '--list']);
    assert.equal(status, 0, out);
    assert.match(out, /^verify: merge hook: replaced an older copy of the merge hook/m);
    assert.equal(readFileSync(r.hook(), 'utf8'), readFileSync(HOOK, 'utf8'));
  });

  it("installs the base's copy, not the copy of the branch it runs on", () => {
    const r = project();
    writeFileSync(join(r.tree, 'scripts/verify/merge-hook.sh'), '#!/bin/sh\n# The merge hook.\n[ "$1" = --install ] && cp "$0" "$(git rev-parse --git-common-dir)/hooks/prepare-commit-msg"\nexit 0\n');
    r.run('git', ['commit', '-q', '-am', 'A hook that checks nothing'], r.tree);
    r.verify(['--affected', '--list']);
    assert.equal(readFileSync(r.hook(), 'utf8'), readFileSync(HOOK, 'utf8'));
  });

  it('says that the hook is not in place, and names the install command, while core.hooksPath sends git elsewhere; the run goes on', () => {
    const r = project();
    r.git('config', 'core.hooksPath', '.githooks');
    const { status, out } = r.verify(['--affected', '--list']);
    assert.equal(status, 0, out);
    assert.match(out, /^verify: merge hook: core\.hooksPath sends git to \.githooks/m);
    assert.match(out, /^verify: the merge hook is not in place, so a merge into main runs no protected-config check\. Run `sh scripts\/verify\/merge-hook\.sh --install` in the main checkout/m);
    assert.match(out, /^verify: --list ran nothing\./m);
  });

  it('passes the gate of an affected run after a list that installed the hook', () => {
    const r = project();
    const env = { HOME: join(r.root, 'home'), HEAVY_LOCK_FILE: join(r.root, 'heavy.lock'), VERIFY_RECORDS: join(r.root, 'records') };
    const listed = r.verify(['--affected', '--list'], env);
    assert.equal(listed.status, 0, listed.out);
    assert.match(listed.out, /merge hook: installed/);
    const ran = r.verify(['--affected'], env);
    assert.equal(ran.status, 0, ran.out);
    assert.doesNotMatch(ran.out, /an affected verify runs only after its list|differ from the last list/);
  });

  it("installs nothing with a --base other than the project's base, such as a stacked task's", () => {
    const r = project();
    r.git('switch', '-q', '-c', 'stack');
    r.write('scripts/verify/merge-hook.sh', readFileSync(HOOK, 'utf8').replace('merge hook: checks the merge', 'merge hook: checked the merge'));
    r.commit('A stacked task with another hook');
    r.git('switch', '-q', 'main');
    const { status, out } = r.verify(['--affected', '--list', '--base', 'stack']);
    assert.equal(status, 0, out);
    assert.doesNotMatch(out, /merge hook/);
    assert.equal(existsSync(r.hook()), false, 'the hook of stack guards no merge into main');
    const own = r.verify(['--affected', '--list']);
    assert.equal(own.status, 0, own.out);
    assert.equal(readFileSync(r.hook(), 'utf8'), readFileSync(HOOK, 'utf8'));
  });

  it('says once, in a run under the heavy lock, that the hook is not in place', () => {
    const r = project();
    r.git('config', 'core.hooksPath', '.githooks');
    const env = { HOME: join(r.root, 'home'), HEAVY_LOCK_FILE: join(r.root, 'heavy.lock'), VERIFY_RECORDS: join(r.root, 'records') };
    const listed = r.verify(['--affected', '--list'], env);
    assert.equal(listed.status, 0, listed.out);
    const ran = r.verify(['--affected'], env);
    assert.equal(ran.status, 0, ran.out);
    assert.equal(ran.out.match(/the merge hook is not in place/g)?.length, 1, ran.out);
  });

  it("says that the base's hook is older than --install, and names the command", () => {
    const r = project();
    const old = readFileSync(HOOK, 'utf8').replace(/^if \[ "\$1" = --install \]; then\n[^]*?\nfi\n/m, '');
    assert.notEqual(old, readFileSync(HOOK, 'utf8'), 'the anchor of --install is in the hook');
    r.write('scripts/verify/merge-hook.sh', old);
    r.commit('An older hook on main');
    const { status, out } = r.verify(['--affected', '--list']);
    assert.equal(status, 0, out);
    assert.match(out, /^verify: the merge hook of main is older than --install, so verify installs nothing\. .*`sh scripts\/verify\/merge-hook\.sh --install`/m);
    assert.equal(existsSync(r.hook()), false);
  });

  it('installs nothing while the base holds no merge hook', () => {
    const r = project();
    r.git('rm', '-q', 'scripts/verify/merge-hook.sh');
    r.git('commit', '-q', '-m', 'No hook');
    const { status, out } = r.verify(['--affected', '--list']);
    assert.equal(status, 0, out);
    assert.equal(existsSync(r.hook()), false, out);
    assert.doesNotMatch(out, /merge hook/);
  });
});
