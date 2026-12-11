import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addsWorktree, folderOf, matching } from '../hooks/worktree-include.mjs';

const HOOK = fileURLToPath(new URL('../hooks/worktree-include.mjs', import.meta.url));

const scratch = mkdtempSync(join(tmpdir(), 'worktree-include-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const STATE = join(scratch, 'state');

// Git reads no config of this machine, every commit has the same author, and
// the records go to a folder of the test.
const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  WORKTREE_INCLUDE_STATE: STATE,
};

let count = 0;
const folder = () => {
  const dir = join(scratch, `f${count++}`);
  mkdirSync(dir);
  return dir;
};

const git = (cwd, ...args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: ENV });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

const write = (root, file, text) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};

const read = (root, file) => readFileSync(join(root, file), 'utf8');

/** Runs the hook as Claude Code does, with the payload on stdin. */
const runHook = (payload) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), encoding: 'utf8', env: ENV });

/**
 * Runs one Bash call as Claude Code does: the hook before it, `action`, then
 * the hook after it, with the cwd of each step. Returns the result of the hook
 * after the call.
 */
function call(command, action, { cwd, cwdAfter = cwd, event = 'PostToolUse' }) {
  const id = `toolu_${count++}`;
  const payload = (hook_event_name, at) => ({ hook_event_name, session_id: 'test', tool_use_id: id, tool_name: 'Bash', tool_input: { command }, cwd: at });
  const before = runHook(payload('PreToolUse', cwd));
  assert.equal(before.status, 0, before.stderr);
  assert.equal(before.stdout, '');
  action();
  return runHook(payload(event, cwdAfter));
}

/**
 * A repo with local files as a project has them: a .env that only its owner
 * can read, an app's .env.local, a tracked .env.example, a .env inside an
 * ignored node_modules, and an ignored log.
 */
function project() {
  const root = folder();
  git(root, 'init', '-q', '-b', 'main');
  write(root, '.gitignore', '.env\n.env.*\n!.env.example\nnode_modules/\n*.log\n.claude/worktrees/\n');
  write(root, '.env.example', 'KEY=\n');
  write(root, 'apps/web/index.js', 'export {};\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'start');
  write(root, '.env', 'KEY=main-secret\n');
  chmodSync(join(root, '.env'), 0o600);
  write(root, 'apps/web/.env.local', 'WEB=local\n');
  write(root, 'node_modules/pkg/.env', 'PKG=1\n');
  write(root, 'debug.log', 'log\n');
  return root;
}

/** Adds a worktree on a new branch through the hook, as Claude's Bash call does. */
function addWorktree(root, path, branch = `b${count++}`) {
  return call(`git worktree add ${path} -b ${branch}`, () => git(root, 'worktree', 'add', '-q', path, '-b', branch), { cwd: root });
}

test('a git worktree add counts, also with git -C, and EnterWorktree counts', () => {
  assert.equal(addsWorktree({ tool_name: 'Bash', tool_input: { command: 'git worktree add .claude/worktrees/a -b a' } }), true);
  assert.equal(addsWorktree({ tool_name: 'Bash', tool_input: { command: 'cd /repo && git -C /repo worktree add x' } }), true);
  assert.equal(addsWorktree({ tool_name: 'EnterWorktree', tool_input: {} }), true);
  assert.equal(addsWorktree({ tool_name: 'Bash', tool_input: { command: 'git worktree list' } }), false);
  assert.equal(addsWorktree({ tool_name: 'Bash', tool_input: { command: 'git status' } }), false);
});

test('the folder of the worktree add comes from a leading cd, then its own git -C', () => {
  assert.equal(folderOf('cd /repo && git worktree add x', '/cwd'), '/repo');
  assert.equal(folderOf('git -C "/my repo" worktree add x', '/cwd'), '/my repo');
  assert.equal(folderOf('cd /a && git -C b worktree add x', '/cwd'), '/a/b');
  assert.equal(folderOf('git -C /other fetch && git worktree add x', '/cwd'), '/cwd');
  assert.equal(folderOf('git worktree add x', '/cwd'), '/cwd');
});

test('patterns match by the rules of .gitignore', () => {
  const paths = ['.env', 'apps/web/.env.local', '.env.example', 'debug.log', 'config/secrets.json'];
  assert.deepEqual(matching('.env\n.env.*\n', paths), ['.env', 'apps/web/.env.local', '.env.example']);
  assert.deepEqual(matching('/config/secrets.json\n', paths), ['config/secrets.json']);
  assert.deepEqual(matching('.env*\n!.env.example\n', paths), ['.env', 'apps/web/.env.local']);
});

test('a new worktree inside the checkout gets the ignored .env files, with their mode', () => {
  const root = project();
  const result = addWorktree(root, '.claude/worktrees/a');
  assert.equal(result.status, 0, result.stderr);
  const tree = join(root, '.claude/worktrees/a');
  assert.equal(read(tree, '.env'), 'KEY=main-secret\n');
  assert.equal(statSync(join(tree, '.env')).mode & 0o777, 0o600);
  assert.equal(read(tree, 'apps/web/.env.local'), 'WEB=local\n');
  // Tracked, so it comes from the branch, not from the main checkout.
  assert.equal(read(tree, '.env.example'), 'KEY=\n');
  // Inside a folder that git ignores as a whole.
  assert.equal(existsSync(join(tree, 'node_modules')), false);
  // Ignored, but no pattern names it.
  assert.equal(existsSync(join(tree, 'debug.log')), false);
});

test('the note names the copied files and holds none of their contents', () => {
  const root = project();
  const result = addWorktree(root, '.claude/worktrees/a');
  const note = JSON.parse(result.stdout).hookSpecificOutput;
  assert.equal(note.hookEventName, 'PostToolUse');
  assert.match(note.additionalContext, /\.claude\/worktrees\/a: \.env, apps\/web\/\.env\.local/);
  assert.doesNotMatch(result.stdout, /main-secret|WEB=local/);
});

test('only the worktree that the call made gets files', () => {
  const root = project();
  addWorktree(root, '.claude/worktrees/a');
  const old = join(root, '.claude/worktrees/a');
  rmSync(join(old, '.env'));
  const result = addWorktree(root, '.claude/worktrees/b');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(join(root, '.claude/worktrees/b'), '.env'), 'KEY=main-secret\n');
  assert.equal(existsSync(join(old, '.env')), false);
  assert.doesNotMatch(result.stdout, /worktrees\/a/);
});

test('a call that names a worktree add but makes none copies nothing', () => {
  const root = project();
  git(root, 'worktree', 'add', '-q', '.claude/worktrees/a', '-b', 'a');
  const result = call('git commit --allow-empty -m "note on git worktree add"', () => git(root, 'commit', '-q', '--allow-empty', '-m', 'note'), { cwd: root });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(existsSync(join(root, '.claude/worktrees/a/.env')), false);
});

test('a file the worktree already has stays as it is', () => {
  const root = project();
  const tree = join(root, '.claude/worktrees/a');
  const result = call('git worktree add .claude/worktrees/a -b a', () => {
    git(root, 'worktree', 'add', '-q', '.claude/worktrees/a', '-b', 'a');
    write(tree, '.env', 'KEY=own\n');
  }, { cwd: root });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(tree, '.env'), 'KEY=own\n');
  assert.equal(read(tree, 'apps/web/.env.local'), 'WEB=local\n');
});

test('a worktree outside the checkout gets nothing', () => {
  const root = project();
  const outside = join(folder(), 'tree');
  const result = addWorktree(root, outside);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(existsSync(join(outside, '.env')), false);
});

test('.worktreeinclude replaces the default patterns', () => {
  const root = project();
  write(root, '.worktreeinclude', 'config/secrets.json\n');
  write(root, '.gitignore', `${read(root, '.gitignore')}config/secrets.json\n`);
  git(root, 'add', '.gitignore', '.worktreeinclude');
  git(root, 'commit', '-q', '-m', 'include');
  write(root, 'config/secrets.json', '{}\n');
  const tree = join(root, '.claude/worktrees/a');
  addWorktree(root, '.claude/worktrees/a');
  assert.equal(read(tree, 'config/secrets.json'), '{}\n');
  assert.equal(existsSync(join(tree, '.env')), false);
});

test('a file that git does not ignore in the worktree stays out of it', () => {
  const root = project();
  git(root, 'switch', '-q', '-c', 'plain');
  write(root, '.gitignore', '.env\nnode_modules/\n*.log\n.claude/worktrees/\n');
  git(root, 'commit', '-q', '-am', 'only .env');
  git(root, 'switch', '-q', 'main');
  const tree = join(root, '.claude/worktrees/p');
  call('git worktree add .claude/worktrees/p plain', () => git(root, 'worktree', 'add', '-q', '.claude/worktrees/p', 'plain'), { cwd: root });
  assert.equal(read(tree, '.env'), 'KEY=main-secret\n');
  assert.equal(existsSync(join(tree, 'apps/web/.env.local')), false);
});

test('a folder that a pattern matches, a link to a folder and a broken link are skipped', () => {
  const root = project();
  write(root, '.env.d/one', 'ONE=1\n');
  symlinkSync(join(root, '.env.d'), join(root, '.env.dir'));
  symlinkSync(join(root, 'gone'), join(root, '.env.broken'));
  write(root, 'shared/web.env', 'SHARED=1\n');
  symlinkSync(join(root, 'shared/web.env'), join(root, '.env.shared'));
  const result = addWorktree(root, '.claude/worktrees/a');
  assert.equal(result.status, 0, result.stderr);
  const tree = join(root, '.claude/worktrees/a');
  assert.equal(read(tree, '.env'), 'KEY=main-secret\n');
  assert.equal(existsSync(join(tree, '.env.d')), false);
  assert.equal(existsSync(join(tree, '.env.dir')), false);
  assert.equal(existsSync(join(tree, '.env.broken')), false);
  // A link to a file comes over as a regular file.
  assert.equal(read(tree, '.env.shared'), 'SHARED=1\n');
  assert.equal(statSync(join(tree, '.env.shared')).isFile(), true);
});

test('a path that git cannot judge in the worktree is skipped, and the other files come over', () => {
  const root = project();
  git(root, 'switch', '-q', '-c', 'linked');
  rmSync(join(root, 'apps/web'), { recursive: true });
  symlinkSync(join(folder()), join(root, 'apps/web'));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'apps/web is a link');
  git(root, 'switch', '-q', 'main');
  write(root, 'apps/web/.env.local', 'WEB=local\n');
  const tree = join(root, '.claude/worktrees/l');
  const result = call('git worktree add .claude/worktrees/l linked', () => git(root, 'worktree', 'add', '-q', '.claude/worktrees/l', 'linked'), { cwd: root });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(tree, '.env'), 'KEY=main-secret\n');
  assert.deepEqual(readdirSync(join(tree, 'apps/web')), []);
});

test('a relative cd works when the cwd after the call is the new folder', () => {
  const root = project();
  const sub = join(root, 'apps/web');
  const result = call('cd apps/web && git worktree add ../../.claude/worktrees/a -b a', () => git(sub, 'worktree', 'add', '-q', '../../.claude/worktrees/a', '-b', 'a'), { cwd: root, cwdAfter: sub });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(join(root, '.claude/worktrees/a'), '.env'), 'KEY=main-secret\n');
});

test('the step after the call reads the recorded repo, also from a cwd outside it', () => {
  const root = project();
  const away = folder();
  const result = call(`cd ${root} && git worktree add .claude/worktrees/a -b a`, () => git(root, 'worktree', 'add', '-q', '.claude/worktrees/a', '-b', 'a'), { cwd: away });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(join(root, '.claude/worktrees/a'), '.env'), 'KEY=main-secret\n');
});

test('the records sit in a folder that only the user can open, and hold no contents', () => {
  const root = project();
  mkdirSync(STATE, { recursive: true });
  chmodSync(STATE, 0o775);
  const payload = { hook_event_name: 'PreToolUse', session_id: 'test', tool_use_id: 'toolu_mode', tool_name: 'Bash', tool_input: { command: 'git worktree add x' }, cwd: root };
  assert.equal(runHook(payload).status, 0);
  assert.equal(statSync(STATE).mode & 0o777, 0o700);
  const record = join(STATE, 'test-toolu_mode.json');
  assert.equal(statSync(record).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(record, 'utf8'), /main-secret/);
  rmSync(record);
});

test('the step before the call takes no record folder that is a link', () => {
  const root = project();
  const real = folder();
  const link = join(folder(), 'state');
  symlinkSync(real, link);
  const payload = { hook_event_name: 'PreToolUse', session_id: 'test', tool_use_id: 'toolu_link', tool_name: 'Bash', tool_input: { command: 'git worktree add x' }, cwd: root };
  const result = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...ENV, WORKTREE_INCLUDE_STATE: link } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(real), []);
});

test('a call that fails after the worktree add still copies', () => {
  const root = project();
  const result = call('git worktree add .claude/worktrees/a -b a && false', () => git(root, 'worktree', 'add', '-q', '.claude/worktrees/a', '-b', 'a'), { cwd: root, event: 'PostToolUseFailure' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).hookSpecificOutput.hookEventName, 'PostToolUseFailure');
  assert.equal(read(join(root, '.claude/worktrees/a'), '.env'), 'KEY=main-secret\n');
});

test('a step after the call with no record copies nothing', () => {
  const root = project();
  git(root, 'worktree', 'add', '-q', '.claude/worktrees/a', '-b', 'a');
  const result = runHook({ hook_event_name: 'PostToolUse', session_id: 'test', tool_use_id: 'toolu_none', tool_name: 'Bash', tool_input: { command: 'git worktree add .claude/worktrees/a -b a' }, cwd: root });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(root, '.claude/worktrees/a/.env')), false);
});

test('a folder in no git repo is left alone, and the step before never blocks', () => {
  const dir = folder();
  const result = call('git worktree add x', () => {}, { cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  const gone = runHook({ hook_event_name: 'PreToolUse', session_id: 'test', tool_use_id: 'toolu_gone', tool_name: 'Bash', tool_input: { command: 'git worktree add x' }, cwd: join(dir, 'missing') });
  assert.equal(gone.status, 0, gone.stderr);
  for (const input of ['null', '42', '"text"', 'not json']) {
    const odd = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', env: ENV });
    assert.equal(odd.status, 0, `${input}: ${odd.stderr}`);
    assert.equal(odd.stdout, '');
  }
});
