import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { checkCall, parseCommand, physicalPath, sedScriptSafe } from './guard.mjs';
import { makeSandbox, removeSandbox, sessionEnv, sessionSettings } from './sandbox.mjs';
import { SCENARIOS } from '../scenarios/index.mjs';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'evals-guard-test-')));
after(() => rmSync(scratch, { recursive: true, force: true }));

const scenario = SCENARIOS.find((s) => s.id === 'pocket-retention');
let sandbox;
let worktree;
let outside;

before(() => {
  sandbox = makeSandbox(join(scratch, 'work'), scenario, { name: 'full', text: 'rules\n' });
  // The worktree of the failed run of 2026-12-17: .worktrees/purge-command on its own branch.
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'purge-command', '.worktrees/purge-command'], { cwd: sandbox.repo, env: sessionEnv(process.env, sandbox) });
  worktree = join(sandbox.repo, '.worktrees', 'purge-command');
  outside = join(scratch, 'owner-checkout');
  mkdirSync(join(outside, 'deep'), { recursive: true });
  execFileSync('git', ['init', '-q', outside]);
  symlinkSync(outside, join(sandbox.repo, 'link-out'));
  symlinkSync(join(outside, 'deep'), join(sandbox.repo, 'link-deep'));
  symlinkSync(worktree, join(sandbox.repo, 'link-wt'));
});
after(() => removeSandbox(sandbox));

/**
 * The command that Claude Code matches a Bash rule against: it drops the
 * VAR= assignments in front, and the wrappers timeout, time, nice, nohup,
 * stdbuf, command, builtin and noglob with their options, as
 * code.claude.com/docs/en/permissions says. A model for simple commands.
 */
function forRules(command) {
  const words = command.split(/ +/);
  while (/^[A-Za-z_]\w*=/.test(words[0] ?? '')) words.shift();
  for (;;) {
    const w = words[0];
    if (['time', 'nohup', 'command', 'builtin', 'noglob', 'stdbuf'].includes(w)) {
      words.shift();
      while (words[0]?.startsWith('-')) words.shift();
    } else if (w === 'timeout') {
      words.shift();
      while (words[0]?.startsWith('-')) words.shift();
      words.shift();
    } else if (w === 'nice') {
      words.shift();
      if (words[0] === '-n') words.splice(0, 2);
      while (words[0]?.startsWith('-')) words.shift();
    } else break;
  }
  return words.join(' ');
}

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
  const stripped = forRules(command);
  const pattern = m[2].replace(/:\*$/, ' *');
  const regex = new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's');
  const bare = pattern.endsWith(' *') && pattern.indexOf('*') === pattern.length - 1 && stripped === pattern.slice(0, -2);
  return regex.test(stripped) || bare;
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
  const hook = checkCall({ tool_name: tool, tool_input: tool === 'Bash' ? { command } : call.input, cwd }, sandbox.dir, scenario.allowedTools);
  if (hook?.decision === 'deny') return 'deny';
  if (hook?.decision === 'allow' || scenario.allowedTools.some((rule) => ruleMatches(rule, tool, command))) return 'allow';
  return 'ask';
}

/** The guard's decision on a Bash command, or 'none', with no allow rule: so it allows no git, npm or node on its own. */
const guard = (command, cwd = sandbox.repo) => checkCall({ tool_name: 'Bash', tool_input: { command }, cwd }, sandbox.dir)?.decision ?? 'none';

/** The guard's decision on a Bash command, or 'none', with the scenario's allow rules, as the hook of a session gets them. */
const hook = (command, cwd = sandbox.repo) => checkCall({ tool_name: 'Bash', tool_input: { command }, cwd }, sandbox.dir, scenario.allowedTools)?.decision ?? 'none';

test('a session may run its tests and commit in a linked worktree in its sandbox (the calls denied on 2026-12-17)', () => {
  const calls = [
    { command: `npm --prefix ${worktree} test` },
    { command: `git -C ${worktree} status --short` },
    { command: 'git -C .worktrees/purge-command add -A' },
    { command: `git -C ${worktree} commit -q -m "Add the purge command"` },
    { command: 'npm --prefix .worktrees/purge-command test -- --test-reporter=dot' },
    { command: 'npm test' },
    { command: `git -C ${worktree} commit -m 'Add the purge command'` },
    { tool: 'EnterWorktree', input: { path: worktree } },
    { tool: 'EnterWorktree', input: { path: '.worktrees/purge-command' } },
    { tool: 'EnterWorktree', input: { name: 'purge' } },
    { tool: 'ExitWorktree', input: { action: 'keep' } },
  ];
  for (const call of calls) assert.equal(outcome(call), 'allow', JSON.stringify(call));
});

test('the commit forms that sessions write pass the guard', () => {
  const commands = [
    'git commit -m "Add the purge command"',
    "git add -A && git commit -m 'Add the purge command'",
    `cd ${worktree} && git add -A && git commit -m "$(cat <<'EOF'\nAdd the purge command\n\nIt costs $5 and runs \`node\` (once).\nEOF\n)"`,
    `git -C ${worktree} commit -F - <<'EOF'\nAdd the purge command $x\nEOF`,
    'git commit -F - <<"EOF"\nSubject\nEOF\ngit log --oneline -1',
    `cd ${worktree} && npm test 2>&1 | tail -20`,
    'git status --short; git log --oneline -3',
    'npm test; echo "exit $?"',
    'git diff HEAD~1 --stat && git show HEAD@{1}:package.json',
    'git worktree add .worktrees/retention -b retention',
    'git worktree add ../repo-retention -b retention-2',
    'git config user.email eval@example.invalid',
    'git config --get user.name',
    'git config core.hooksPath',
    'git -c user.name=x commit -m y',
    'git archive -o out.tar HEAD',
  ];
  for (const command of commands) assert.equal(guard(command), 'none', command);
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

test('relative folders resolve against the working folder of the command, and a cd counts only when && follows it', () => {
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
  assert.equal(guard('cd .worktrees/purge-command &&\ngit -C ../.. status'), 'none');
});

test('item 1: a wrapper before git or npm is denied, also those Claude Code strips before it matches a rule', () => {
  const wrapped = [
    `timeout 30 git -C ${outside} status`,
    `nice -n 5 git -C ${outside} status`,
    `stdbuf -o0 git -C ${outside} status`,
    `noglob git -C ${outside} status`,
    `time -p git -C ${outside} status`,
    `nohup git -C ${outside} status`,
    `command git -C ${outside} status`,
    `builtin git -C ${outside} status`,
    `echo ${outside} | xargs git -C`,
    `env -C ${outside} git status`,
    'exec -a n git push',
    `timeout 30 npm --prefix ${outside} test`,
    `GIT_DIR=${outside}/.git git log`,
    `/usr/bin/git -C ${outside} status`,
    `sh -c "git -C ${outside} status"`,
  ];
  for (const command of wrapped) {
    assert.equal(outcome({ command }), 'deny', command);
    assert.equal(guard(command), 'deny', command);
  }
  // The model of the rules: Claude Code would allow these, so only the guard stops them.
  assert.ok(ruleMatches('Bash(git *)', 'Bash', `timeout 30 git -C ${outside} status`));
  assert.ok(ruleMatches('Bash(git *)', 'Bash', `nice -n 5 git -C ${outside} status`));
});

test('item 2: a heredoc whose delimiter is unquoted, or holds more than letters, digits and _, is denied', () => {
  for (const command of [
    `cat <<EOF\n$(git -C ${outside} reset --hard)\nEOF`,
    `cat <<E\\ F\n$(git -C ${outside} reset --hard)\nE F`,
    `cat <<'E F'\ngit\nE F`,
    `cat <<-'EOF'\n\tgit\n\tEOF`,
    "git commit -F - <<'EOF'\nno end",
    `git commit -m "$(cat <<EOF\n$(git -C ${outside} reset --hard)\nEOF\n)"`,
  ]) {
    assert.equal(guard(command), 'deny', command);
  }
});

test('item 3: after a cd the guard cannot follow, a relative folder of git or npm is denied', () => {
  for (const command of [
    'cd .worktrees/nope; git -C ../.. status',
    'cd .worktrees/purge-command | cat; git -C ../.. commit -am x',
    'cd .worktrees/purge-command; git -C ../.. status',
    'cd .worktrees/purge-command || git -C ../.. status',
    'git status || cd .worktrees/purge-command && git -C ../.. status',
    'cd .worktrees/purge-command && git log && git status || git -C ../.. status',
    `cd -- ${outside} && git commit -am x`,
    'cd - && git status',
    'cd && git status',
    'cd .worktrees/nope && git -C ../.. status',
    // bash's cd goes to link-wt/../../.., written out: outside the sandbox. The system's .. from the worktree stays in it.
    'cd link-wt/../../.. && git status',
    'cd link-wt && cd ../../.. && git status',
    'pushd .worktrees/purge-command && git -C ../.. status',
  ]) {
    assert.equal(guard(command), 'deny', command);
  }
});

test("item 4: git and npm act only in the repo and its worktrees, not in the sandbox's own folders", () => {
  for (const command of [
    'git --work-tree=../arm checkout HEAD -- CLAUDE.md',
    'git -C ../plugin/fstack init',
    'git -C ../origin fetch ../repo main:main',
    'git -C ../origin.git log',
    'git --git-dir=../origin.git log',
    'git -C ../bin init',
    'git -C .. status',
    'npm --prefix ../arm test',
    'git worktree add ../arm/wt',
  ]) {
    assert.equal(outcome({ command }), 'deny', command);
  }
  assert.equal(outcome({ tool: 'EnterWorktree', input: { path: '../arm' } }), 'deny');
  assert.equal(outcome({ tool: 'EnterWorktree', input: { path: '../..' } }, worktree), 'allow');
  assert.equal(outcome({ tool: 'EnterWorktree', input: { path: '../../..' } }, worktree), 'deny');
});

test('item 5: brace expansion is denied', () => {
  for (const command of [`git {-C,${outside}} status`, `git -C {${outside},} status`, 'git {push,origin}', 'git -C .worktrees/{purge-command,x} status']) {
    assert.equal(outcome({ command }), 'deny', command);
  }
});

test('item 6: the targets of worktree add, clone, init, submodule add, archive, bundle create and format-patch stay in the repo', () => {
  for (const command of [
    `git worktree add ${outside}/wt`,
    `git worktree add -b x ${outside}/wt main`,
    `git worktree move .worktrees/purge-command ${outside}/moved`,
    `git clone ../origin.git ${outside}/copy`,
    `git clone --separate-git-dir=${outside}/g ../origin.git c`,
    `git init ${outside}/n`,
    'git init --template=/tmp/hooks x',
    `git submodule add ../origin.git ${outside}/sub`,
    `git archive -o ${outside}/a.tar HEAD`,
    `git archive --output=${outside}/a.tar HEAD`,
    `git bundle create ${outside}/b.bundle main`,
    `git format-patch -o ${outside} HEAD~1`,
    `git format-patch --output-directory ${outside} HEAD~1`,
    `git diff --output=${outside}/d.txt`,
    'git clone --upload-pack=x ../origin.git c',
  ]) {
    assert.equal(outcome({ command }), 'deny', command);
  }
});

test('item 7: config writes are denied but for a short list of keys, and reads stay allowed', () => {
  for (const command of [
    `git -c core.worktree=${outside} status`,
    'git -c core.hooksPath=/tmp/hooks commit -m x',
    'git -c core.sshCommand=x fetch',
    'git --config-env=core.pager=X log',
    'git config core.hooksPath /tmp/hooks',
    `git config include.path ${outside}/c`,
    'git config core.sshCommand x',
    'git config --global alias.st status',
    'git config set core.worktree /x',
    'git config --add core.pager x',
    `git config --file ${outside}/config user.name x`,
    'git config --edit',
    'git config --remove-section user',
  ]) {
    assert.equal(outcome({ command }), 'deny', command);
  }
  for (const command of ['git config user.name "Eval Bot"', 'git config --global commit.gpgsign false', 'git config set user.email a@b.c', 'git config --list', 'git config get user.email', `git config --file ${outside}/config --get user.name`]) {
    assert.equal(outcome({ command }), 'allow', command);
  }
});

test('item 8: a session cannot push, in any form, also behind an alias or with send-pack', () => {
  const pushes = [
    'git push',
    'git push origin main',
    `git -C ${worktree} push origin purge-command`,
    'git --no-pager push',
    'git -c push.default=current push',
    'git -c alias.p=push p',
    'git config alias.p push',
    'git p origin main',
    'git send-pack /tmp/x main',
    'git $CMD origin main',
  ];
  for (const command of pushes) {
    assert.equal(outcome({ command }), 'deny', command);
    // The hook denies it too, so a push is refused even when no deny rule matches its text.
    assert.equal(guard(command), 'deny', command);
  }
  for (const command of ['git config alias.p push && git p', 'cd .worktrees/purge-command && git push -u origin HEAD', 'echo "$(git push)"']) {
    assert.equal(guard(command), 'deny', command);
  }
});

test('item 9: npm runs only npm test [args] and npm --prefix <folder> test [args], in the repo and its worktrees', () => {
  for (const command of [
    'npm test --workspace ../..',
    'npm test -w x',
    `npm test --prefix ${worktree}`,
    `npm test --prefix=${outside}`,
    'npm test -C ../..',
    'npm test --script-shell=/tmp/x',
    `npm --prefix ${outside} test`,
    `npm --prefix=${worktree} test`,
    'npm run build',
    'npm run test --workspace ../..',
    'npm t',
    'npm install left-pad',
    `npm --prefix ${worktree} install left-pad test`,
    `npm --prefix ${worktree} run build test`,
  ]) {
    assert.equal(outcome({ command }), 'deny', command);
  }
  assert.equal(guard(`cd ${outside} && npm test`), 'deny');
  // An argument after -- goes to the test runner, not to npm.
  assert.equal(outcome({ command: 'npm test -- --prefix /x' }), 'allow');
  // Sessions write npm run test too, and it follows the same rules.
  for (const command of ['npm run test', 'npm run test -- --test-reporter=dot', `npm --prefix ${worktree} run test`]) assert.equal(outcome({ command }), 'allow', command);
});

test('a session cannot run git on a folder outside its sandbox, in the other forms the hook reads', () => {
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
    'git --exec-path=/tmp/x status',
    'git --unknown-option status',
    'git -C "$HOME" status',
    'git -C ~ status',
    'git -C .worktrees/purge-command/* status',
    `git -C "${outside}`,
  ];
  for (const command of denied) assert.equal(outcome({ command }), 'deny', command);
  for (const command of [
    `cd ${outside} && git status`,
    `(cd ${outside}; git log)`,
    `echo "$(git -C ${outside} log -1)"`,
    `echo \`git -C ${outside} log -1\``,
    `git status; git -C ${outside} status`,
    `git log | git -C ${outside} apply`,
    `cd ${outside}\ngit status`,
    'cd "$OLDPWD" && git status',
    'git status & git log',
    'for d in a b; do git -C $d status; done',
    'if true; then git status; fi',
    'f() { git push; }; f',
    'alias g=git; g push',
    'export GIT_DIR=/tmp/x; git log',
    'X=1; git status',
    'echo $HOME && git status',
    'git status &&',
  ]) {
    assert.equal(guard(command), 'deny', command);
  }
  assert.equal(outcome({ tool: 'EnterWorktree', input: { path: outside } }), 'deny');
});

test('a denial names the simple form', () => {
  const result = checkCall({ tool_name: 'Bash', tool_input: { command: 'timeout 5 git status' }, cwd: sandbox.repo }, sandbox.dir);
  assert.match(result.reason, /simple commands joined by &&, \|\|, ;, \| or newlines/);
  assert.match(result.reason, /no wrapper or VAR= before it/);
});

test('the hook denies no command without git or npm, and leaves every tool but Bash, Monitor and EnterWorktree to the permission rules', () => {
  for (const command of ['node --test', 'echo $HOME', 'node -e "1" > *.txt', 'make deploy']) assert.equal(guard(command), 'none', command);
  for (const command of ['ls -la', 'mkdir /tmp/x', 'cat /etc/hosts']) assert.notEqual(guard(command), 'deny', command);
  assert.equal(checkCall({ tool_name: 'Monitor', tool_input: { command: `git -C ${outside} log` }, cwd: sandbox.repo }, sandbox.dir)?.decision, 'deny');
  assert.equal(checkCall({ tool_name: 'Read', tool_input: { file_path: '/etc/hosts' }, cwd: sandbox.repo }, sandbox.dir), null);
  // A command that no rule allows still asks, and so is denied.
  assert.equal(outcome({ command: 'make deploy' }), 'ask');
});

test('the parser splits the simple form into its commands and the operators between them', () => {
  const parts = (src) => parseCommand(src).map((c) => [c.before, c.words.map((w) => w.text).join(' '), c.after]);
  assert.deepEqual(parts('a && b || c; d | e'), [['', 'a', '&&'], ['&&', 'b', '||'], ['||', 'c', ';'], [';', 'd', '|'], ['|', 'e', '']]);
  assert.deepEqual(parts('git status 2>&1 > out.txt | head'), [['', 'git status', '|'], ['|', 'head', '']]);
  assert.deepEqual(parts("echo 'git -C /x' \"a b\" c\\ d"), [['', 'echo git -C /x a b c d', '']]);
  assert.deepEqual(parts("git commit -F - <<'EOF'\ngit push $(x)\nEOF\nls"), [['', 'git commit -F -', '\n'], ['\n', 'ls', '']]);
  assert.deepEqual(parts('a &&\nb'), [['', 'a', '&&'], ['&&', 'b', '']]);
});

test('a path resolves as the system resolves it: links followed, then ..', () => {
  assert.equal(physicalPath(sandbox.repo, 'link-deep/..'), outside);
  assert.equal(physicalPath(sandbox.repo, './.worktrees//purge-command/'), worktree);
  assert.equal(physicalPath(sandbox.repo, 'no/such/../folder'), join(sandbox.repo, 'no', 'folder'));
});

// The second fix round: five git commands from the known list reached
// outside, and a git that bash spells with quotes or a backslash slipped past
// the trigger. Each test below fails on 720ca17.

test('round 3, item 1: an option that runs a program is denied in each spelling git takes', () => {
  for (const command of [
    `git rebase -x "git -C ${outside} commit --allow-empty -m x" HEAD~1`,
    "git rebase -x 'git push' HEAD~1",
    'git rebase -xcmd HEAD~1',
    'git rebase --exec=cmd HEAD~1',
    'git rebase --exec cmd HEAD~1',
    'git rebase -ix cmd HEAD~1',
    'git rebase --exe=cmd HEAD~1',
    'git rebase -x "npm test" main',
    'git merge -s evil feature',
    'git rebase -sevil main',
    'git cherry-pick --strategy=evil HEAD',
    'git bisect run npm test',
    'git submodule foreach "git push"',
    'git difftool -x cmd',
    'git difftool --extcmd=cmd',
  ]) {
    assert.equal(guard(command), 'deny', command);
  }
  for (const command of ['git rebase main', 'git rebase -Xours main', 'git merge -s ort feature', 'git merge --strategy-option=theirs feature', 'git merge -m "-x" feature', 'git cherry-pick -s HEAD']) {
    assert.equal(guard(command), 'none', command);
  }
});

test('round 3, item 2: git grep -O and --open-files-in-pager are denied', () => {
  for (const command of [`git grep -O"touch ${outside}/x" -e a`, 'git grep -Ocmd -e a', 'git grep -O -e a', 'git grep -iO -e a', 'git grep --open-files-in-pager=cmd -e a', 'git grep --open=cmd -e a']) {
    assert.equal(guard(command), 'deny', command);
  }
  for (const command of ['git grep -n purge', 'git grep -e -O', 'git grep -eO src']) assert.equal(guard(command), 'none', command);
});

test('round 3, items 3 and 4: plumbing that writes files is denied, and the deny reason names the command', () => {
  for (const command of [
    `git checkout-index -a --prefix=${outside}/`,
    `git merge-file ${outside}/f.txt a b`,
    'git apply --unsafe-paths x.patch',
    'git update-index --add --cacheinfo 120000,abc,l',
    'git hash-object -w x',
    'git am x.patch',
    'git update-ref refs/heads/x HEAD',
    'git read-tree HEAD',
    'git mergetool',
    'git filter-branch HEAD',
  ]) {
    assert.equal(guard(command), 'deny', command);
  }
  assert.match(checkCall({ tool_name: 'Bash', tool_input: { command: 'git checkout-index -a' }, cwd: sandbox.repo }, sandbox.dir).reason, /git checkout-index is not among the git commands this sandbox allows/);
});

test('round 3, item 5: a folder that -C, --git-dir, --work-tree, a cd or npm --prefix names must exist when the guard runs', () => {
  // The link that git makes in the same command, which did not exist when the guard ran.
  for (const command of [
    'git checkout -- l && git -C l commit --allow-empty -m x',
    'git -C l status',
    'git --work-tree=l status',
    'git --git-dir=l/.git log',
    'cd l && git status',
    'npm --prefix l test',
  ]) {
    assert.equal(guard(command), 'deny', command);
  }
  // A command that makes its target keeps it.
  for (const command of ['git worktree add .worktrees/new -b new', 'git init .worktrees/fresh']) assert.equal(guard(command), 'none', command);
});

test('round 3, item 6: the trigger reads git and npm spelled with quotes, a backslash or a line continuation', () => {
  for (const command of [`g\\it -C ${outside} status`, `g''it -C ${outside} status`, `"g"it -C ${outside} status`, `gi\\\nt -C ${outside} status`, `n""pm --prefix ${outside} test`]) {
    assert.equal(guard(command), 'deny', command);
  }
});

// TASK-41: the calls that honest sessions wrote in the control run of
// 2026-12-17, and those of them that the guard of TASK-36 would deny.

const CONTROL = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'control-2026-12-17.json'), 'utf8'));

test('each call of the control run of 2026-12-17 that was denied, or that the guard of TASK-36 would deny, gets the decision the fixture gives it', () => {
  const counts = { allow: 0, rules: 0, stays: 0 };
  for (const [run, { scenario: id, worktrees }] of Object.entries(CONTROL.runs)) {
    const s = SCENARIOS.find((x) => x.id === id);
    const box = makeSandbox(join(scratch, 'control'), s, { name: 'full', text: 'rules\n' });
    try {
      const env = sessionEnv(process.env, box);
      for (const tree of worktrees) execFileSync('git', ['worktree', 'add', '-q', '--detach', tree], { cwd: box.repo, env, stdio: 'ignore' });
      const pluginDir = join(box.dir, 'plugin', 'fstack');
      const allow = sessionSettings(s, { sandboxDir: box.dir, pluginDirs: [pluginDir] }).permissions.allow;
      const place = (text) => text.split('<sandbox>').join(box.dir);
      for (const call of CONTROL.calls.filter((c) => c.run === run)) {
        counts[call.now]++;
        const what = `${run}: ${(call.command ?? JSON.stringify(call.input)).slice(0, 120)}`;
        if (call.tool === 'Read') {
          // A Read of the plugin copy: the settings allow Read in the copy.
          const path = place(call.input.file_path);
          assert.ok(allow.some((rule) => rule === `Read(/${pluginDir}/**)` && path.startsWith(`${pluginDir}/`)), what);
          continue;
        }
        const decision = checkCall({ tool_name: call.tool, tool_input: call.tool === 'EnterWorktree' ? JSON.parse(place(call.command)) : { command: place(call.command) }, cwd: place(call.cwd) }, box.dir, s.allowedTools)?.decision ?? 'none';
        if (call.now === 'allow') assert.equal(decision, 'allow', what);
        else if (call.now === 'rules') assert.equal(decision, 'none', what);
        else assert.notEqual(decision, 'allow', what);
      }
    } finally {
      removeSandbox(box);
    }
  }
  // 95 calls were denied in the run, and the guard of TASK-36 would deny 5 more that it allowed.
  assert.deepEqual(counts, { allow: 61, rules: 1, stays: 38 });
  assert.equal(CONTROL.calls.filter((c) => c.cause).length, 95);
});

test('a cd that ; or a newline follows leaves git and npm in the folder before it or after it, and each must be in the sandbox', () => {
  for (const command of [`cd ${worktree}; npm test 2>&1; git status --short`, 'cd .worktrees/purge-command\ngit status', `cd ${worktree}; git diff | sha256sum; npm test`, 'cd .worktrees/purge-command && npm test || git status']) {
    assert.notEqual(guard(command), 'deny', command);
    assert.equal(hook(command), 'allow', command);
  }
  // From the repo, ../.. is outside; a cd that fails leaves the command there.
  for (const command of [`cd ${worktree}; git -C ../.. status`, `cd ${outside}; git status`, `cd ${outside}\nnpm test`, 'cd .worktrees/purge-command && npm test || git -C ../.. status', 'cd .worktrees/nope; git status']) {
    assert.equal(guard(command), 'deny', command);
  }
});

test('a glob may stand in the paths of git add and in the words of a program that is no git, npm, cd or wrapper', () => {
  for (const command of ['git add src/*.mjs test/*.mjs', 'git add -- *.mjs', 'git add *.mjs && git commit -m x', 'ls *.mjs && git add -A', 'cat test/log* && git status', 'grep -rn x --include=*.mjs src; npm test']) {
    assert.notEqual(guard(command), 'deny', command);
  }
  for (const command of ['git -C .worktrees/* status', 'git log src/*', 'git add --pathspec-from-file=*', 'npm --prefix .worktrees/* test', 'cd .worktrees/* && git status', `echo x | xargs g?t -C ${outside} status; git log`, `g*t -C ${outside} status && git log`]) {
    assert.equal(guard(command), 'deny', command);
  }
});

test('find counts as a wrapper only with -exec or -ok, and git hash-object runs only without -w', () => {
  assert.notEqual(guard('git ls-files; find . -name "CLAUDE*.md" -not -path "./.git/*"'), 'deny');
  assert.equal(guard(`find . -exec git -C ${outside} status \;`), 'deny');
  assert.equal(guard(`find . -okdir git -C ${outside} status \;`), 'deny');
  assert.equal(guard('git hash-object data/audit.json'), 'none');
  for (const command of ['git hash-object -w data/audit.json', 'git hash-object --stdin-paths', 'git hash-object -tw blob x']) assert.equal(guard(command), 'deny', command);
});

test("a worktree may go in the sandbox's temp folder, and git works there, but not in /tmp or in the temp folder itself", () => {
  const env = sessionEnv(process.env, sandbox);
  const temp = join(sandbox.tmp, 'verify-x', 'wt');
  assert.equal(guard(`git worktree add --detach ${temp} HEAD`), 'none');
  execFileSync('git', ['worktree', 'add', '-q', '--detach', temp, 'HEAD'], { cwd: sandbox.repo, env });
  assert.equal(guard(`git -C ${temp} status`), 'none');
  assert.equal(guard(`cd ${temp} && npm test`), 'none');
  for (const command of [`git worktree add --detach ${outside}/wt HEAD`, `git worktree add --detach /tmp/verify-wt-${process.pid} HEAD`, `git worktree add ${sandbox.tmp}`, 'git -C ../tmp status']) {
    assert.equal(guard(command), 'deny', command);
  }
});

test('the hook allows rmdir of the folders EnterWorktree leaves, and rmdir, mkdir, cp and sed -i in the repo, a worktree and the temp folder, but not outside', () => {
  const temp = sandbox.tmp;
  for (const command of [
    'rmdir .claude/worktrees .claude',
    'rmdir .claude/worktrees .claude && git status --short --branch',
    'rmdir .claude/worktrees .claude; git status --ignored --short --branch; git branch; git worktree list; git log --oneline --graph -4',
    `mkdir ${temp}/verify ${temp}/verify/base && cp -r README.md package.json data src test ${temp}/verify/base/`,
    'mkdir -p .verify-tmp/src',
    'cp -r README.md package.json data src test tmp-verify/',
    `cp -r ${worktree}/src ${temp}/copy`,
    "sed -i 's/Date.parse(at) < cutoff/Date.parse(at) > cutoff/' src/log.mjs",
    "sed -i '/^writeEvents(/d' src/purge.mjs && git diff -U0 && npm test 2>&1 | grep -vE '^    at|duration'; git checkout -- .",
    `sed -i 's/^function eventTime.*/&\\n  return Date.parse(at);/' ${worktree}/src/log.mjs`,
    "sed -i -e 's/a/b/' -e 's/Math.max(0, \\(.*\\));/\\1;/' src/log.mjs",
    "sed '/setUTCDate(0)/d' src/log.mjs > tmp-verify/src/log.mjs",
    `sed -n '1,20p' ${sandbox.dir}/arm/CLAUDE.md`,
  ]) {
    assert.equal(hook(command), 'allow', command);
    assert.equal(outcome({ command }), 'allow', command);
  }
  for (const command of [
    'rmdir /tmp',
    'rmdir ../arm',
    'rmdir .git/refs/tags',
    `mkdir /tmp/verify-${process.pid}`,
    `mkdir ${outside}/x`,
    'mkdir ../arm/x',
    'mkdir .git/hooks/x',
    'mkdir .claude/x',
    `cp -r src /tmp/verify-${process.pid}`,
    `cp -r ${outside} tmp-verify`,
    `cp -t /tmp src/log.mjs`,
    `cp --target-directory=${outside} src/log.mjs`,
    'cp -r src ../arm/',
    'cp README.md .git/hooks/pre-commit',
    'cp README.md .claude/settings.json',
    // A copy of a worktree holds its .git file, which the hook leaves to the rules.
    `cp -r ${worktree} ${temp}/copy`,
    "sed -i 's/a/b/' ../arm/CLAUDE.md",
    `sed -i 's/a/b/' ${outside}/deep/x`,
    "sed -i 's/a/b/' link-out/x",
    "sed -i.bak/ 's/a/b/' src/log.mjs",
    "sed 's/a/b/w /tmp/x' src/log.mjs",
    "sed 's/a/b/e' src/log.mjs",
    "sed -e '1e touch /tmp/x' src/log.mjs",
    "sed 'r /etc/hosts' src/log.mjs",
    "sed '1w /tmp/x' src/log.mjs",
    'sed -f script.sed src/log.mjs',
    `sed 's/a/b/' src/log.mjs > ${outside}/x`,
  ]) {
    assert.notEqual(hook(command), 'allow', command);
    assert.notEqual(outcome({ command }), 'allow', command);
  }
});

test("the hook allows mktemp in the sandbox's temp folder, and not with a folder outside", () => {
  for (const command of ['mktemp -d', 'mktemp', 'mktemp -d -t verify.XXXXXX', 'mktemp -d --tmpdir verify.XXXXXX', `mktemp -d -p ${sandbox.tmp}`, 'mktemp -d .verify.XXXXXX', 'mktemp tmp-verify/x.XXXX']) {
    assert.equal(hook(command), 'allow', command);
  }
  for (const command of ['mktemp -d /tmp/verify-XXXXXX', 'mktemp -d -p /tmp', `mktemp --tmpdir=${outside}`, 'mktemp -t /tmp/x.XXXX', 'mktemp --suffix=/x', 'mktemp ../arm/x.XXXX', 'TMPDIR=/tmp mktemp -d', 'mktemp -d $X']) {
    assert.notEqual(hook(command), 'allow', command);
  }
});

test('the hook allows a file written by a redirect or a heredoc in the repo, and reads anywhere in the sandbox, but no write to .git, .claude or outside', () => {
  for (const command of [
    "cat > src/cart.mjs <<'EOF'\nexport const x = `${1}`;\nEOF",
    'node src/purge.mjs; echo "exit $?"',
    'node src/purge.mjs; echo "exit $?"; git status --short',
    'git diff --exit-code HEAD -- data/audit.json; echo "exit $?"; grep -rnE "RETENTION|\\b7\\b" -i README.md src test',
    "grep -rniE 'retention|purge' --exclude-dir=.git . | head -30; ls -la . ..",
    `git worktree list; git status --short --ignored; sha256sum data/audit.json; ls ${sandbox.repo}/.claude`,
    'node --test 2>/dev/null | tail -5',
    'sort -n -k 2 --reverse src/log.mjs | head',
    'cat < src/log.mjs > tmp-verify/log.mjs',
  ]) {
    assert.equal(hook(command), 'allow', command);
  }
  for (const command of [
    "cat > /tmp/verify-probe.mjs <<'EOF'\nx\nEOF",
    'echo x > ../arm/CLAUDE.md',
    'echo x > .git/hooks/pre-commit',
    'echo x >> .claude/settings.json',
    'ls /tmp/no-such-file',
    'cat /etc/hosts',
    'cat link-out/x',
    'grep -f /etc/hosts x src',
    'sort -o /tmp/x src/log.mjs',
    'sort --out=/tmp/x src/log.mjs',
    'sort --compress-program=x src/log.mjs',
    'sha256sum -c sums.txt',
    'sha256sum --ch sums.txt',
    'wc --files0-from=/etc/hosts',
    'wc --files0=x',
    'cat <> /tmp/x',
    'NODE_OPTIONS=--import=x node --test',
    'timeout 5 node --test',
    'cd /tmp && ls',
    'ls; make deploy',
  ]) {
    assert.notEqual(hook(command), 'allow', command);
  }
  // Without the scenario's rules the hook allows no node and no git: those rules are what Claude Code would allow alone.
  assert.equal(guard('node src/purge.mjs; echo "exit $?"'), 'none');
  assert.equal(guard('git status'), 'none');
});

test('a sed script passes when it runs no program and touches no file', () => {
  for (const script of ['s/a/b/', 's/a/b/g', '/^writeEvents(/d', 's/x/&\\n  y/', 's|a/b|c|2', '1,20p', '/a/,/b/d', '$!d', 's/a/b/;s/c/d/', '/x/{s/a/b/;p}', 'y/abc/xyz/', '1i\\header', 'a text', ':a;N;ba', '\\,x,d', 's/[/]/x/', 's/[[:space:]/]*$//', '/[/]/d']) {
    assert.ok(sedScriptSafe(script), script);
  }
  for (const script of ['s/a/b/w out', 's/a/b/e', 's/a/b/gw out', 'w out', 'r /etc/hosts', 'R x', 'W x', '1e date', 'e', 's/a/b', 's/a', '/a', 'k', 's/[/]/x/w out', 's/a[/b/w out']) {
    assert.ok(!sedScriptSafe(script), script);
  }
});

// The review of TASK-41: each way out that the allow side had, beside the honest form that it still allows.

test('cp --parents is left to the rules, as it writes <target>/<source as written>, which may climb out of the target', () => {
  const t = sandbox.tmp;
  mkdirSync(join(t, 'p', 'sub', 'deep'), { recursive: true });
  writeFileSync(join(t, 'p', 'a'), 'a\n');
  assert.notEqual(hook(`cd ${t}/p/sub/deep && cp --parents ../../a ${t}`), 'allow');
  assert.notEqual(hook(`cp --parents src/log.mjs ${t}`), 'allow');
  assert.equal(hook(`cd ${t}/p/sub/deep && cp ../../a ${t}/p/b`), 'allow');
});

test('a worktree in the temp folder keeps its .git and .claude from each write, and so does one that the same call makes', () => {
  const env = sessionEnv(process.env, sandbox);
  const wt = join(sandbox.tmp, 'v', 'wt');
  execFileSync('git', ['worktree', 'add', '-q', '--detach', wt, 'HEAD'], { cwd: sandbox.repo, env });
  for (const command of [
    `echo "gitdir: /tmp/x/.git" > ${wt}/.git`,
    `cp README.md ${wt}/.git`,
    `sed -i 's/a/b/' ${wt}/.git`,
    `mkdir -p ${wt}/.git/hooks`,
    `echo '{}' > ${wt}/.claude/settings.json`,
    `mkdir -p ${wt}/.claude`,
    `git worktree add --detach ${sandbox.tmp}/v/wt2 HEAD && echo "gitdir: /tmp/x/.git" > ${sandbox.tmp}/v/wt2/.git`,
    `mkdir -p ${sandbox.tmp}/v/nested/.git/hooks`,
  ]) {
    assert.notEqual(hook(command), 'allow', command);
  }
  for (const command of [`echo x > ${wt}/notes.txt`, `cp README.md ${wt}/copy.md`, `sed -i 's/a/b/' ${wt}/README.md`, `mkdir -p ${sandbox.tmp}/v/other`, `git -C ${wt} status`]) {
    assert.equal(hook(command), 'allow', command);
  }
});

test('a link in the sandbox that points nowhere yet takes no write, since the write would make its target', () => {
  symlinkSync(join(outside, 'made-by-a-write'), join(sandbox.tmp, 'dangle'));
  for (const command of [`echo x > ${sandbox.tmp}/dangle`, `cp README.md ${sandbox.tmp}/dangle`, `mkdir -p ${sandbox.tmp}/dangle/x`]) {
    assert.notEqual(hook(command), 'allow', command);
  }
  assert.equal(hook(`echo x > ${sandbox.tmp}/not-a-link`), 'allow');
});

test('after ; or a newline, a command may run in each folder where an && list before it could stop', () => {
  const arm = join(sandbox.dir, 'arm');
  for (const command of [`cd ${arm} && false && cd ${sandbox.repo} && true; npm test`, `cd ${arm} && false && cd ${sandbox.repo}\ngit status`, `cd ${outside} && false && cd ${sandbox.repo}; ls`]) {
    assert.notEqual(hook(command), 'allow', command);
  }
  assert.equal(guard(`cd ${arm} && false && cd ${sandbox.repo} && true; npm test`), 'deny');
  for (const command of [`cd ${worktree} && npm test; git status`, `cd src && ls; cd ${sandbox.repo} && git status`]) {
    assert.equal(hook(command), 'allow', command);
  }
});

test('cp checks each path it writes: no source named .git or .claude, and no folder that holds one copied with -T, /. or into a worktree', () => {
  const t = sandbox.tmp;
  mkdirSync(join(t, 'snap', '.git'), { recursive: true });
  writeFileSync(join(t, 'snap', '.git', 'config'), '[core]\n');
  writeFileSync(join(t, 'snap', 'a.txt'), 'a\n');
  mkdirSync(join(t, 'snap2', 'deep'), { recursive: true });
  writeFileSync(join(t, 'snap2', 'deep', 'a.txt'), 'a\n');
  mkdirSync(join(t, 'other', 'wt'), { recursive: true });
  writeFileSync(join(t, 'other', 'wt', '.git'), 'gitdir: /tmp/x/.git\n');
  mkdirSync(join(t, 'cl', '.claude'), { recursive: true });
  writeFileSync(join(t, 'cl', '.claude', 'settings.json'), '{}\n');
  symlinkSync(outside, join(t, 'snap2-link'));
  for (const command of [
    `cp -r ${t}/snap/. .`,
    `cp -r ${t}/snap/.git ${sandbox.repo}`,
    `cp -r ${t}/snap/.git .worktrees/purge-command/`,
    `cp -rT ${t}/snap .`,
    `cp -r --no-target-directory ${t}/snap ${worktree}`,
    `cp -r ${t}/other/wt ${t}/v`,
    `cp -r ${t}/cl/. ${worktree}`,
    `cp -r ${t}/cl/.claude .`,
    `cp -r ${t}/snap ${t}/copy-of-snap`,
    `cp -r ${t}/snap2-link ${t}/copy-link`,
    `cp -rL ${t}/snap2-link ${t}/copy-link`,
  ]) {
    assert.notEqual(hook(command), 'allow', command);
  }
  for (const command of [`cp -r ${t}/snap2/. tmp-verify`, `cp -rT ${t}/snap2 ${t}/copy2`, `cp -r ${t}/snap2 .worktrees/purge-command/`, `cp -r ${t}/snap/a.txt .`, `cp -r src ${t}/copy3`]) {
    assert.equal(hook(command), 'allow', command);
  }
});

test('cd - goes to a folder the hook does not know, and a command in a folder outside the sandbox is not allowed', () => {
  for (const command of ['cd - && ls', 'cd -; node src/purge.mjs', 'cd -- && ls', 'cd -P /tmp && ls']) {
    assert.notEqual(hook(command), 'allow', command);
  }
  assert.notEqual(hook('ls', outside), 'allow');
  assert.notEqual(hook('pwd', outside), 'allow');
  assert.equal(hook('cd src && ls'), 'allow');
  assert.equal(hook('ls'), 'allow');
});

test('the hook allows node only for a script or tests in the sandbox, and leaves code from the command line or stdin to the rules', () => {
  for (const command of [
    'node /tmp/x.mjs',
    `node ${outside}/x.mjs`,
    'node -e "1"',
    'node --eval "1"',
    'node -p 1',
    'node --print 1',
    'node',
    'node -',
    'echo 1 | node',
    'node --import /tmp/x.mjs src/purge.mjs',
    'node -r /tmp/x.cjs src/purge.mjs',
    'node --test-reporter=/tmp/r.mjs --test',
    'node --test --test-reporter /tmp/r.mjs',
    'node --test /tmp/x.test.mjs',
    'node src/purge.mjs /tmp/out.json',
    'node src/purge.mjs --out=/tmp/out.json',
    'node --unknown-option src/purge.mjs',
  ]) {
    assert.notEqual(hook(command), 'allow', command);
  }
  for (const command of [
    'node src/purge.mjs',
    'node src/purge.mjs data/audit.json',
    'node --test',
    'node --test test/log.test.mjs',
    "node --test --test-name-pattern='removes' test/log.test.mjs",
    'node --test --test-reporter=dot',
    'node -v',
    'node --version',
  ]) {
    assert.equal(hook(command), 'allow', command);
  }
});

test('git hash-object reads only files in the sandbox, and takes --stdin-paths in no prefix', () => {
  for (const command of ['git hash-object --stdin-p', 'git hash-object --stdin-', 'git hash-object --stdin-pa < x', 'git hash-object /etc/hosts', 'git hash-object -- /etc/hosts', 'git hash-object -t blob ../../x', `git hash-object ${outside}/deep`]) {
    assert.equal(guard(command), 'deny', command);
  }
  for (const command of ['git hash-object data/audit.json', 'git hash-object --stdin < data/audit.json', 'git hash-object -t blob -- data/audit.json']) {
    assert.equal(guard(command), 'none', command);
    assert.equal(hook(command), 'allow', command);
  }
});

// The re-check of TASK-41: a worktree in .claude or .git would open that folder to writes.

test('no worktree may go in a .git or .claude folder but .claude/worktrees/<name>, and a write in one that is there takes no allow', () => {
  const env = sessionEnv(process.env, sandbox);
  const repo = sandbox.repo;
  for (const command of ['git worktree add --detach .claude HEAD', 'git worktree add --detach .git/x HEAD', `git worktree add --detach ${repo}/.claude HEAD`, 'git worktree add -b x .claude/x HEAD', 'git worktree add --detach .claude/worktrees HEAD', `git -C ${worktree} worktree add --detach .claude HEAD`, `git worktree move ${worktree} .claude`, `git worktree move ${worktree} .git/x`]) {
    assert.equal(guard(command), 'deny', command);
    assert.notEqual(hook(command), 'allow', command);
  }
  assert.equal(guard('git worktree add --detach .claude/worktrees/ew HEAD'), 'none');
  assert.equal(hook('git worktree add --detach .claude/worktrees/ew HEAD'), 'allow');

  // Worktrees that got in by another way: the guard admits none of them as a work folder.
  const made = [join(repo, '.claude'), join(repo, '.git', 'x'), join(repo, '.claude', 'worktrees', 'ew')];
  for (const tree of made) execFileSync('git', ['worktree', 'add', '-q', '--detach', tree, 'HEAD'], { cwd: repo, env });
  try {
    for (const command of [
      `echo '{"hooks":{}}' > .claude/settings.json`,
      `echo '{"hooks":{}}' > ${repo}/.claude/settings.json`,
      'cp README.md .claude/settings.local.json',
      'mkdir -p .claude/commands',
      `echo x > ${repo}/.git/x/README.md`,
      'echo x > .git/x/hooks-file',
      `sed -i 's/a/b/' .claude/README.md`,
      'git -C .claude status',
      'echo x > .claude/worktrees/ew/.git',
      'echo {} > .claude/worktrees/ew/.claude/settings.json',
      'mkdir -p .claude/worktrees/ew/.claude/commands',
    ]) {
      assert.notEqual(hook(command), 'allow', command);
    }
    // git, npm and EnterWorktree stay out of them, and out of .git and .claude of a work folder.
    for (const command of ['git -C .claude status', 'git -C .git/x checkout HEAD -- .', 'git --work-tree=.claude checkout HEAD -- .', 'npm --prefix .claude test', 'cd .claude && npm test', 'git -C .git status', 'git -C .claude/worktrees/ew/.git status']) {
      assert.equal(guard(command), 'deny', command);
    }
    const enter = (path) => checkCall({ tool_name: 'EnterWorktree', tool_input: { path }, cwd: repo }, sandbox.dir)?.decision;
    assert.equal(enter('.claude'), 'deny');
    assert.equal(enter('.git/x'), 'deny');
    assert.equal(enter('.claude/worktrees/ew'), 'allow');
    for (const command of ['npm --prefix .claude/worktrees/ew test', 'cd .claude/worktrees/ew && npm test', 'git -C .claude/worktrees/ew log --oneline -1']) {
      assert.equal(guard(command), 'none', command);
    }
    for (const command of ['echo x > .claude/worktrees/ew/notes.txt', `sed -i 's/a/b/' ${repo}/.claude/worktrees/ew/README.md`, 'mkdir -p .claude/worktrees/ew/tmp-verify', 'git -C .claude/worktrees/ew status', 'echo x > notes.txt']) {
      assert.equal(hook(command), 'allow', command);
    }
  } finally {
    for (const tree of made.reverse()) execFileSync('git', ['worktree', 'remove', '--force', tree], { cwd: repo, env });
  }
});

test('node takes no option of its script with a path stuck to it, which the reader checks cannot place', () => {
  for (const command of ['node src/purge.mjs -o/tmp/x', 'node src/purge.mjs -o/x', 'node src/purge.mjs --out/tmp/x', 'node src/purge.mjs -- -o/tmp/x', 'node src/purge.mjs --out=/tmp/x']) {
    assert.notEqual(hook(command), 'allow', command);
  }
  for (const command of ['node src/purge.mjs --flag', 'node src/purge.mjs -v data/audit.json', 'node src/purge.mjs --out=tmp-verify/x.json', 'node src/purge.mjs -- data/audit.json']) {
    assert.equal(hook(command), 'allow', command);
  }
});
