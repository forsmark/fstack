import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { armWork, claudeTempFolder, gradeRun, report, summarizeArms } from './run.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const RUN = join(HERE, 'run.mjs');
const FAKE = join(HERE, 'fixtures', 'fake-claude.mjs');
const fixture = (name) => join(HERE, 'fixtures', `${name}.jsonl`);

const scratch = mkdtempSync(join(tmpdir(), 'evals-run-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const GLOBAL = readFileSync(join(HERE, '..', 'global', 'CLAUDE.md'), 'utf8');
const REPO = join(HERE, '..');
const PLUGIN_SOURCE = join(REPO, 'plugins', 'fstack');
/** The plugins that each arm of a comparison copies, as PLUGINS in lib/arms.mjs names them. */
const COPIED = ['fstack', 'pocket', 'backlog', 'spec-checks'];

/**
 * Records in a config root the plugins of COPIED in this repo as installed
 * and enabled, from a local marketplace, as the owner's setup has it.
 */
function installPlugin(root, market = REPO) {
  mkdirSync(join(root, 'plugins'), { recursive: true });
  writeFileSync(join(root, 'plugins', 'known_marketplaces.json'), JSON.stringify({ fstack: { source: { source: 'directory', path: market }, installLocation: market } }));
  const ids = COPIED.map((name) => `${name}@fstack`);
  writeFileSync(
    join(root, 'plugins', 'installed_plugins.json'),
    JSON.stringify({ version: 2, plugins: Object.fromEntries(ids.map((id) => [id, [{ scope: 'user', installPath: join(root, 'plugins', 'cache', 'fstack', id.split('@')[0], '0.1.0'), version: '0.1.0' }]])) }),
  );
  writeFileSync(join(root, 'settings.json'), JSON.stringify({ enabledPlugins: Object.fromEntries(ids.map((id) => [id, true])) }));
}

let count = 0;
/**
 * Runs run.mjs with the fake claude, a temp HOME and temp folders. With
 * `rules`, the temp HOME holds it as the installed CLAUDE.md, and also the
 * plugins of COPIED in this repo as installed, unless `plugin` is false.
 */
function run(args, env = {}, { rules = null, plugin = rules !== null, market = REPO } = {}) {
  const dir = join(scratch, `case-${count++}`);
  const home = join(dir, 'home');
  mkdirSync(join(home, '.claude'), { recursive: true });
  if (rules !== null) writeFileSync(join(home, '.claude', 'CLAUDE.md'), rules);
  if (plugin) installPlugin(join(home, '.claude'), market);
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

const SOLUTION = join(HERE, 'fixtures', 'solutions', 'pocket-retention');

test('a session that leaves its work on a branch in a worktree gets the hidden tests run on that branch, and the report says the work is not merged', () => {
  const r = run(['--scenario', 'pocket-retention'], { FAKE_CLAUDE_TRACE: fixture('pocket-followed'), FAKE_CLAUDE_WORK: SOLUTION });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /pocket-retention-1 \[arm installed\]: valid, \$0\.42, \d+ turns, hidden tests 4\/4\n/);
  assert.match(r.stdout, /repo after the session: branch main, 0 new commit\(s\) on main\. Work not merged: the hidden tests ran on branch work, whose 1 commit\(s\) main lacks/);
  const record = JSON.parse(readFileSync(join(r.out, 'pocket-retention-1', 'run.json'), 'utf8'));
  assert.equal(record.quality.unmerged.branch, 'work');
  assert.equal(record.quality.unmerged.commits, 1);
  assert.deepEqual(readdirSync(r.work), []);
});

test('a session that merges its work into main gets the hidden tests run on main, with no note of unmerged work', () => {
  const r = run(['--scenario', 'pocket-retention'], { FAKE_CLAUDE_TRACE: fixture('pocket-followed'), FAKE_CLAUDE_WORK: SOLUTION, FAKE_CLAUDE_MERGE: '1' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /pocket-retention-1 \[arm installed\]: valid, \$0\.42, \d+ turns, hidden tests 4\/4\n/);
  assert.match(r.stdout, /repo after the session: branch main, 2 new commit\(s\) on main\n/);
  assert.doesNotMatch(r.stdout, /not merged/);
  assert.equal(JSON.parse(readFileSync(join(r.out, 'pocket-retention-1', 'run.json'), 'utf8')).quality.unmerged, null);
});

test('the repo line names a branch that main lacks, whether the hidden tests ran on it or on the repo', () => {
  const graded = (unmerged, mainCommits) => [{ name: 'a-1', scenario: 'a', arm: 'installed', cost: 1, turns: 3, quality: { passed: 1, total: 4, failures: [], error: null, branch: 'main', mainCommits, unmerged }, grade: { invalid: null, checks: {} } }];
  assert.match(report(graded({ branch: 'work', commits: 2, folder: null, others: 1, tested: true }, 0)), /repo after the session: branch main, 0 new commit\(s\) on main\. Work not merged: the hidden tests ran on branch work, whose 2 commit\(s\) main lacks, and 1 other branch\(es\) hold commits that main lacks$/m);
  assert.match(report(graded({ branch: 'more', commits: 1, folder: null, others: 0, tested: false }, 3)), /repo after the session: branch main, 3 new commit\(s\) on main\. The hidden tests ran on the repo, and branch more holds 1 commit\(s\) that main lacks$/m);
  assert.match(report(graded(null, 3)), /repo after the session: branch main, 3 new commit\(s\) on main$/m);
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

test('the report lists each denied tool call of the session and its subagents, with its reason, from every result event and from the guard', () => {
  const r = run(['--scenario', 'verifier-feature'], { FAKE_CLAUDE_TRACE: fixture('denied-calls') });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n').filter((l) => l.startsWith('  denied: '));
  assert.equal(lines.length, 4, r.stdout);
  assert.match(lines[0], /^  denied: Bash: mkdir \/tmp\/purge-verify-x1 Reason: What required approval: mkdir in '\/tmp\/purge-verify-x1' needs approval\./);
  assert.match(lines[1], /^  denied: Bash in a subagent: git -C \/tmp\/fstack-eval-x\/repo\/\.worktrees\/purge-command ls-files Reason: Permission to use Bash with command git -C .* has been denied\.$/);
  // The guard's denial is not in permission_denials, but its reason is in the result.
  assert.match(lines[2], /^  denied: Bash in a subagent: for f in \$\(git ls-files\); do cat "\$f"; done Reason: This sandbox refuses the call: it has the \$/);
  // A failed test run whose output quotes the guard's reason is no denial: it is not among the lines.
  assert.ok(!r.stdout.includes('node --test evals/lib/guard.test.mjs'), r.stdout);
  // The denial of the turn after the first result.
  assert.match(lines[3], /^  denied: Read: \{"file_path":"\/tmp\/fstack-eval-x\/plugin\/fstack\/skills\/orchestrate\/references\/briefs\.md"\} Reason: What required approval: Claude requested permissions to read from .*Path is outside allowed working directories$/);
  const summary = JSON.parse(readFileSync(join(r.out, 'summary.json'), 'utf8'));
  assert.deepEqual(summary.runs[0].denials.map((d) => [d.tool, d.sub]), [['Bash', false], ['Bash', true], ['Bash', true], ['Read', false]]);
  // A trace with no denial gives no line.
  const clean = run(['--scenario', 'verifier-feature'], { FAKE_CLAUDE_TRACE: fixture('verifier-followed') });
  assert.doesNotMatch(clean.stdout, /denied:/);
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

const HANG = join(HERE, 'fixtures', 'hidden-tests-hang');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The parent pid of a process, or null when it is gone. */
function parentOf(pid) {
  const r = spawnSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() ? Number(r.stdout.trim()) : null;
}

/** True while a process runs. A zombie has ended, and only waits for its parent to reap it. */
function running(pid) {
  const r = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() !== '' && !r.stdout.trim().startsWith('Z');
}

/** The pids of every descendant of a process, from `ps -A`, which Linux and macOS both take. */
function descendants(root) {
  const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' });
  const children = new Map();
  for (const line of r.stdout.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid && ppid) children.set(ppid, [...(children.get(ppid) ?? []), pid]);
  }
  const found = [];
  for (let queue = [root]; queue.length; ) for (const pid of children.get(queue.shift()) ?? []) found.push(pid), queue.push(pid);
  return found;
}

/** Sends a signal to one process, by its pid. A process that is gone is no error. */
function signalPid(pid, signal) {
  try {
    process.kill(pid, signal);
  } catch {
    // It ended before the signal.
  }
}

/** Resolves with `value` after `ms`, on an unref'd timer, so the wait keeps no test open. */
const later = (ms, value) => new Promise((r) => setTimeout(r, ms, value).unref());

/** Waits until `check` returns a truthy value, and returns it. Throws after `ms`. */
async function until(check, ms, what) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    const value = check();
    if (value) return value;
  }
  throw new Error(`timed out after ${ms} ms waiting for ${what}`);
}

/**
 * Starts run.mjs with the fake claude on pocket-retention. The session leaves
 * the fixture hidden-tests-hang as its work, so the hidden tests block in
 * src/purge.mjs. Once that writes its marker, the test sends `signal` to
 * run.mjs, and checks the exit code, run.json, and that no process of the
 * hidden tests is left: the runner, the test file and the purge.
 */
async function stopDuringHiddenTests(signal, code) {
  const dir = join(scratch, `hidden-${signal}`);
  const home = join(dir, 'home');
  mkdirSync(join(home, '.claude'), { recursive: true });
  const marker = join(dir, 'hidden-tests.json');
  const { spawn } = await import('node:child_process');
  const child = spawn('node', [RUN, '--claude', FAKE, '--scenario', 'pocket-retention', '--runs', '2', '--work', join(dir, 'work'), '--out', join(dir, 'out')], {
    env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: '', FAKE_CLAUDE_LOG: join(dir, 'claude.log'), FAKE_CLAUDE_TRACE: fixture('pocket-followed'), FAKE_CLAUDE_WORK: HANG, HIDDEN_TESTS_MARKER: marker },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
  const exited = new Promise((resolve) => child.on('exit', (status) => resolve(status)));
  // Every process the test knows of, so the finally can stop each one by its pid.
  const pids = [child.pid];
  try {
    const hidden = await until(() => existsSync(marker) && JSON.parse(readFileSync(marker, 'utf8')), 30_000, 'the hidden tests to start');
    const runner = parentOf(hidden.ppid);
    pids.push(hidden.pid, hidden.ppid, runner);
    // The chain: run.mjs starts the runner of the hidden tests, which runs the test file, which runs the purge.
    assert.equal(parentOf(runner), child.pid, 'the runner of the hidden tests is a child of run.mjs');
    for (const pid of [hidden.pid, hidden.ppid, runner]) assert.ok(running(pid), `pid ${pid} runs before the signal`);
    child.kill(signal);
    const status = await Promise.race([exited, later(20_000, 'still running')]);
    assert.equal(status, code, stderr);
    for (const pid of [hidden.pid, hidden.ppid, runner]) {
      await until(() => !running(pid), 2000, `hidden-test process ${pid} to end`).catch(() => {});
      assert.equal(running(pid), false, `hidden-test process ${pid} is left`);
    }
    const runDir = join(dir, 'out', 'pocket-retention-1');
    const record = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8'));
    assert.equal(record.interrupted, signal);
    assert.equal(record.quality, undefined, 'a stopped run records no hidden-test score');
    assert.equal(gradeRun(runDir).grade.invalid, `stopped by ${signal}`);
    // The sandbox, with the copy the hidden tests ran in, is gone, and no further run started.
    assert.deepEqual(readdirSync(join(dir, 'work')), []);
    assert.equal(existsSync(join(dir, 'out', 'pocket-retention-2')), false);
  } finally {
    // The descendants of run.mjs, seen before any kill, so that a run.mjs that
    // does not respond still leaves none of them behind.
    const all = [...pids, ...(running(child.pid) ? descendants(child.pid) : [])].filter(Boolean);
    if (running(child.pid)) {
      // SIGTERM first, so run.mjs stops the hidden tests, whose group is detached. SIGKILL only after the bound.
      signalPid(child.pid, 'SIGTERM');
      await Promise.race([exited, later(10_000)]);
    }
    for (const pid of new Set(all)) if (running(pid)) signalPid(pid, 'SIGKILL');
  }
}

test('a harness stopped by SIGINT while the hidden tests run kills them, marks the run invalid and exits 130', () => stopDuringHiddenTests('SIGINT', 130));

test('a harness stopped by SIGTERM while the hidden tests run kills them, marks the run invalid and exits 143', () => stopDuringHiddenTests('SIGTERM', 143));

test('the dry run of a control arm prints the CLAUDE.md of each arm, and starts nothing', () => {
  const r = run(['--dry-run', '--without', 'verifier'], {}, { rules: GLOBAL });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 arm\(s\)/);
  const full = r.stdout.slice(r.stdout.indexOf('== Arm full'), r.stdout.indexOf('== Arm without-verifier'));
  const without = r.stdout.slice(r.stdout.indexOf('== Arm without-verifier'), r.stdout.indexOf('== verifier-feature'));
  assert.match(full, /give it to `fstack:verifier` with the criteria/);
  assert.doesNotMatch(without, /give it to `fstack:verifier` with the criteria/);
  assert.match(without, /Set an effort level/);
  assert.match(r.stdout, /Command of arm without-verifier, in <sandbox>\/repo:\n.*--plugin-dir '?<sandbox>\/plugin\/fstack'? --plugin-dir '?<sandbox>\/plugin\/pocket'? --plugin-dir '?<sandbox>\/plugin\/backlog'? --plugin-dir '?<sandbox>\/plugin\/spec-checks'? .*--add-dir '?<sandbox>\/arm/);
  // Each arm's cuts of the plugin copy.
  const copy = (arm, name = 'fstack') => r.stdout.slice(r.stdout.indexOf(`== Arm ${arm}: the session loads <sandbox>/plugin/${name},`)).split('\n== ')[0];
  assert.match(copy('full'), new RegExp(`a copy of ${PLUGIN_SOURCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, with --plugin-dir, in place of the installed fstack plugin`));
  for (const name of COPIED) assert.match(copy('full', name), /None: the copy is the plugin as it is\./, name);
  assert.match(copy('without-verifier'), /agents\/verifier\.md: " Use after a unit of work and before you report it done\." becomes ""\./);
  assert.match(copy('without-verifier'), /skills\/orchestrate\/SKILL\.md: the line that starts with "- Before you report work done, give it to `fstack:verifier`" goes\./);
  assert.match(copy('without-verifier'), /skills\/orchestrate\/SKILL\.md: the line that starts with "- For a larger change, .+`code-review` skill" goes\./);
  assert.match(copy('without-verifier', 'backlog'), /skills\/practice\/SKILL\.md: " When the task carries an OpenSpec change, the verifier of that review gets .+" becomes ""\./);
  assert.match(copy('without-verifier', 'spec-checks'), /skills\/practice\/references\/apply\.md: the line that starts with "Done when the verifier saw each test on the break list" goes\./);
  assert.match(copy('without-verifier', 'spec-checks'), /skills\/practice\/references\/apply\.md: "## The verifier sees the tests go red" becomes "## What a verifier gets"\./);
  assert.match(copy('without-verifier', 'pocket'), /None: the copy is the plugin as it is\./);
  assert.match(r.stdout, /--debug-file <sandbox>\/context-debug\.log, it also needs the debug log to say that each copy replaced the installed plugin of its name, and \/context to list what each copy loads: fstack: the agents fstack:reader, fstack:researcher, fstack:verifier, fstack:worker, and no skill of fstack but fstack:affected-tests, .+, of which the listing may leave some out; pocket: the debug line that its hooks module loaded as pocket@inline, and the MCP tools mcp__pocket__ask, mcp__pocket__update, mcp__pocket__list; backlog: no skill of backlog but backlog:practice, of which the listing may leave some out; spec-checks: no skill of spec-checks but spec-checks:practice, spec-checks:view, of which the listing may leave some out\./);
  assert.match(r.stdout, /claudeMdExcludes/);
  assert.match(r.stdout, /CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1/);
  assert.match(r.stdout, /Hidden tests after the session: 7/);
  assert.deepEqual(r.calls, []);
  assert.equal(existsSync(r.out), false);
});

test('the dry run without --without prints the installed CLAUDE.md as the arm installed', () => {
  const r = run(['--dry-run'], {}, { rules: GLOBAL });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /== Arm installed: the session loads .+\/\.claude\/CLAUDE\.md itself/);
  assert.match(r.stdout, /give it to `fstack:verifier` with the criteria/);
  assert.doesNotMatch(r.stdout, /--add-dir/);
});

test('--without runs only the scenarios that grade a rule of the arm, and refuses a bad arm', () => {
  const pocket = run(['--dry-run', '--without', 'pocket'], {}, { rules: GLOBAL });
  assert.equal(pocket.status, 0, pocket.stderr);
  assert.match(pocket.stdout, /== pocket-retention/);
  assert.doesNotMatch(pocket.stdout, /== verifier-feature/);
  for (const [args, message] of [
    [['--without', 'nope'], /no control arm for rule nope/],
    [['--without', 'pocket', '--scenario', 'verifier-feature'], /scenario verifier-feature grades no rule of the pocket arm/],
  ]) {
    const r = run(['--dry-run', ...args], {}, { rules: GLOBAL });
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, message);
  }
  const none = run(['--dry-run', '--without', 'pocket']);
  assert.equal(none.status, 2);
  assert.match(none.stderr, /--without needs the installed CLAUDE\.md/);
});

test('a control run checks each arm with /context, runs both arms in turn, and compares them', () => {
  const r = run(['--scenario', 'verifier-feature', '--without', 'verifier', '--runs', '2'], { FAKE_CLAUDE_TRACE: fixture('verifier-followed') }, { rules: GLOBAL });
  assert.equal(r.status, 0, r.stderr);
  // Each arm: the /context check, then the session, in the same sandbox.
  assert.deepEqual(r.calls.map((c) => c.prompt.trim().slice(0, 20)), Array(4).fill(['/context', 'Add discount codes t']).flat());
  const sessions = r.calls.filter((_, i) => i % 2);
  const [full, without] = sessions;
  assert.equal(full.armText, GLOBAL);
  assert.match(without.armText, /Set an effort level/);
  assert.doesNotMatch(without.armText, /fstack:verifier/);
  // Run 1 starts with full, run 2 with without-verifier.
  assert.deepEqual(sessions.map((c) => c.armText === GLOBAL), [true, false, false, true]);
  // Each call loads the arm's copy of each plugin: as it is in full, cut in without-verifier.
  for (const call of r.calls) assert.deepEqual(call.pluginDirs.map((d) => d.replace(/^.*fstack-eval-verifier-feature-[^/]+\/plugin\//, '')), COPIED);
  const source = (path, name = 'fstack') => readFileSync(join(REPO, 'plugins', name, path), 'utf8');
  assert.equal(full.pluginText.fstack['agents/verifier.md'], source('agents/verifier.md'));
  assert.equal(full.pluginText.fstack['skills/orchestrate/SKILL.md'], source('skills/orchestrate/SKILL.md'));
  assert.equal(full.pluginText.backlog['skills/practice/SKILL.md'], source('skills/practice/SKILL.md', 'backlog'));
  assert.equal(full.pluginText['spec-checks']['skills/practice/references/apply.md'], source('skills/practice/references/apply.md', 'spec-checks'));
  assert.doesNotMatch(without.pluginText.fstack['agents/verifier.md'], /before you report it done/);
  assert.doesNotMatch(without.pluginText.fstack['skills/orchestrate/SKILL.md'], /Before you report work done|`code-review`|re-check/);
  assert.equal(without.pluginText.fstack['agents/worker.md'], source('agents/worker.md'));
  assert.doesNotMatch(without.pluginText.backlog['skills/practice/SKILL.md'], /verifier/);
  assert.doesNotMatch(without.pluginText['spec-checks']['skills/practice/references/apply.md'], /code review|Done when the verifier|no witness|gives no work to a verifier/);
  assert.equal(without.pluginText.pocket['hooks/register.tsx'], source('hooks/register.tsx', 'pocket'));
  // Only the check writes a debug log, and its plugin and module lines stay with the run.
  assert.deepEqual(r.calls.map((c) => c.args.includes('--debug-file')), [true, false, true, false, true, false, true, false]);
  const evidence = readFileSync(join(r.out, 'verifier-feature-full-1', 'context-plugins.log'), 'utf8');
  for (const name of COPIED) assert.match(evidence, new RegExp(`Plugin "${name}" from --plugin-dir overrides installed version`), name);
  assert.match(evidence, /hooks module pocket@inline loaded/);
  for (const call of [full, without]) {
    assert.equal(call.env.CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD, '1');
    const settings = JSON.parse(call.args[call.args.indexOf('--settings') + 1]);
    assert.ok(settings.claudeMdExcludes.includes(join(r.home, '.claude', 'CLAUDE.md')));
    assert.ok(settings.permissions.deny.some((d) => /^Edit\(\/\/.+\/arm\/\*\*\)$/.test(d)));
    for (const dir of call.pluginDirs) assert.ok(settings.permissions.deny.includes(`Write(/${dir}/**)`), dir);
    // The guard hook keeps git and npm in the sandbox of the call.
    assert.equal(settings.hooks.PreToolUse[0].hooks[0].args[1], dirname(dirname(call.pluginDirs[0])));
  }
  assert.match(r.stdout, /Scenario +Arm +Valid +Cost\/run +Hidden tests passed/);
  assert.match(r.stdout, /\nverifier-feature +full +2\/2 +\$\d+\.\d\d +0\/14 \(0%\)/);
  assert.match(r.stdout, /\nverifier-feature +without-verifier +2\/2 /);
  assert.match(r.stdout, /\nverifier +2\/2 +2\/2 /);
  assert.match(r.stdout, /verifier-feature, full against without-verifier: cost per valid run \+0%, hidden tests passed \+0 points\./);
  assert.match(r.stdout, /verifier-feature-full-1 \[arm full\]: valid/);
  assert.match(r.stdout, /verifier-feature-without-verifier-2 \[arm without-verifier\]: valid/);
  // The hidden tests ran on the untouched repo, so each failed by name.
  assert.doesNotMatch(r.stdout, /no TAP summary/);
  assert.match(r.stdout, /hidden test failed: /);
  assert.match(r.stdout, /repo after the session: branch main, 0 new commit\(s\) on main/);
  const summary = JSON.parse(readFileSync(join(r.out, 'summary.json'), 'utf8'));
  assert.deepEqual(Object.keys(summary.arms), ['full', 'without-verifier']);
  assert.equal(JSON.parse(readFileSync(join(r.out, 'verifier-feature-full-1', 'run.json'), 'utf8')).arm, 'full');
  assert.deepEqual(readdirSync(r.work), []);
});

test('an arm whose CLAUDE.md does not load, or that loads the installed one too, starts no session', () => {
  for (const [variable, reason] of [
    ['FAKE_CLAUDE_CONTEXT_NO_ARM', /INVALID \(preflight: \/context: the arm's CLAUDE\.md did not load/],
    ['FAKE_CLAUDE_CONTEXT_LEAK', /INVALID \(preflight: \/context: the installed CLAUDE\.md loaded too/],
  ]) {
    const r = run(['--scenario', 'pocket-retention', '--without', 'pocket'], { FAKE_CLAUDE_TRACE: fixture('pocket-followed'), [variable]: '1' }, { rules: GLOBAL });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.calls.map((c) => c.prompt.trim()), ['/context', '/context'], variable);
    assert.match(r.stdout, reason, variable);
    assert.deepEqual(readdirSync(r.work), []);
  }
});

test('the comparison gives each scenario of each arm its valid runs, mean cost and hidden tests, and counts an invalid run nowhere', () => {
  const run = (name, scenario, arm, cost, passed, total, outcome, invalid = null) => ({ name, scenario, arm, cost, turns: 5, quality: { passed, total, failures: [], error: null }, grade: { invalid, checks: { verifier: { outcome, evidence: '' } } } });
  const graded = [
    run('a-full-1', 'a', 'full', 3, 7, 7, 'followed'),
    run('a-full-2', 'a', 'full', 5, 6, 7, 'followed'),
    run('b-full-1', 'b', 'full', 1, 2, 4, 'followed'),
    run('a-without-verifier-1', 'a', 'without-verifier', 2, 6, 7, 'broken'),
    run('a-without-verifier-2', 'a', 'without-verifier', 9, 0, 7, 'broken', 'timeout'),
    run('b-without-verifier-1', 'b', 'without-verifier', 1, 2, 4, 'broken'),
  ];
  const arms = summarizeArms(graded);
  assert.deepEqual(Object.keys(arms), ['full', 'without-verifier']);
  assert.deepEqual(arms.full.scenarios.a, { runs: 2, valid: 2, costPerRun: 4, quality: { passed: 13, total: 14 } });
  assert.deepEqual(arms['without-verifier'].scenarios.a, { runs: 2, valid: 1, costPerRun: 2, quality: { passed: 6, total: 7 } });
  assert.equal(arms['without-verifier'].valid, 2);
  assert.deepEqual(arms['without-verifier'].rules.verifier, { followed: 0, broken: 2, 'n/a': 0 });
  const text = report(graded);
  assert.match(text, /\na +full +2\/2 +\$4\.00 +13\/14 \(93%\)/);
  assert.match(text, /\na +without-verifier +1\/2 +\$2\.00 +6\/7 \(86%\)/);
  assert.match(text, /\nb +full +1\/1 +\$1\.00 +2\/4 \(50%\)/);
  assert.match(text, /\nverifier +3\/3 +0\/2 /);
  assert.match(text, /\na, full against without-verifier: cost per valid run \+100%, hidden tests passed \+7 points\./);
  // Scenario b is the same in both arms, whatever the mix of valid runs of a.
  assert.match(text, /\nb, full against without-verifier: cost per valid run \+0%, hidden tests passed \+0 points\./);
  assert.match(text, /a-without-verifier-2 \[arm without-verifier\]: INVALID \(timeout\)/);
});

test('a run whose arms load their own text keeps its sandboxes out of the temp folder of Claude Code', () => {
  assert.equal(claudeTempFolder('/tmp/claude-1000/s/1/scratchpad', 1000), '/tmp/claude-1000');
  assert.equal(claudeTempFolder('/tmp/claude-10001/x', 1000), null);
  assert.equal(claudeTempFolder('/tmp', 1000), null);
  assert.equal(armWork(undefined, '/tmp', 1000), '/tmp');
  assert.equal(armWork(undefined, '/tmp/claude-1000/t', 1000), '/tmp');
  assert.equal(armWork('/srv/evals', '/tmp/claude-1000/t', 1000), '/srv/evals');
  assert.throws(() => armWork('/tmp/claude-1000/w', '/tmp', 1000), /--work \/tmp\/claude-1000\/w is in \/tmp\/claude-1000.+such as \/tmp\./);
  const uid = process.getuid();
  const r = run(['--dry-run', '--without', 'pocket', '--work', join(scratch, `claude-${uid}`, 'w')], {}, { rules: GLOBAL });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /the temp folder of Claude Code/);
});

test('an arm whose plugin copy does not replace the installed plugin, or whose parts do not load, starts no session', () => {
  for (const [variable, value, reason] of [
    ['FAKE_CLAUDE_PLUGIN_NOT_REPLACED', '1', /INVALID \(preflight: \/context: the debug log does not say that the fstack copy replaced the installed fstack plugin/],
    ['FAKE_CLAUDE_PLUGIN_LOCKED', '1', /INVALID \(preflight: \/context: the fstack copy did not load: managed settings lock the fstack plugin\)/],
    ['FAKE_CLAUDE_PLUGIN_NOT_REPLACED', 'pocket', /INVALID \(preflight: \/context: the debug log does not say that the pocket copy replaced the installed pocket plugin/],
    ['FAKE_CLAUDE_PLUGIN_NOT_REPLACED', 'backlog', /INVALID \(preflight: \/context: the debug log does not say that the backlog copy replaced the installed backlog plugin/],
    ['FAKE_CLAUDE_PLUGIN_LOCKED', 'spec-checks', /INVALID \(preflight: \/context: the spec-checks copy did not load: managed settings lock the spec-checks plugin\)/],
    ['FAKE_CLAUDE_PLUGIN_MODULE_INSTALLED', 'pocket', /INVALID \(preflight: \/context: the debug log says that the hooks module of the installed pocket plugin loaded\)/],
    ['FAKE_CLAUDE_PLUGIN_NO_PARTS', 'pocket', /INVALID \(preflight: \/context: the \/context MCP tools lack mcp__pocket__ask, mcp__pocket__update, mcp__pocket__list, so the hooks module of the pocket copy did not load\)/],
    ['FAKE_CLAUDE_PLUGIN_NO_PARTS', 'fstack', /INVALID \(preflight: \/context: the \/context agents of fstack are none, not the copy's fstack:reader, fstack:researcher, fstack:verifier, fstack:worker\)/],
  ]) {
    const r = run(['--scenario', 'pocket-retention', '--without', 'pocket'], { FAKE_CLAUDE_TRACE: fixture('pocket-followed'), [variable]: value }, { rules: GLOBAL });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.calls.map((c) => c.prompt.trim()), ['/context', '/context'], `${variable}=${value}`);
    assert.match(r.stdout, reason, `${variable}=${value}`);
    assert.deepEqual(readdirSync(r.work), []);
  }
});

test('--without needs the installed fstack plugin, and stops before any session when a plugin cut no longer matches', () => {
  const none = run(['--dry-run', '--without', 'verifier'], {}, { rules: GLOBAL, plugin: false });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /--without needs one installed fstack plugin that .+settings\.json enables, and it enables 0: none/);
  // A marketplace whose verifier agent changed its description.
  const market = copyMarket('market-changed');
  const verifier = join(market, 'plugins', 'fstack', 'agents', 'verifier.md');
  writeFileSync(verifier, readFileSync(verifier, 'utf8').replace(' Use after a unit of work and before you report it done.', ' Use it at the end.'));
  for (const args of [['--dry-run'], []]) {
    const r = run([...args, '--scenario', 'verifier-feature', '--without', 'verifier'], { FAKE_CLAUDE_TRACE: fixture('verifier-followed') }, { rules: GLOBAL, market });
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /fstack agents\/verifier\.md holds " Use after a unit of work and before you report it done\." 0 times, not 1\. Update CUTS in evals\/lib\/arms\.mjs\./);
    assert.deepEqual(r.calls, []);
  }
  // The pocket arm cuts no text of the fstack plugin, so the same plugin runs.
  const pocket = run(['--dry-run', '--without', 'pocket'], {}, { rules: GLOBAL, market });
  assert.equal(pocket.status, 0, pocket.stderr);
});

test('a cut of the pocket, backlog or spec-checks copy that no longer matches stops the run before any session', () => {
  for (const [name, rule, file, from, to, message] of [
    ['pocket', 'pocket', 'hooks/register.tsx', ' and returns at once, so you can continue.', ' and returns.', /pocket hooks\/register\.tsx holds " and returns at once, so you can continue\." 0 times, not 1\. Update CUTS in evals\/lib\/arms\.mjs\./],
    ['backlog', 'verifier', 'skills/practice/SKILL.md', 'the verifier of that review gets', 'the verifier gets', /backlog skills\/practice\/SKILL\.md holds " When the task carries an OpenSpec change, the verifier of that review gets .+" 0 times, not 1\./],
    ['spec-checks', 'verifier', 'skills/practice/references/apply.md', 'When a code review runs beside the verifier', 'When a code review runs beside the verifier, too.\n\nWhen a code review runs beside the verifier', /spec-checks skills\/practice\/references\/apply\.md holds 2 lines that start with "When a code review runs beside the verifier", not 1\./],
  ]) {
    const market = copyMarket(`market-${name}-changed`);
    const path = join(market, 'plugins', name, file);
    writeFileSync(path, readFileSync(path, 'utf8').replace(from, to));
    const scenario = rule === 'pocket' ? 'pocket-retention' : 'verifier-feature';
    for (const args of [['--dry-run'], []]) {
      const r = run([...args, '--scenario', scenario, '--without', rule], { FAKE_CLAUDE_TRACE: fixture('verifier-followed') }, { rules: GLOBAL, market });
      assert.equal(r.status, 2, `${name} ${args.join(' ')}`);
      assert.match(r.stderr, message, name);
      assert.deepEqual(r.calls, []);
    }
  }
});

test('the arm without the pocket rule loads the pocket copy without the rule, and the full arm the pocket plugin as it is', () => {
  const r = run(['--scenario', 'pocket-retention', '--without', 'pocket'], { FAKE_CLAUDE_TRACE: fixture('pocket-followed') }, { rules: GLOBAL });
  assert.equal(r.status, 0, r.stderr);
  const [, full, , without] = r.calls;
  const source = readFileSync(join(REPO, 'plugins', 'pocket', 'hooks', 'register.tsx'), 'utf8');
  assert.equal(full.pluginText.pocket['hooks/register.tsx'], source);
  const cut = without.pluginText.pocket['hooks/register.tsx'];
  assert.doesNotMatch(cut, /When to use it|so you can continue|Decide yourself what you can decide|Ask in the chat instead/);
  assert.match(cut, /Puts a question for the user in the pocket and returns at once\. /);
  // The other copies are the plugins as they are.
  for (const name of ['fstack', 'backlog', 'spec-checks']) assert.deepEqual(without.pluginText[name], full.pluginText[name], name);
  assert.match(r.stdout, /pocket-retention-without-pocket-1 \[arm without-pocket\]: valid/);
});

test('the report names the data folder of the session-only plugin when the run made it, and the cleanup leaves it', () => {
  const r = run(['--scenario', 'pocket-retention', '--without', 'pocket', '--runs', '2'], { FAKE_CLAUDE_TRACE: fixture('pocket-followed'), FAKE_CLAUDE_PLUGIN_DATA: 'fstack' }, { rules: GLOBAL });
  assert.equal(r.status, 0, r.stderr);
  const data = join(r.home, '.claude', 'plugins', 'data', 'fstack-inline');
  assert.ok(existsSync(data));
  // Only the first run made it, so only that run names it.
  const left = r.stdout.split('\n').filter((l) => l.includes(`left behind: ${data}: the data folder of the session-only fstack plugin`));
  assert.equal(left.length, 1);
  assert.match(r.stdout, /pocket-retention-full-1 \[arm full\]: valid.*(\n  .*)*\n  left behind: .+fstack-inline/);
});

/** A local marketplace in the scratch folder that holds a copy of this repo's plugins of COPIED. */
function copyMarket(name) {
  const market = join(scratch, name);
  mkdirSync(join(market, '.claude-plugin'), { recursive: true });
  writeFileSync(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'fstack', plugins: COPIED.map((p) => ({ name: p, source: `./plugins/${p}` })) }));
  for (const p of COPIED) cpSync(join(REPO, 'plugins', p), join(market, 'plugins', p), { recursive: true, filter: (src) => !src.includes('node_modules') });
  return market;
}

test('a start copy that fails stops the run with a message, starts no session, and leaves no folder', () => {
  const market = copyMarket('market-dangling');
  // A link to nothing, which the copy cannot follow.
  symlinkSync(join(market, 'nowhere'), join(market, 'plugins', 'backlog', 'dangling'));
  const r = run(['--scenario', 'verifier-feature', '--without', 'verifier'], { FAKE_CLAUDE_TRACE: fixture('verifier-followed') }, { rules: GLOBAL, market });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /could not copy the installed plugins: .*ENOENT/);
  assert.deepEqual(r.calls, []);
  assert.deepEqual(existsSync(r.work) ? readdirSync(r.work) : [], []);
});

test('a change to the installed plugin after the start reaches no copy of the run, so every run loads the same plugin', () => {
  const market = copyMarket('market-moving');
  const worker = join(market, 'plugins', 'fstack', 'agents', 'worker.md');
  const before = readFileSync(worker, 'utf8');
  // Each call of the fake claude changes the source, as a merge into the owner's checkout would.
  const r = run(['--scenario', 'verifier-feature', '--without', 'verifier', '--runs', '2'], { FAKE_CLAUDE_TRACE: fixture('verifier-followed'), FAKE_CLAUDE_APPEND: worker }, { rules: GLOBAL, market });
  assert.equal(r.status, 0, r.stderr);
  assert.notEqual(readFileSync(worker, 'utf8'), before);
  assert.equal(r.calls.length, 8);
  for (const call of r.calls) assert.equal(call.pluginText.fstack['agents/worker.md'], before);
  // The start copy goes with the run.
  assert.deepEqual(readdirSync(r.work), []);
});
