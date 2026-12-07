import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { lineSplitter, runSession } from './session.mjs';

const FAKE = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'fake-claude.mjs');
const scratch = mkdtempSync(join(tmpdir(), 'evals-session-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Whether a process is still there after up to 2 seconds. A killed process takes a moment to go. */
async function stillAlive(pid) {
  for (let i = 0; i < 40 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  return alive(pid);
}

test('a line split inside a UTF-8 character between two chunks arrives whole', () => {
  const lines = [];
  const push = lineSplitter((line) => lines.push(line));
  const bytes = Buffer.from(`${JSON.stringify({ type: 'system', subtype: 'init', cwd: '/tmp/Æblegrød' })}\n{"next":1}\n`);
  const cut = bytes.indexOf(Buffer.from('ø')) + 1;
  push(bytes.subarray(0, cut));
  push(bytes.subarray(cut));
  assert.equal(JSON.parse(lines[0]).cwd, '/tmp/Æblegrød');
  assert.deepEqual(JSON.parse(lines[1]), { next: 1 });
});

function session(env, timeoutMs = 60_000) {
  const trace = join(scratch, `trace-${Math.random()}.jsonl`);
  writeFileSync(trace, `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', tools: [], agents: [] })}\n`);
  const log = join(scratch, `log-${Math.random()}.jsonl`);
  const started = Date.now();
  return runSession({
    command: FAKE,
    args: [],
    env: { ...process.env, FAKE_CLAUDE_TRACE: trace, FAKE_CLAUDE_LOG: log, ...env },
    cwd: scratch,
    prompt: 'p',
    requires: {},
    timeoutMs,
    tracePath: join(scratch, `out-${Math.random()}.jsonl`),
    stderrPath: join(scratch, `err-${Math.random()}.txt`),
  }).then((result) => ({ ...result, ms: Date.now() - started, record: JSON.parse(readFileSync(log, 'utf8').trim()) }));
}

test('a session whose grandchild keeps stdout open still ends, and the grandchild is stopped', async () => {
  const r = await session({ FAKE_CLAUDE_GRANDCHILD: '1' });
  assert.equal(r.exitCode, 0);
  assert.ok(r.ms < 15_000, `took ${r.ms} ms`);
  assert.equal(await stillAlive(r.record.grandchild), false);
});

test('a session that hangs with a grandchild stops at the timeout, with its whole process group', async () => {
  const r = await session({ FAKE_CLAUDE_GRANDCHILD: '1', FAKE_CLAUDE_HANG: '1' }, 1000);
  assert.equal(r.timedOut, true);
  assert.ok(r.ms < 15_000, `took ${r.ms} ms`);
  assert.equal(await stillAlive(r.record.pid), false);
  assert.equal(await stillAlive(r.record.grandchild), false);
});
