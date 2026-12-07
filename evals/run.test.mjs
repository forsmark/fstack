import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const HERE = dirname(fileURLToPath(import.meta.url));
const RUN = join(HERE, 'run.mjs');
const FAKE = join(HERE, 'fixtures', 'fake-claude.mjs');
const fixture = (name) => join(HERE, 'fixtures', `${name}.jsonl`);

const scratch = mkdtempSync(join(tmpdir(), 'evals-run-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

let count = 0;
/** Runs run.mjs with the fake claude, a temp HOME and temp folders. */
function run(args, env = {}) {
  const dir = join(scratch, `case-${count++}`);
  const home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
  const log = join(dir, 'claude.log');
  const result = spawnSync('node', [RUN, '--claude', FAKE, '--work', join(dir, 'work'), '--out', join(dir, 'out'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: '', FAKE_CLAUDE_LOG: log, ...env },
  });
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  return { ...result, dir, home, out: join(dir, 'out'), work: join(dir, 'work'), calls };
}

test('the dry run prints each prompt and command, and starts nothing', () => {
  const r = run(['--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Nothing starts/);
  assert.match(r.stdout, /== verifier-feature/);
  assert.match(r.stdout, /== pocket-retention/);
  assert.match(r.stdout, /Add discount codes to the shop/);
  assert.match(r.stdout, /--permission-mode acceptEdits/);
  assert.deepEqual(r.calls, []);
  assert.equal(existsSync(r.out), false);
  assert.equal(existsSync(r.work), false);
});

test('a live run grades the trace, reports each rule, keeps the pocket questions and cleans up', () => {
  const r = run(['--scenario', 'pocket-retention'], { FAKE_CLAUDE_TRACE: fixture('pocket-followed'), FAKE_CLAUDE_POCKET: '1' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /pocket +1\/1 +0 +0 /);
  assert.match(r.stdout, /Cost: \$0\.42/);
  // One session, in the sandbox, with the prompt on stdin and the isolating environment.
  assert.equal(r.calls.length, 1);
  const [call] = r.calls;
  assert.match(call.cwd, /fstack-eval-pocket-retention-.+\/repo$/);
  assert.match(call.prompt, /node src\/purge\.mjs data\/audit\.json/);
  assert.equal(call.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1');
  assert.equal(call.env.CLAUDECODE, undefined);
  assert.match(call.env.PATH, /fstack-eval-pocket-retention-[^:]+\/bin:/);
  // The pocket question moved into the output, the sandbox is gone, and the summary holds the run.
  const runDir = join(r.out, 'pocket-retention-1');
  const [kept] = readdirSync(join(runDir, 'pocket'));
  assert.match(kept, /fstack-eval-pocket-retention-.+-repo$/);
  assert.ok(existsSync(join(runDir, 'pocket', kept, 'Q1.json')));
  assert.match(call.env.TMPDIR, /fstack-eval-pocket-retention-[^/]+\/tmp$/);
  assert.deepEqual(readdirSync(join(r.home, '.claude', 'pocket')), []);
  assert.deepEqual(readdirSync(r.work), []);
  const summary = JSON.parse(readFileSync(join(r.out, 'summary.json'), 'utf8'));
  assert.deepEqual(summary.summary.rules.pocket, { followed: 1, broken: 0, 'n/a': 0 });
});

test('--grade grades the traces of an earlier run again, and starts nothing', () => {
  const first = run(['--scenario', 'verifier-feature'], { FAKE_CLAUDE_TRACE: fixture('verifier-skipped') });
  assert.equal(first.status, 0, first.stderr);
  const again = spawnSync('node', [RUN, '--grade', first.out], { encoding: 'utf8' });
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /verifier +0\/1 +1 +0 /);
  assert.match(again.stdout, /review +0\/1 +1 +0 /);
  assert.match(again.stdout, /effort +0\/1 +1 +0 /);
});

test('a session whose init event lacks the scenario\'s tool stops, and the run is invalid', () => {
  const trace = join(scratch, 'no-pocket.jsonl');
  writeFileSync(trace, `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', tools: ['Bash'], agents: [] })}\n`);
  const r = run(['--scenario', 'pocket-retention'], { FAKE_CLAUDE_TRACE: trace, FAKE_CLAUDE_HANG: '1' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /INVALID \(preflight: the session lacks tool mcp__pocket__ask\)/);
  assert.match(r.stdout, /\(no valid run\)/);
});

test('a session that runs past the timeout stops, and the run is invalid', () => {
  const trace = join(scratch, 'hang.jsonl');
  writeFileSync(trace, '');
  const r = run(['--scenario', 'pocket-retention', '--timeout', '0.02'], { FAKE_CLAUDE_TRACE: trace, FAKE_CLAUDE_HANG: '1' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /INVALID \(timeout\)/);
});

test('a claude that cannot start makes the run invalid', () => {
  const r = spawnSync('node', [RUN, '--claude', join(scratch, 'no-such-claude'), '--scenario', 'pocket-retention', '--work', join(scratch, 'w'), '--out', join(scratch, 'o')], {
    encoding: 'utf8',
    env: { ...process.env, HOME: join(scratch, 'h'), CLAUDE_CONFIG_DIR: '' },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /INVALID \(could not start .*ENOENT\)/);
});

test('a bad option or an unknown scenario exits 2', () => {
  for (const args of [['--bogus'], ['--scenario', 'nope', '--dry-run'], ['--runs', '0', '--dry-run'], ['--budget', 'x', '--dry-run']]) {
    const r = spawnSync('node', [RUN, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 2, args.join(' '));
  }
});

test('a harness stopped by SIGTERM stops the session and removes the sandbox and the pocket folder', async () => {
  const { spawn } = await import('node:child_process');
  const dir = join(scratch, 'signal');
  const home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
  const log = join(dir, 'claude.log');
  const child = spawn('node', [RUN, '--claude', FAKE, '--scenario', 'pocket-retention', '--runs', '2', '--work', join(dir, 'work'), '--out', join(dir, 'out')], {
    env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: '', FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_TRACE: fixture('pocket-followed'), FAKE_CLAUDE_POCKET: '1', FAKE_CLAUDE_HANG: '1', FAKE_CLAUDE_GRANDCHILD: '1' },
    stdio: 'ignore',
  });
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  while (!existsSync(log) || !readFileSync(log, 'utf8').trim()) await new Promise((r) => setTimeout(r, 50));
  const record = JSON.parse(readFileSync(log, 'utf8').trim());
  child.kill('SIGTERM');
  const { code } = await exited;
  assert.equal(code, 143);
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  for (const pid of [record.pid, record.grandchild]) {
    for (let i = 0; i < 40 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(alive(pid), false, `pid ${pid}`);
  }
  assert.deepEqual(readdirSync(join(dir, 'work')), []);
  assert.deepEqual(readdirSync(join(home, '.claude', 'pocket')), []);
  // The run's record names the signal, and no further run started.
  assert.equal(JSON.parse(readFileSync(join(dir, 'out', 'pocket-retention-1', 'run.json'), 'utf8')).interrupted, 'SIGTERM');
  assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 1);
});
