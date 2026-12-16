import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { askDir, askTokens, ceilingTokens, contextUsage, contextWindow, parseTokens, readRecord } from '../hooks/handoff-ask.mjs';

const HOOK = fileURLToPath(new URL('../hooks/handoff-ask.mjs', import.meta.url));
const HANDOFF = fileURLToPath(new URL('../hooks/handoff.mjs', import.meta.url));

const scratch = mkdtempSync(join(tmpdir(), 'handoff-ask-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** The environment of the test run without the variables that change the hooks. */
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^FSTACK_HANDOFF_|^CLAUDE_CODE_(DISABLE_1M_CONTEXT|MAX_CONTEXT_TOKENS)$/.test(name)));

let count = 0;
/** A fresh handoff folder, project folder and session for one test. */
function setup(extra = {}) {
  const n = count++;
  const dir = join(scratch, `handoffs-${n}`);
  const project = join(scratch, `project ${n}`);
  mkdirSync(project);
  return { dir, project, session: `session-${n}`, env: { ...baseEnv, FSTACK_HANDOFF_DIR: dir, CLAUDE_PROJECT_DIR: project, ...extra } };
}

/**
 * A fake transcript: a user line, an assistant line whose usage sums to
 * tokens with its output, and a line after it that is no assistant message.
 */
function transcript(s, tokens, { model = 'claude-opus-5-5', name = 'transcript.jsonl' } = {}) {
  const path = join(s.project, name);
  const lines = [
    { type: 'user', message: { role: 'user', content: 'hello' } },
    { type: 'assistant', isSidechain: false, message: { model, usage: { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: tokens - 1052, output_tokens: 50 } } },
    { type: 'system', subtype: 'turn_duration' },
  ];
  writeFileSync(path, lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  return path;
}

/** Runs the hook as Claude Code does, and returns its parsed output or null. */
function hook(s, payload) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: s.session, cwd: s.project, ...payload }), encoding: 'utf8', env: s.env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

const stop = (s, path, extra = {}) => hook(s, { hook_event_name: 'Stop', transcript_path: path, stop_hook_active: false, ...extra });
const compact = (s, path, trigger = 'auto', extra = {}) => hook(s, { hook_event_name: 'PreCompact', transcript_path: path, trigger, custom_instructions: null, ...extra });
const recordPath = (s) => join(askDir(s.env), `${s.session}.json`);

/** Saves a handoff as the fstack:handoff skill does, at the path that handoff.mjs prints. */
function saveHandoff(s) {
  const r = spawnSync(process.execPath, [HANDOFF, 'path', s.project], { encoding: 'utf8', env: s.env });
  assert.equal(r.status, 0, r.stderr);
  const path = r.stdout.trim();
  writeFileSync(path, '# Handoff\n');
  return path;
}

test('past the threshold, Stop blocks once with a reason that names the skill and /clear', () => {
  const s = setup();
  const path = transcript(s, 320_000);
  const first = stop(s, path);
  assert.equal(first.decision, 'block');
  assert.match(first.reason, /fstack:handoff/);
  assert.match(first.reason, /\/clear/);
  assert.match(first.reason, /about 320K tokens, past the handoff threshold of 300K/);
  assert.match(first.reason, /up to 500K tokens/);
  assert.ok(existsSync(recordPath(s)));
  assert.equal(stop(s, path), null, 'a second Stop in the session gets no block');
});

test('Stop with stop_hook_active gets no block and records no ask', () => {
  const s = setup();
  assert.equal(stop(s, transcript(s, 320_000), { stop_hook_active: true }), null);
  assert.equal(existsSync(recordPath(s)), false);
});

test('each session is asked once on its own', () => {
  const s = setup();
  const path = transcript(s, 320_000);
  assert.equal(stop(s, path).decision, 'block');
  assert.equal(stop({ ...s, session: `${s.session}-b` }, path).decision, 'block');
});

test('under the threshold neither hook blocks, and nothing is recorded', () => {
  const s = setup();
  const path = transcript(s, 299_999);
  assert.equal(stop(s, path), null);
  assert.equal(compact(s, path), null);
  assert.equal(existsSync(recordPath(s)), false);
});

test('a subagent or teammate is never asked and its compaction never waits', () => {
  const s = setup();
  const path = transcript(s, 320_000);
  assert.equal(stop(s, path, { agent_id: 'agent-1' }), null);
  assert.equal(stop(s, path).decision, 'block');
  assert.equal(compact(s, path, 'auto', { agent_id: 'agent-1' }), null);
});

test('while the handoff is due and the context is under the ceiling, automatic compaction is blocked, each time', () => {
  const s = setup();
  stop(s, transcript(s, 320_000));
  const first = compact(s, transcript(s, 400_000));
  assert.equal(first.decision, 'block');
  assert.match(first.reason, /fstack:handoff/);
  assert.equal(compact(s, transcript(s, 410_000)).decision, 'block', 'PreCompact runs again before the next request, and blocks again');
});

test('when no answer came since the last block, that one compaction runs, and the hold goes on at a new size', () => {
  const s = setup();
  stop(s, transcript(s, 320_000));
  const path = transcript(s, 400_000);
  assert.equal(compact(s, path).decision, 'block');
  assert.equal(compact(s, path), null, 'the request after the block failed, such as an interrupt or the context limit');
  assert.equal(JSON.parse(readFileSync(recordPath(s), 'utf8')).fallbackAt, undefined);
  assert.equal(compact(s, transcript(s, 420_000)).decision, 'block', 'a later PreCompact at a new size blocks again');
});

test('a session that passes the threshold within one turn is held first and asked at the next Stop, once', () => {
  const s = setup();
  const held = compact(s, transcript(s, 350_000));
  assert.equal(held?.decision, 'block', 'PreCompact holds compaction before any Stop');
  const asked = stop(s, transcript(s, 360_000));
  assert.equal(asked?.decision, 'block', 'the next Stop asks');
  assert.match(asked.reason, /fstack:handoff/);
  assert.equal(stop(s, transcript(s, 370_000)), null, 'it asks once');
  assert.equal(compact(s, transcript(s, 380_000)).decision, 'block', 'the hold goes on');
});

test('a session asked first is not asked again after PreCompact holds it', () => {
  const s = setup();
  assert.equal(stop(s, transcript(s, 320_000)).decision, 'block');
  assert.equal(compact(s, transcript(s, 350_000)).decision, 'block');
  assert.equal(stop(s, transcript(s, 360_000)), null);
});

test('past the ceiling compaction runs as the fallback, and later compactions of the session run too', () => {
  const s = setup();
  stop(s, transcript(s, 320_000));
  assert.equal(compact(s, transcript(s, 500_000)), null);
  assert.ok(JSON.parse(readFileSync(recordPath(s), 'utf8')).fallbackAt);
  assert.equal(compact(s, transcript(s, 400_000)), null);
});

test('once a new handoff exists, compaction is not blocked', () => {
  const s = setup();
  stop(s, transcript(s, 320_000));
  assert.equal(compact(s, transcript(s, 400_000)).decision, 'block');
  saveHandoff(s);
  assert.equal(compact(s, transcript(s, 410_000)), null);
  assert.equal(JSON.parse(readFileSync(recordPath(s), 'utf8')).fallbackAt, undefined);
});

test('a handoff written before the ask does not count', () => {
  const s = setup();
  const old = saveHandoff(s);
  const past = new Date(Date.now() - 3_600_000);
  utimesSync(old, past, past);
  stop(s, transcript(s, 320_000));
  assert.equal(compact(s, transcript(s, 400_000)).decision, 'block');
});

test('a manual /compact is never blocked', () => {
  const s = setup();
  stop(s, transcript(s, 320_000));
  assert.equal(compact(s, transcript(s, 400_000), 'manual'), null);
  assert.equal(compact(s, transcript(s, 400_000)).decision, 'block', 'the handoff is still due after the manual /compact');
});

test('compaction is not blocked in a session under the threshold, while another session is held', () => {
  const s = setup();
  stop(s, transcript(s, 320_000));
  assert.equal(compact({ ...s, session: 'other-session' }, transcript(s, 250_000)), null);
  assert.equal(compact(s, transcript(s, 400_000)).decision, 'block');
});

test('on a 200K window the ask comes at 120K, and nothing is held, since the ceiling is under the threshold', () => {
  const s = setup();
  assert.equal(stop(s, transcript(s, 110_000, { model: 'claude-opus-4-6' })), null);
  const asked = stop(s, transcript(s, 130_000, { model: 'claude-opus-4-6' }));
  assert.equal(asked.decision, 'block');
  assert.match(asked.reason, /threshold of 120K/);
  assert.doesNotMatch(asked.reason, /holds back automatic compaction/);
  assert.equal(compact(s, transcript(s, 150_000, { model: 'claude-opus-4-6' })), null);
  assert.equal(compact({ ...s, session: 'other' }, transcript(s, 130_000, { model: 'claude-opus-4-6' })), null);
});

test('no record is read from a handoff folder that another user can write', { skip: process.getuid?.() === undefined }, () => {
  const s = setup();
  stop(s, transcript(s, 320_000));
  assert.ok(readRecord(s.session, s.env));
  chmodSync(s.dir, 0o777);
  assert.equal(readRecord(s.session, s.env), null);
  chmodSync(s.dir, 0o700);
  assert.ok(readRecord(s.session, s.env));
});

const POSIX = { skip: process.getuid?.() === undefined };

/** Runs both hooks past the threshold and under the ceiling, and returns their outputs. */
function bothHooks(s) {
  return [stop(s, transcript(s, 320_000)), compact({ ...s, session: `${s.session}-held` }, transcript(s, 350_000))];
}

test('in a handoff folder that another user can write, both hooks block nothing, write no record and leave the mode', POSIX, () => {
  const s = setup();
  mkdirSync(s.dir, { mode: 0o700 });
  chmodSync(s.dir, 0o777);
  assert.deepEqual(bothHooks(s), [null, null]);
  assert.equal(existsSync(askDir(s.env)), false);
  assert.equal(statSync(s.dir).mode & 0o777, 0o777);
});

test('in a record folder that another user can write, both hooks block nothing, write no record and leave the mode', POSIX, () => {
  const s = setup();
  mkdirSync(askDir(s.env), { recursive: true, mode: 0o700 });
  chmodSync(s.dir, 0o700);
  chmodSync(askDir(s.env), 0o777);
  assert.deepEqual(bothHooks(s), [null, null]);
  assert.deepEqual(readdirSync(askDir(s.env)), []);
  assert.equal(statSync(askDir(s.env)).mode & 0o777, 0o777);
  assert.equal(statSync(s.dir).mode & 0o777, 0o700);
});

test('a link at the record path stays a link, and its target keeps its content', POSIX, () => {
  const s = setup();
  mkdirSync(askDir(s.env), { recursive: true, mode: 0o700 });
  chmodSync(s.dir, 0o700);
  chmodSync(askDir(s.env), 0o700);
  const victim = join(s.project, 'victim.txt');
  writeFileSync(victim, 'keep me\n');
  for (const session of [s.session, `${s.session}-held`]) symlinkSync(victim, join(askDir(s.env), `${session}.json`));
  const outputs = bothHooks(s);
  assert.equal(readFileSync(victim, 'utf8'), 'keep me\n');
  assert.deepEqual(outputs, [null, null]);
  for (const session of [s.session, `${s.session}-held`]) assert.ok(lstatSync(join(askDir(s.env), `${session}.json`)).isSymbolicLink());
});

test('a record is a regular file with mode 600, and no temporary file stays', () => {
  const s = setup();
  stop(s, transcript(s, 320_000));
  assert.deepEqual(readdirSync(askDir(s.env)), [`${s.session}.json`]);
  const stat = lstatSync(recordPath(s));
  assert.ok(stat.isFile());
  assert.equal(stat.mode & 0o777, 0o600);
});

test('a transcript that cannot be read gets no block from either hook', () => {
  const s = setup();
  const garbage = join(s.project, 'garbage.jsonl');
  writeFileSync(garbage, 'not json\n{"type":"assistant"}\n');
  const noUsage = join(s.project, 'no-usage.jsonl');
  writeFileSync(noUsage, `${JSON.stringify({ type: 'user', message: { content: 'hi' } })}\n`);
  for (const path of [join(s.project, 'missing.jsonl'), garbage, noUsage, s.project, undefined]) {
    assert.equal(stop(s, path), null, String(path));
  }
  assert.equal(existsSync(recordPath(s)), false);
  stop(s, transcript(s, 320_000));
  for (const path of [join(s.project, 'missing.jsonl'), garbage, noUsage]) {
    assert.equal(compact(s, path), null, path);
  }
});

test('bad input never blocks', () => {
  const s = setup();
  for (const input of ['', 'not json', 'null', '{}', JSON.stringify({ hook_event_name: 'Stop', session_id: '../escape', transcript_path: transcript(s, 320_000) })]) {
    const r = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', env: s.env });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '', input);
  }
});

test('an error of the hook itself, such as a record folder it cannot make, blocks nothing', { skip: !process.getuid || process.getuid() === 0 }, () => {
  const s = setup();
  mkdirSync(s.dir, { mode: 0o700 });
  chmodSync(s.dir, 0o500);
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hook_event_name: 'Stop', session_id: s.session, cwd: s.project, transcript_path: transcript(s, 320_000) }),
    encoding: 'utf8',
    env: s.env,
  });
  chmodSync(s.dir, 0o700);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /fstack handoff-ask:/);
});

test('a handoff folder path that is a file blocks nothing', () => {
  const s = setup();
  writeFileSync(s.dir, 'not a folder');
  assert.deepEqual(bothHooks(s), [null, null]);
});

test('when the model is unknown, the ceiling is the threshold, so compaction is never blocked', () => {
  const s = setup();
  const path = transcript(s, 320_000, { model: 'my-gateway-model' });
  const asked = stop(s, path);
  assert.equal(asked.decision, 'block');
  assert.doesNotMatch(asked.reason, /holds back automatic compaction/);
  assert.equal(compact(s, path), null);
});

test('the environment changes the threshold and the ceiling', () => {
  const low = setup({ FSTACK_HANDOFF_ASK_TOKENS: '100k' });
  assert.equal(stop(low, transcript(low, 150_000)).decision, 'block');

  const off = setup({ FSTACK_HANDOFF_ASK_TOKENS: '0' });
  assert.equal(stop(off, transcript(off, 400_000)), null);
  assert.equal(compact(off, transcript(off, 400_000)), null);

  const share = setup({ FSTACK_HANDOFF_CEILING_PERCENT: '40' });
  stop(share, transcript(share, 320_000));
  assert.equal(compact(share, transcript(share, 350_000)).decision, 'block');
  assert.equal(compact(share, transcript(share, 400_000)), null);

  const none = setup({ FSTACK_HANDOFF_CEILING_PERCENT: '0' });
  const asked = stop(none, transcript(none, 320_000));
  assert.doesNotMatch(asked.reason, /holds back automatic compaction/);
  assert.equal(compact(none, transcript(none, 330_000)), null, '0 holds nothing');

  const bad = setup({ FSTACK_HANDOFF_CEILING_PERCENT: 'lots' });
  stop(bad, transcript(bad, 320_000));
  assert.equal(compact(bad, transcript(bad, 450_000)).decision, 'block', 'a bad value counts as the default of 50');
  assert.equal(compact(bad, transcript(bad, 500_000)), null);

  const fixed = setup({ FSTACK_HANDOFF_CEILING_TOKENS: '350k' });
  stop(fixed, transcript(fixed, 320_000));
  assert.equal(compact(fixed, transcript(fixed, 360_000)), null);
});

test('the context window follows the model table of the docs', () => {
  const env = {};
  assert.equal(contextWindow('claude-opus-5-5', env), 1_000_000);
  assert.equal(contextWindow('claude-opus-4-7', env), 1_000_000);
  assert.equal(contextWindow('claude-opus-4-6', env), 200_000);
  assert.equal(contextWindow('claude-opus-4-6[1m]', env), 1_000_000);
  assert.equal(contextWindow('claude-opus-4-20250514', env), 200_000);
  assert.equal(contextWindow('claude-sonnet-4-6', env), 200_000);
  assert.equal(contextWindow('claude-sonnet-5', env), 1_000_000);
  assert.equal(contextWindow('claude-haiku-5-5', env), 1_000_000);
  assert.equal(contextWindow('claude-haiku-4-5-20251001', env), 200_000);
  assert.equal(contextWindow('us.anthropic.claude-sonnet-5-v1:0', env), 1_000_000);
  assert.equal(contextWindow('claude-fable-1', env), 1_000_000);
  assert.equal(contextWindow('my-gateway-model', env), null);
  assert.equal(contextWindow(undefined, env), null);
  assert.equal(contextWindow('claude-opus-5-5', { CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' }), 200_000);
  assert.equal(contextWindow('my-gateway-model', { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '400000' }), 400_000);
  assert.equal(askTokens('claude-opus-5-5', env), 300_000);
  assert.equal(askTokens('claude-opus-4-6', env), 120_000);
  assert.equal(askTokens('my-gateway-model', env), 300_000);
  assert.equal(askTokens('claude-opus-4-6', { FSTACK_HANDOFF_ASK_TOKENS: '150k' }), 150_000, 'the variable wins');
  assert.equal(ceilingTokens('claude-opus-5-5', env), 500_000);
  assert.equal(ceilingTokens('claude-opus-4-6', env), 100_000);
  assert.equal(ceilingTokens('my-gateway-model', env), 300_000);
  assert.equal(ceilingTokens('claude-opus-5-5', { FSTACK_HANDOFF_CEILING_PERCENT: '500' }), 500_000, 'a percentage past 100 counts as the default');
  assert.equal(ceilingTokens('claude-opus-5-5', { FSTACK_HANDOFF_CEILING_PERCENT: '0' }), 0);
});

test('token counts take a k or M suffix, and anything else is no count', () => {
  assert.equal(parseTokens('300000'), 300_000);
  assert.equal(parseTokens('300k'), 300_000);
  assert.equal(parseTokens('1M'), 1_000_000);
  assert.equal(parseTokens('1.5m'), 1_500_000);
  assert.equal(parseTokens(''), null);
  assert.equal(parseTokens(undefined), null);
  assert.equal(parseTokens('lots'), null);
});

test('the context size is the last assistant message of the main session with its output, far back in a long transcript too', () => {
  const s = setup();
  const path = join(s.project, 'long.jsonl');
  const assistant = (tokens, extra = {}) => JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-5', usage: { input_tokens: tokens - 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1000 } }, ...extra });
  const filler = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(10_000) } });
  const lines = [
    assistant(111_000),
    assistant(222_000),
    ...Array(200).fill(filler),
    assistant(5, { isSidechain: true }),
    JSON.stringify({ type: 'assistant', message: { model: '<synthetic>', usage: { input_tokens: 0 } } }),
    filler,
  ];
  writeFileSync(path, lines.join('\n'));
  assert.deepEqual(contextUsage(path), { tokens: 222_000, model: 'claude-opus-5-5' });
});

test('a [1m] model in requestedModel sets the window', () => {
  const s = setup();
  const path = join(s.project, 'one-m.jsonl');
  writeFileSync(path, `${JSON.stringify({ type: 'assistant', requestedModel: 'claude-opus-4-6[1m]', message: { model: 'claude-opus-4-6', usage: { input_tokens: 10 } } })}\n`);
  assert.deepEqual(contextUsage(path), { tokens: 10, model: 'claude-opus-4-6[1m]' });
});
