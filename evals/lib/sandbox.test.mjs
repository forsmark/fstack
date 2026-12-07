import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { claudeArgs, cleanSession, makeSandbox, pocketSlug, removeSandbox, residue, sessionEnv, slug } from './sandbox.mjs';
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
  const sandbox = { bin: '/x/bin', gitconfig: '/x/gitconfig', ghConfig: '/x/gh-config' };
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
    GIT_TERMINAL_PROMPT: '0',
    GH_CONFIG_DIR: '/x/gh-config',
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

test('the cleanup removes the run\'s pocket and project folders after a copy, and nothing else', () => {
  const home = join(scratch, 'home');
  const repo = join(scratch, 'work', 'fstack-eval-x-abc', 'repo');
  const other = join(home, '.claude', 'pocket', '-home-user-dev-app');
  const pocket = join(home, '.claude', 'pocket', pocketSlug(repo));
  const project = join(home, '.claude', 'projects', slug(repo));
  for (const dir of [other, pocket, project]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(pocket, 'Q1.json'), '{"id":"Q1"}');
  writeFileSync(join(other, 'Q1.json'), '{"id":"Q1"}');
  const keep = join(scratch, 'keep');
  assert.deepEqual(cleanSession(home, repo, keep), [pocket, project]);
  assert.equal(readFileSync(join(keep, 'Q1.json'), 'utf8'), '{"id":"Q1"}');
  assert.ok(existsSync(join(other, 'Q1.json')));
  assert.equal(existsSync(pocket), false);
  assert.equal(existsSync(project), false);
});

test('the cleanup refuses a repo outside a sandbox', () => {
  const home = join(scratch, 'home2');
  const repo = '/home/user/dev/app';
  mkdirSync(join(home, '.claude', 'pocket', pocketSlug(repo)), { recursive: true });
  assert.deepEqual(cleanSession(home, repo, null), []);
  assert.ok(existsSync(join(home, '.claude', 'pocket', pocketSlug(repo))));
});

test('the residue lists entries named for the repo or the session, and the repo in .claude.json', () => {
  const home = join(scratch, 'home3');
  const repo = '/tmp/fstack-eval-x-abc/repo';
  const id = '22222222-2222-4222-8222-222222222222';
  mkdirSync(join(home, '.claude', 'session-env', id), { recursive: true });
  mkdirSync(join(home, '.claude', 'projects', slug(repo)), { recursive: true });
  mkdirSync(join(home, '.claude', 'projects', '-home-user-dev-app'), { recursive: true });
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [repo]: {}, '/home/user/dev/app': {} } }));
  assert.deepEqual(residue(home, repo, id), [
    `${join(home, '.claude', 'projects', slug(repo))}`,
    `${join(home, '.claude', 'session-env', id)}`,
    `${join(home, '.claude.json')}: projects["${repo}"]`,
  ].sort());
  // A session id that is no UUID matches nothing.
  assert.deepEqual(residue(home, '/nowhere', ''), []);
});

test('the preflight names each tool and agent the init event lacks', () => {
  const init = { tools: ['Bash', 'Agent'], agents: ['general-purpose'] };
  assert.equal(preflight(init, { tools: ['mcp__pocket__ask'], agents: ['fstack:verifier'] }), 'the session lacks tool mcp__pocket__ask, agent fstack:verifier');
  assert.equal(preflight({ ...init, tools: ['mcp__pocket__ask'], agents: ['fstack:verifier'] }, { tools: ['mcp__pocket__ask'], agents: ['fstack:verifier'] }), null);
  // An init event without an agents list cannot show an agent missing.
  assert.equal(preflight({ tools: [] }, { agents: ['fstack:verifier'] }), null);
});
