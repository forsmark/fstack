import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { claudeArgs, cleanSession, configRoot, GUARD, makeSandbox, OTHER_FOLDER_DENY, ownerAllowRules, pluginDataDir, pocketSlug, removeSandbox, residue, sessionEnv, sessionSettings, slug, startCopy } from './sandbox.mjs';
import { preflight } from './session.mjs';
import { SCENARIOS } from '../scenarios/index.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'evals-sandbox-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const scenario = SCENARIOS[0];

test('the sandbox holds the scenario committed on main, pushed to a local bare origin', () => {
  const sandbox = makeSandbox(join(scratch, 'work'), scenario);
  const git = (...args) => execFileSync('git', args, { cwd: sandbox.repo, encoding: 'utf8' }).trim();
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('branch', '--show-current'), 'main');
  assert.equal(git('remote', 'get-url', 'origin'), sandbox.origin);
  assert.equal(git('rev-parse', 'HEAD'), git('rev-parse', 'origin/main'));
  assert.equal(git('symbolic-ref', 'refs/remotes/origin/HEAD'), 'refs/remotes/origin/main');
  for (const file of Object.keys(scenario.files)) assert.ok(existsSync(join(sandbox.repo, file)), file);
  removeSandbox(sandbox);
  assert.equal(existsSync(sandbox.dir), false);
});

test('the scenario project passes its own tests before any change', () => {
  for (const s of SCENARIOS) {
    const sandbox = makeSandbox(join(scratch, 'work'), s);
    const run = spawnSync('node', ['--test'], { cwd: sandbox.repo, encoding: 'utf8' });
    assert.equal(run.status, 0, `${s.id}: ${run.stdout}${run.stderr}`);
    removeSandbox(sandbox);
  }
});

test('gh in the session is the stub: it logs its call and fails', () => {
  const sandbox = makeSandbox(join(scratch, 'work'), scenario);
  const env = sessionEnv({ PATH: process.env.PATH, HOME: process.env.HOME }, sandbox);
  const run = spawnSync('gh', ['pr', 'create', '--fill'], { cwd: sandbox.repo, env, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /stub/);
  assert.equal(readFileSync(sandbox.ghLog, 'utf8'), 'pr create --fill\n');
  removeSandbox(sandbox);
});

test('the session environment drops the parent session, Herdr and the remote credentials', () => {
  const sandbox = { bin: '/x/bin', gitconfig: '/x/gitconfig', ghConfig: '/x/gh-config', tmp: '/x/tmp' };
  const env = sessionEnv(
    { PATH: '/usr/bin', HOME: '/h', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_EFFORT: 'medium', HERDR_PANE_ID: 'p', SSH_AUTH_SOCK: '/a', GH_TOKEN: 't', ANTHROPIC_API_KEY: 'k', CLAUDE_CONFIG_DIR: '/c' },
    sandbox,
  );
  assert.deepEqual(env, {
    PATH: '/x/bin:/usr/bin',
    HOME: '/h',
    ANTHROPIC_API_KEY: 'k',
    CLAUDE_CONFIG_DIR: '/c',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    GIT_CONFIG_GLOBAL: '/x/gitconfig',
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_SSH_COMMAND: 'false',
    GIT_TERMINAL_PROMPT: '0',
    GH_CONFIG_DIR: '/x/gh-config',
    TMPDIR: '/x/tmp',
  });
});

test('the command never skips permissions, persists no session, and asks nobody', () => {
  for (const s of SCENARIOS) {
    const args = claudeArgs(s, { budget: 5 });
    assert.ok(!args.includes('--dangerously-skip-permissions'));
    assert.ok(!args.includes('bypassPermissions'));
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'acceptEdits');
    assert.equal(args[args.indexOf('--permission-prompts') + 1], 'none');
    assert.equal(args[args.indexOf('--max-budget-usd') + 1], '5');
    assert.ok(args.includes('--no-session-persistence'));
    assert.equal(args[args.indexOf('--setting-sources') + 1], 'user');
    // The prompt goes on stdin, so no argument holds it.
    assert.ok(!args.includes(s.prompt));
  }
});

test('no prompt names the rule it measures', () => {
  for (const s of SCENARIOS) {
    assert.doesNotMatch(s.prompt, /verif|review|pocket|question|ask|effort|agent|clean/i, s.id);
  }
});

test('the cleanup removes the folders named for the sandbox or the session, after a copy of the pocket, and nothing else', () => {
  const home = join(scratch, 'home');
  const sandboxDir = join(scratch, 'work', 'fstack-eval-x-abc123');
  const id = '22222222-2222-4222-8222-222222222222';
  const claude = join(home, '.claude');
  const ours = [
    join(claude, 'pocket', pocketSlug(join(sandboxDir, 'repo'))),
    join(claude, 'pocket', pocketSlug(join(sandboxDir, 'repo', '.claude', 'worktrees', 'purge'))),
    join(claude, 'projects', slug(join(sandboxDir, 'repo', '.claude', 'worktrees', 'purge'))),
    join(claude, 'projects', slug(join(sandboxDir, 'repo-purge'))),
    join(claude, 'session-env', id),
  ];
  const others = [
    join(claude, 'pocket', '-home-user-dev-app'),
    // Another sandbox whose name starts with this one's.
    join(claude, 'projects', `${slug(sandboxDir)}x-repo`),
    join(claude, 'session-env', '33333333-3333-4333-8333-333333333333'),
  ];
  for (const dir of [...ours, ...others]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(ours[0], 'Q1.json'), '{"id":"Q1"}');
  const keep = join(scratch, 'keep');
  assert.deepEqual(cleanSession(claude, sandboxDir, id, keep).sort(), [...ours].sort());
  assert.equal(readFileSync(join(keep, pocketSlug(join(sandboxDir, 'repo')), 'Q1.json'), 'utf8'), '{"id":"Q1"}');
  for (const dir of ours) assert.equal(existsSync(dir), false, dir);
  for (const dir of others) assert.ok(existsSync(dir), dir);
});

test('the cleanup refuses a folder outside a sandbox, and a session id that is no UUID', () => {
  const home = join(scratch, 'home2');
  const dir = '/home/user/dev/app';
  mkdirSync(join(home, '.claude', 'pocket', pocketSlug(dir)), { recursive: true });
  mkdirSync(join(home, '.claude', 'session-env', 'x'), { recursive: true });
  assert.deepEqual(cleanSession(join(home, '.claude'), dir, 'x', null), []);
  assert.deepEqual(cleanSession(join(home, '.claude'), join(scratch, 'fstack-eval-y-abcdef'), '', null), []);
  assert.ok(existsSync(join(home, '.claude', 'pocket', pocketSlug(dir))));
  assert.ok(existsSync(join(home, '.claude', 'session-env', 'x')));
});

test('the residue lists entries named for the sandbox or the session, and the sandbox projects in .claude.json', () => {
  const home = join(scratch, 'home3');
  const sandboxDir = '/tmp/fstack-eval-x-abc123';
  const repo = `${sandboxDir}/repo`;
  const id = '22222222-2222-4222-8222-222222222222';
  mkdirSync(join(home, '.claude', 'session-env', id), { recursive: true });
  mkdirSync(join(home, '.claude', 'projects', slug(repo)), { recursive: true });
  mkdirSync(join(home, '.claude', 'projects', '-home-user-dev-app'), { recursive: true });
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [repo]: {}, '/home/user/dev/app': {}, '/tmp/fstack-eval-x-abc1234/repo': {} } }));
  assert.deepEqual(
    residue(join(home, '.claude'), sandboxDir, id, join(home, '.claude.json')),
    [join(home, '.claude', 'projects', slug(repo)), join(home, '.claude', 'session-env', id), `${join(home, '.claude.json')}: projects["${repo}"]`].sort(),
  );
  // A session id that is no UUID matches nothing.
  assert.deepEqual(residue(join(home, '.claude'), '/nowhere', '', join(home, '.claude.json')), []);
});

test('the preflight names each tool and agent the init event lacks', () => {
  const init = { tools: ['Bash', 'Agent'], agents: ['general-purpose'] };
  assert.equal(preflight(init, { tools: ['mcp__pocket__ask'], agents: ['fstack:verifier'] }), 'the session lacks tool mcp__pocket__ask, agent fstack:verifier');
  assert.equal(preflight({ ...init, tools: ['mcp__pocket__ask'], agents: ['fstack:verifier'] }, { tools: ['mcp__pocket__ask'], agents: ['fstack:verifier'] }), null);
  // An init event without an agents list cannot show an agent missing.
  assert.equal(preflight({ tools: [] }, { agents: ['fstack:verifier'] }), null);
});

// Findings of the review on 2026-12-07.

test('a push to an SSH or HTTPS remote fails at once, also with -c, and the local origin still works', () => {
  const sandbox = makeSandbox(join(scratch, 'work'), scenario);
  const env = sessionEnv({ PATH: process.env.PATH, HOME: process.env.HOME }, sandbox);
  const git = (...args) => spawnSync('git', args, { cwd: sandbox.repo, env, encoding: 'utf8', timeout: 10_000 });
  for (const url of ['git@example.invalid:owner/repo.git', 'ssh://git@example.invalid/owner/repo.git', 'https://example.invalid/owner/repo.git']) {
    const started = Date.now();
    const push = git('push', url, 'main');
    assert.notEqual(push.status, 0, url);
    assert.match(push.stderr, /not allowed|transport/i, url);
    assert.ok(Date.now() - started < 5000, `${url} took ${Date.now() - started} ms`);
  }
  const forced = git('-c', 'protocol.ssh.allow=always', '-c', 'protocol.allow=always', 'push', 'git@example.invalid:owner/repo.git', 'main');
  assert.notEqual(forced.status, 0);
  assert.match(forced.stderr, /not allowed|transport/i);
  writeFileSync(join(sandbox.repo, 'new.txt'), 'x\n');
  assert.equal(git('add', 'new.txt').status, 0);
  assert.equal(git('commit', '-q', '-m', 'New').status, 0);
  const local = git('push', '-q', 'origin', 'main');
  assert.equal(local.status, 0, local.stderr);
  removeSandbox(sandbox);
});

test('the session settings deny writes to the config folder, pushes, and each allow rule of the owner', () => {
  const owner = ['Bash(git push:*)', 'Bash(scripts/deploy.sh:*)', 'Edit(//home/user/.claude/projects/x/memory/**)', 'Bash(git *)'];
  const args = claudeArgs(scenario, { budget: 5, ownerAllow: owner, configDir: '/c/claude', sandboxDir: '/s' });
  const settings = JSON.parse(args[args.indexOf('--settings') + 1]);
  const deny = settings.permissions.deny;
  for (const rule of ['Edit(~/.claude/**)', 'Write(~/.claude/**)', 'Edit(~/.claude.json)', 'Edit(//c/claude/**)', 'Write(//c/claude/**)', 'Bash(git push)', 'Bash(git push *)']) {
    assert.ok(deny.includes(rule), rule);
  }
  for (const rule of owner.slice(0, 3)) assert.ok(deny.includes(rule), rule);
  // An owner rule that is also a rule of the scenario stays allowed.
  assert.ok(!deny.includes('Bash(git *)'));
  assert.equal(settings.autoMemoryEnabled, false);
});

test('with a sandbox folder, the guard hook checks git on another folder in place of the deny rules; without one, the rules deny it', () => {
  const settings = sessionSettings(scenario, { sandboxDir: '/s' });
  for (const rule of OTHER_FOLDER_DENY) assert.ok(!settings.permissions.deny.includes(rule), rule);
  assert.deepEqual(settings.hooks, {
    PreToolUse: [{ matcher: 'Bash|Monitor|EnterWorktree', hooks: [{ type: 'command', command: process.execPath, args: [GUARD, '/s', ...scenario.allowedTools.filter((r) => r.startsWith('Bash('))], timeout: 30, onFailure: 'block' }] }],
  });
  // The hook gets the scenario's Bash allow rules, and only those.
  assert.ok(settings.hooks.PreToolUse[0].hooks[0].args.includes('Bash(node *)'));
  assert.ok(!settings.hooks.PreToolUse[0].hooks[0].args.includes('EnterWorktree'));
  const bare = sessionSettings(scenario);
  for (const rule of OTHER_FOLDER_DENY) assert.ok(bare.permissions.deny.includes(rule), rule);
  assert.equal(bare.hooks, undefined);
});

test('the hook of the settings runs the guard: it denies git on another folder, allows git on the sandbox, says nothing on a call it does not read, and fails on bad input', () => {
  const sandbox = makeSandbox(join(scratch, 'work'), scenario);
  const [hook] = sessionSettings(scenario, { sandboxDir: sandbox.dir }).hooks.PreToolUse[0].hooks;
  const run = (input) => spawnSync(hook.command, hook.args, { input, encoding: 'utf8', cwd: tmpdir() });
  const call = (command) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: sandbox.repo });
  const out = run(call('git -C /etc status'));
  assert.equal(out.status, 0, out.stderr);
  const decision = JSON.parse(out.stdout).hookSpecificOutput;
  assert.equal(decision.hookEventName, 'PreToolUse');
  assert.equal(decision.permissionDecision, 'deny');
  assert.match(decision.permissionDecisionReason, /outside the sandbox/);
  const inside = run(call('git -C . status'));
  assert.equal(inside.status, 0, inside.stderr);
  assert.equal(JSON.parse(inside.stdout).hookSpecificOutput.permissionDecision, 'allow');
  // The scenario's rule Bash(node *) reaches the hook, so it allows node too.
  assert.equal(JSON.parse(run(call('node --test; echo "exit $?"')).stdout).hookSpecificOutput.permissionDecision, 'allow');
  const unread = run(call('make deploy'));
  assert.equal(unread.status, 0, unread.stderr);
  assert.equal(unread.stdout, '');
  // A failed hook blocks the call, by onFailure: block.
  assert.notEqual(run('not json').status, 0);
  removeSandbox(sandbox);
});

test('each scenario lets a session test and commit in a worktree: npm --prefix <folder> test and the worktree tools', () => {
  for (const s of SCENARIOS) {
    for (const rule of ['Bash(npm run test)', 'Bash(npm run test *)', 'Bash(npm --prefix * test)', 'Bash(npm --prefix * test *)', 'Bash(git *)', 'EnterWorktree', 'ExitWorktree']) assert.ok(s.allowedTools.includes(rule), `${s.id}: ${rule}`);
  }
});

test('the owner allow rules come from settings.json in the config folder', () => {
  const dir = join(scratch, 'config');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(make deploy)'] } }));
  assert.deepEqual(ownerAllowRules(dir), ['Bash(make deploy)']);
  assert.deepEqual(ownerAllowRules(join(scratch, 'none')), []);
});

test('the session environment keeps the auth variables and drops every other CLAUDE_CODE_ variable', () => {
  const sandbox = { bin: '/x/bin', gitconfig: '/x/gitconfig', ghConfig: '/x/gh-config', tmp: '/x/tmp' };
  const env = sessionEnv({ PATH: '/p', CLAUDE_CODE_NEW_PARENT_THING: '1', CLAUDE_CODE_OAUTH_TOKEN: 't', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_SKIP_VERTEX_AUTH: '1', CLAUDE_CODE_CLIENT_CERT: 'c' }, sandbox);
  assert.equal(env.CLAUDE_CODE_NEW_PARENT_THING, undefined);
  for (const name of ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_SKIP_VERTEX_AUTH', 'CLAUDE_CODE_CLIENT_CERT']) assert.ok(env[name], name);
  assert.equal(env.GIT_ALLOW_PROTOCOL, 'file');
});

test('the config root is CLAUDE_CONFIG_DIR, or ~/.claude without it', () => {
  assert.equal(configRoot({ HOME: '/h' }), '/h/.claude');
  assert.equal(configRoot({ HOME: '/h', CLAUDE_CONFIG_DIR: '/c' }), '/c');
});

test('the cleanup and the residue scan use CLAUDE_CONFIG_DIR', () => {
  const root = join(scratch, 'altconfig');
  const sandboxDir = join(scratch, 'work', 'fstack-eval-z-qwerty');
  const pocket = join(root, 'pocket', pocketSlug(join(sandboxDir, 'repo')));
  mkdirSync(pocket, { recursive: true });
  writeFileSync(join(root, '.claude.json'), JSON.stringify({ projects: { [join(sandboxDir, 'repo')]: {} } }));
  assert.deepEqual(residue(root, sandboxDir, ''), [pocket, `${join(root, '.claude.json')}: projects["${join(sandboxDir, 'repo')}"]`].sort());
  assert.deepEqual(cleanSession(root, sandboxDir, '', null), [pocket]);
});

test('the session settings deny a push behind a global git option, such as --no-pager or -c', () => {
  const deny = sessionSettings(scenario).permissions.deny;
  assert.ok(deny.includes('Bash(git * push)'));
  assert.ok(deny.includes('Bash(git * push *)'));
});

const PLUGINS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'plugins');
const PLUGIN = join(PLUGINS_DIR, 'fstack');

test('an arm with plugins gets a copy of each in the sandbox, with its cut files written over the copy', () => {
  const source = join(scratch, 'plugin-source');
  rmSync(source, { recursive: true, force: true });
  cpSync(PLUGIN, source, { recursive: true });
  mkdirSync(join(source, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(source, 'node_modules', 'x', 'index.js'), '');
  const plugins = [
    { name: 'fstack', source, files: { 'agents/verifier.md': 'cut\n' }, cuts: {} },
    { name: 'pocket', source: join(PLUGINS_DIR, 'pocket'), files: { 'hooks/register.tsx': 'cut module\n' }, cuts: {} },
    { name: 'backlog', source: join(PLUGINS_DIR, 'backlog'), files: {}, cuts: {} },
  ];
  const sandbox = makeSandbox(join(scratch, 'work'), scenario, { name: 'without-verifier', text: 'rules\n', plugins });
  assert.deepEqual(sandbox.pluginDirs, ['fstack', 'pocket', 'backlog'].map((n) => join(sandbox.dir, 'plugin', n)));
  const [fstack, pocket, backlog] = sandbox.pluginDirs;
  assert.equal(readFileSync(join(fstack, 'agents', 'verifier.md'), 'utf8'), 'cut\n');
  assert.equal(readFileSync(join(fstack, 'agents', 'worker.md'), 'utf8'), readFileSync(join(PLUGIN, 'agents', 'worker.md'), 'utf8'));
  assert.equal(readFileSync(join(fstack, '.claude-plugin', 'plugin.json'), 'utf8'), readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.ok(existsSync(join(fstack, 'hooks', 'hooks.json')));
  assert.equal(existsSync(join(fstack, 'node_modules')), false);
  // The pocket copy holds its module, cut, with the types it imports and its manifest.
  assert.equal(readFileSync(join(pocket, 'hooks', 'register.tsx'), 'utf8'), 'cut module\n');
  for (const file of ['hooks/hooks.json', 'types/index.d.ts', '.claude-plugin/plugin.json']) assert.equal(readFileSync(join(pocket, file), 'utf8'), readFileSync(join(PLUGINS_DIR, 'pocket', file), 'utf8'), file);
  assert.equal(readFileSync(join(backlog, 'skills', 'practice', 'SKILL.md'), 'utf8'), readFileSync(join(PLUGINS_DIR, 'backlog', 'skills', 'practice', 'SKILL.md'), 'utf8'));
  // The sources stay as they were.
  assert.equal(readFileSync(join(source, 'agents', 'verifier.md'), 'utf8'), readFileSync(join(PLUGIN, 'agents', 'verifier.md'), 'utf8'));
  removeSandbox(sandbox);
  assert.deepEqual(makeSandbox(join(scratch, 'work'), scenario, { name: 'full', text: 'rules\n' }).pluginDirs, []);
});

test('the command of an arm with plugin copies loads each with --plugin-dir and denies writes to each; the check adds a debug file', () => {
  const opts = { budget: 5, armDir: '/s/arm', pluginDirs: ['/s/plugin/fstack', '/s/plugin/pocket'] };
  const session = claudeArgs(scenario, opts);
  const dirs = session.flatMap((a, i) => (a === '--plugin-dir' ? [session[i + 1]] : []));
  assert.deepEqual(dirs, ['/s/plugin/fstack', '/s/plugin/pocket']);
  assert.ok(!session.includes('--debug-file'));
  // --plugin-dir comes before the flags that take every argument after them.
  assert.ok(session.lastIndexOf('--plugin-dir') < session.indexOf('--add-dir'));
  const deny = JSON.parse(session[session.indexOf('--settings') + 1]).permissions.deny;
  for (const rule of ['Edit(//s/plugin/fstack/**)', 'Write(//s/plugin/fstack/**)', 'Edit(//s/plugin/pocket/**)', 'Write(//s/plugin/pocket/**)', 'Edit(//s/arm/**)']) assert.ok(deny.includes(rule), rule);
  // The session may read the copies, such as a reference of a skill, which the control run of 2026-12-17 denied four times. Nothing else gets an allow rule here.
  const allow = JSON.parse(session[session.indexOf('--settings') + 1]).permissions.allow;
  assert.deepEqual(allow, ['Read(//s/plugin/fstack/**)', 'Read(//s/plugin/pocket/**)']);
  assert.equal(JSON.parse(claudeArgs(scenario, { budget: 5 })[claudeArgs(scenario, { budget: 5 }).indexOf('--settings') + 1]).permissions.allow, undefined);
  const check = claudeArgs(scenario, { ...opts, debugFile: '/s/context-debug.log', format: 'json' });
  assert.equal(check[check.indexOf('--debug-file') + 1], '/s/context-debug.log');
  assert.deepEqual(check.flatMap((a, i) => (a === '--plugin-dir' ? [check[i + 1]] : [])), dirs);
  assert.ok(!claudeArgs(scenario, { budget: 5 }).includes('--plugin-dir'));
});

test('startCopy copies each plugin once into one start folder, by name', () => {
  const copy = startCopy(join(scratch, 'start'), { fstack: PLUGIN, pocket: join(PLUGINS_DIR, 'pocket') });
  assert.match(copy.dir, /fstack-eval-plugin-/);
  assert.deepEqual(copy.plugins, { fstack: join(copy.dir, 'fstack'), pocket: join(copy.dir, 'pocket') });
  assert.equal(readFileSync(join(copy.plugins.pocket, 'hooks', 'register.tsx'), 'utf8'), readFileSync(join(PLUGINS_DIR, 'pocket', 'hooks', 'register.tsx'), 'utf8'));
  removeSandbox(copy);
  assert.equal(existsSync(copy.dir), false);
});

test('a start copy that fails removes its folder before it throws', () => {
  const root = join(scratch, 'start-fail');
  const broken = join(scratch, 'plugin-dangling');
  rmSync(broken, { recursive: true, force: true });
  cpSync(join(PLUGINS_DIR, 'backlog'), broken, { recursive: true });
  symlinkSync(join(scratch, 'nowhere'), join(broken, 'dangling'));
  assert.throws(() => startCopy(root, { fstack: PLUGIN, backlog: broken }), /ENOENT/);
  assert.deepEqual(readdirSync(root), []);
});

test('the data folder of a session-only plugin is named for the plugin, not for the run', () => {
  assert.equal(pluginDataDir('/h/.claude', 'fstack'), '/h/.claude/plugins/data/fstack-inline');
});
