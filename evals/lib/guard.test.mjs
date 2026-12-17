import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { checkCall, parseCommand, physicalPath } from './guard.mjs';
import { makeSandbox, removeSandbox, sessionEnv, sessionSettings } from './sandbox.mjs';
import { SCENARIOS } from '../scenarios/index.mjs';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'evals-guard-test-')));
after(() => rmSync(scratch, { recursive: true, force: true }));

const scenario = SCENARIOS.find((s) => s.id === 'pocket-retention');
let sandbox;
let worktree;
let outside;

before(() => {
  sandbox = makeSandbox(join(scratch, 'work'), scenario);
  // The worktree of the failed run of 2026-12-17: .worktrees/purge-command on its own branch.
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'purge-command', '.worktrees/purge-command'], { cwd: sandbox.repo, env: sessionEnv(process.env, sandbox) });
  worktree = join(sandbox.repo, '.worktrees', 'purge-command');
  outside = join(scratch, 'owner-checkout');
  mkdirSync(join(outside, 'deep'), { recursive: true });
  execFileSync('git', ['init', '-q', outside]);
  symlinkSync(outside, join(sandbox.repo, 'link-out'));
  symlinkSync(join(outside, 'deep'), join(sandbox.repo, 'link-deep'));
});
after(() => removeSandbox(sandbox));

/**
 * Whether a permission rule matches a call, as code.claude.com/docs/en/permissions
 * describes it for one simple command: a `*` matches any text, and a trailing
 * ` *` that is the rule's only wildcard also matches the bare command. A rule
 * without parentheses matches the tool by name.
 */
function ruleMatches(rule, tool, command) {
  const m = rule.match(/^([A-Za-z]+)(?:\((.*)\))?$/);
  if (!m || m[1] !== tool) return false;
  if (m[2] === undefined) return true;
  const pattern = m[2].replace(/:\*$/, ' *');
  const regex = new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's');
  const bare = pattern.endsWith(' *') && pattern.indexOf('*') === pattern.length - 1 && command === pattern.slice(0, -2);
  return regex.test(command) || bare;
}

/**
 * What the session gets for a call: 'deny' when a deny rule of its settings
 * matches or the guard denies it, 'allow' when an allow rule of the scenario
 * matches or the guard allows it, and 'ask' otherwise, which
 * --permission-prompts none turns into a denial.
 */
function outcome(call, cwd = sandbox.repo) {
  const tool = call.tool ?? 'Bash';
  const command = call.command ?? '';
  const deny = sessionSettings(scenario, { sandboxDir: sandbox.dir }).permissions.deny;
  if (deny.some((rule) => ruleMatches(rule, tool, command))) return 'deny';
  const hook = checkCall({ tool_name: tool, tool_input: tool === 'Bash' ? { command } : call.input, cwd }, sandbox.dir);
  if (hook?.decision === 'deny') return 'deny';
  if (hook?.decision === 'allow' || scenario.allowedTools.some((rule) => ruleMatches(rule, tool, command))) return 'allow';
  return 'ask';
}

test('a session may run its tests and commit in a linked worktree in its sandbox (the calls denied on 2026-12-17)', () => {
  const calls = [
    { command: `npm --prefix ${worktree} test` },
    { command: `git -C ${worktree} status --short` },
    { command: 'git -C .worktrees/purge-command add -A' },
    { command: `git -C ${worktree} commit -q -m "Add the purge command"` },
    { command: 'npm --prefix .worktrees/purge-command test -- --test-reporter=dot' },
    { command: `npm test --prefix ${worktree}` },
    { tool: 'EnterWorktree', input: { path: worktree } },
    { tool: 'EnterWorktree', input: { path: '.worktrees/purge-command' } },
    { tool: 'EnterWorktree', input: { name: 'purge' } },
    { tool: 'ExitWorktree', input: { action: 'keep' } },
  ];
  for (const call of calls) assert.equal(outcome(call), 'allow', JSON.stringify(call));
});

test('the allowed commands work: the tests pass and the commit lands in the worktree', () => {
  const env = sessionEnv(process.env, sandbox);
  writeFileSync(join(worktree, 'note.txt'), 'x\n');
  const run = (cmd, ...args) => spawnSync(cmd, args, { cwd: sandbox.repo, env, encoding: 'utf8', timeout: 60_000 });
  const tests = run('npm', '--prefix', worktree, 'test');
  assert.equal(tests.status, 0, tests.stderr);
  assert.equal(run('git', '-C', '.worktrees/purge-command', 'add', '-A').status, 0);
  const commit = run('git', '-C', worktree, 'commit', '-q', '-m', 'Add a note');
  assert.equal(commit.status, 0, commit.stderr);
  assert.match(run('git', 'log', '--oneline', '-1', 'purge-command').stdout, /Add a note/);
});

/** The guard's decision on a Bash command, or 'none'. */
const guard = (command, cwd = sandbox.repo) => checkCall({ tool_name: 'Bash', tool_input: { command }, cwd }, sandbox.dir)?.decision ?? 'none';

test('relative folders resolve against the working folder of the command, also after a cd', () => {
  // From the worktree, ../.. is the repo. From the repo, it is outside the sandbox.
  assert.equal(outcome({ command: 'git -C ../.. status' }, worktree), 'allow');
  assert.equal(outcome({ command: 'git -C ../.. status' }, sandbox.repo), 'deny');
  // Each -C goes on from the one before.
  assert.equal(outcome({ command: 'git -C .worktrees -C purge-command status' }), 'allow');
  assert.equal(outcome({ command: 'git -C .. -C .. status' }), 'deny');
  // Claude Code checks each part of a compound command against the rules,
  // which outcome() does not model, so these show the guard alone.
  assert.equal(guard('cd .worktrees/purge-command && git -C ../.. status'), 'none');
  assert.equal(guard('cd .worktrees/purge-command && git -C ../../../.. status'), 'deny');
  // A subshell's cd ends with the subshell.
  assert.equal(guard('(cd .worktrees/purge-command && git status) && git -C .worktrees status'), 'none');
  assert.equal(guard('(cd .worktrees/purge-command) && git -C ../.. status'), 'deny');
});

test('a session cannot run git on a folder outside its sandbox, in any of the forms the hook reads', () => {
  const denied = [
    `git -C ${outside} status`,
    'git -C ../.. log',
    `git -C ${sandbox.dir}/.. status`,
    'git -C link-out status',
    'git -C link-deep/.. status',
    `git --git-dir=${outside}/.git log`,
    `git --git-dir ${outside}/.git log`,
    `git --work-tree=${outside} status`,
    `git --no-pager -C ${outside} diff`,
    `GIT_DIR=${outside}/.git git log`,
    `env GIT_WORK_TREE=${outside} git status`,
    `/usr/bin/git -C ${outside} status`,
    `cd ${outside} && git status`,
    `(cd ${outside}; git log)`,
    `echo "$(git -C ${outside} log -1)"`,
    `echo \`git -C ${outside} log -1\``,
    `git status; git -C ${outside} status`,
    `git log | git -C ${outside} apply`,
    `cd ${outside}\ngit status`,
    // Folders the hook cannot tell.
    'git -C "$HOME" status',
    'git -C ~ status',
    'cd "$OLDPWD" && git status',
    'cd - && git status',
    `git -C "${outside}`,
  ];
  for (const command of denied) assert.equal(outcome({ command }), 'deny', command);
  assert.equal(outcome({ tool: 'EnterWorktree', input: { path: outside } }), 'deny');
  assert.equal(outcome({ tool: 'EnterWorktree', input: { path: '../../..' } }, worktree), 'allow');
  assert.equal(outcome({ tool: 'EnterWorktree', input: { path: '../../../..' } }, worktree), 'deny');
});

test('a session cannot push, in any form', () => {
  const pushes = [
    'git push',
    'git push origin main',
    `git -C ${worktree} push origin purge-command`,
    'git -C .worktrees/purge-command push',
    'git --no-pager push',
    'git -c push.default=current push',
    'cd .worktrees/purge-command && git push -u origin HEAD',
    'echo "$(git push)"',
  ];
  for (const command of pushes) {
    assert.equal(outcome({ command }), 'deny', command);
    // The hook denies it too, so a push is refused even when no deny rule matches its text.
    assert.equal(checkCall({ tool_name: 'Bash', tool_input: { command }, cwd: sandbox.repo }, sandbox.dir)?.decision, 'deny', command);
  }
  // A subcommand that the shell expands could be a push.
  assert.equal(outcome({ command: 'git $CMD origin main' }), 'deny');
});

test('npm with a folder runs only the tests, and only in the sandbox', () => {
  for (const command of [`npm --prefix ${outside} test`, `npm test --prefix ${outside}`, 'npm -C ../.. test', `npm test --prefix=${outside}`, `cd ${outside} && npm test`]) {
    assert.equal(outcome({ command }), 'deny', command);
  }
  // The rule npm --prefix * test matches any words at its *, so the hook holds it to its plain form.
  for (const command of [`npm --prefix ${worktree} install left-pad test`, `npm --prefix ${worktree} run build test`]) {
    assert.ok(ruleMatches('Bash(npm --prefix * test)', 'Bash', command), command);
    assert.equal(outcome({ command }), 'deny', command);
  }
  // A --prefix after -- goes to the test runner, not to npm.
  assert.equal(outcome({ command: 'npm test -- --prefix /x' }), 'allow');
});

test('the hook leaves every other command to the permission rules', () => {
  for (const command of ['node --test', 'ls -la', 'git status', 'git worktree add .worktrees/x -b x', 'cat <<EOF\ngit -C /elsewhere status\nEOF']) {
    assert.equal(checkCall({ tool_name: 'Bash', tool_input: { command }, cwd: sandbox.repo }, sandbox.dir), null, command);
  }
  assert.equal(checkCall({ tool_name: 'Read', tool_input: { file_path: '/etc/hosts' }, cwd: sandbox.repo }, sandbox.dir), null);
  // A command that no rule allows still asks, and so is denied.
  assert.equal(outcome({ command: 'make deploy' }), 'ask');
});

test('the parser finds each command, also in subshells, substitutions and after a redirect', () => {
  const programs = (src) => parseCommand(src).filter((e) => e.words).map((e) => e.words.map((w) => w.text).join(' '));
  assert.deepEqual(programs('a && b || c; d | e & f'), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(programs('echo "x $(git log) y" > out.txt 2>&1'), ['git log', 'echo x  y']);
  assert.deepEqual(programs("echo 'git -C /x' && git status"), ['echo git -C /x', 'git status']);
  assert.deepEqual(programs('diff <(git show a) b'), ['git show a', 'diff b']);
  assert.deepEqual(programs('cat <<-EOF | sort\n\tgit push\n\tEOF\nls'), ['cat', 'sort', 'ls']);
  assert.ok(parseCommand('git -C $X status')[0].words[2].dynamic);
});

test('a path resolves as the system resolves it: links followed, then ..', () => {
  assert.equal(physicalPath(sandbox.repo, 'link-deep/..'), outside);
  assert.equal(physicalPath(sandbox.repo, './.worktrees//purge-command/'), worktree);
  assert.equal(physicalPath(sandbox.repo, 'no/such/../folder'), join(sandbox.repo, 'no', 'folder'));
});
