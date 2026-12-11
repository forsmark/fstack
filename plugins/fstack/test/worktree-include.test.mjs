import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addsWorktree, dirOfCommand, matching } from '../hooks/worktree-include.mjs';

const HOOK = fileURLToPath(new URL('../hooks/worktree-include.mjs', import.meta.url));

// Git reads no config of this machine, and every commit has the same author.
const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

const scratch = mkdtempSync(join(tmpdir(), 'worktree-include-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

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

const bash = (cwd, command) => ({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, cwd });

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

/** Adds a worktree on a new branch, then runs the hook on that command. */
function addWorktree(root, path, branch = `b${count++}`) {
  const command = `git worktree add ${path} -b ${branch}`;
  git(root, 'worktree', 'add', '-q', path, '-b', branch);
  return runHook(bash(root, command));
}

test('a git worktree add counts, also with git -C, and EnterWorktree counts', () => {
  assert.equal(addsWorktree({ tool_name: 'Bash', tool_input: { command: 'git worktree add .claude/worktrees/a -b a' } }), true);
  assert.equal(addsWorktree({ tool_name: 'Bash', tool_input: { command: 'cd /repo && git -C /repo worktree add x' } }), true);
  assert.equal(addsWorktree({ tool_name: 'EnterWorktree', tool_input: {} }), true);
  assert.equal(addsWorktree({ tool_name: 'Bash', tool_input: { command: 'git worktree list' } }), false);
  assert.equal(addsWorktree({ tool_name: 'Bash', tool_input: { command: 'git status' } }), false);
});

test('the folder of a command comes from a leading cd or a git -C', () => {
  assert.equal(dirOfCommand('cd /repo && git worktree add x'), '/repo');
  assert.equal(dirOfCommand('git -C "/my repo" worktree add x'), '/my repo');
  assert.equal(dirOfCommand('git worktree add x'), null);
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

test('a file the worktree already has stays as it is', () => {
  const root = project();
  git(root, 'worktree', 'add', '-q', '.claude/worktrees/a', '-b', 'a');
  const tree = join(root, '.claude/worktrees/a');
  write(tree, '.env', 'KEY=own\n');
  const result = runHook(bash(root, 'git worktree add .claude/worktrees/a -b a'));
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
  git(root, 'worktree', 'add', '-q', '.claude/worktrees/p', 'plain');
  runHook(bash(root, 'git worktree add .claude/worktrees/p plain'));
  assert.equal(read(tree, '.env'), 'KEY=main-secret\n');
  assert.equal(existsSync(join(tree, 'apps/web/.env.local')), false);
});

test('a command that adds no worktree copies nothing', () => {
  const root = project();
  git(root, 'worktree', 'add', '-q', '.claude/worktrees/a', '-b', 'a');
  const result = runHook(bash(root, 'git status'));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(root, '.claude/worktrees/a/.env')), false);
});

test('a worktree add from a cd into the repo finds the repo', () => {
  const root = project();
  git(root, 'worktree', 'add', '-q', '.claude/worktrees/a', '-b', 'a');
  const result = runHook(bash(folder(), `cd ${root} && git worktree add .claude/worktrees/a -b a`));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(join(root, '.claude/worktrees/a'), '.env'), 'KEY=main-secret\n');
});

test('a folder in no git repo is left alone', () => {
  const result = runHook(bash(folder(), 'git worktree add x'));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
});
