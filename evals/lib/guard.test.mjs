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
  const hook = checkCall({ tool_name: tool, tool_input: tool === 'Bash' ? { command } : call.input, cwd }, sandbox.dir);
  if (hook?.decision === 'deny') return 'deny';
  if (hook?.decision === 'allow' || scenario.allowedTools.some((rule) => ruleMatches(rule, tool, command))) return 'allow';
  return 'ask';
}

/** The guard's decision on a Bash command, or 'none'. */
const guard = (command, cwd = sandbox.repo) => checkCall({ tool_name: 'Bash', tool_input: { command }, cwd }, sandbox.dir)?.decision ?? 'none';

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
    'ls *.mjs && git add -A',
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

test('the hook leaves every command without git or npm, and every tool but Bash, Monitor and EnterWorktree, to the permission rules', () => {
  for (const command of ['node --test', 'ls -la', 'echo $HOME', 'node -e "1" > *.txt']) assert.equal(guard(command), 'none', command);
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
