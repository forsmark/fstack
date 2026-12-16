import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CONTEXT_LIMIT, handoffDir, oldPath, projectHandoffs, readPath, sessionStart, slug } from '../hooks/handoff.mjs';

const HOOK = fileURLToPath(new URL('../hooks/handoff.mjs', import.meta.url));

const scratch = mkdtempSync(join(tmpdir(), 'handoff-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

let count = 0;
/** A fresh handoff folder and project folder for one test. */
function setup() {
  const dir = join(scratch, `handoffs-${count}`);
  const project = join(scratch, `project ${count++}`);
  mkdirSync(project);
  return { dir, project, env: { ...process.env, FSTACK_HANDOFF_DIR: dir, CLAUDE_PROJECT_DIR: project } };
}

/** Runs the script as Claude Code or the skill does. */
const run = (args, { env, input = '' }) => spawnSync(process.execPath, [HOOK, ...args], { input, encoding: 'utf8', env });

/**
 * Saves a handoff as the skill does: at the path that `path` prints. The
 * mode is 664, as the Write tool leaves a file under a umask of 002.
 */
function save({ env, project }, text) {
  const r = run(['path', project], { env });
  assert.equal(r.status, 0, r.stderr);
  const path = r.stdout.trim();
  writeFileSync(path, text);
  chmodSync(path, 0o664);
  return path;
}

const payload = (source, cwd) => JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'new', source, cwd });
const clear = (s) => run([], { env: s.env, input: payload('clear', s.project) });

test('path prints a new path in the folder of the project folder, and makes folders that only this user can open', () => {
  const s = setup();
  const first = run(['path', s.project], { env: s.env });
  assert.equal(first.status, 0, first.stderr);
  const path = first.stdout.trim();
  assert.equal(dirname(path), join(s.dir, slug(s.project)));
  assert.match(path, /-project-\d+\/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-\d+\.md$/);
  const second = run(['path', `${s.project}/`], { env: s.env }).stdout.trim();
  assert.equal(dirname(second), dirname(path));
  assert.notEqual(second, path);
  assert.equal(statSync(s.dir).mode & 0o777, 0o700);
  assert.equal(statSync(dirname(path)).mode & 0o777, 0o700);
});

test('path without a project folder exits 2', () => {
  const s = setup();
  const r = run(['path'], { env: s.env });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage/);
});

test('path refuses a folder that is no folder', () => {
  const s = setup();
  writeFileSync(s.dir, 'not a folder');
  const r = run(['path', s.project], { env: s.env });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /fstack handoff:/);
});

test('without FSTACK_HANDOFF_DIR the folder is under /tmp, whatever TMPDIR says', () => {
  assert.equal(handoffDir({ TMPDIR: '/elsewhere' }, 'linux'), `/tmp/fstack-handoff-${process.getuid()}`);
  assert.equal(handoffDir({ TMPDIR: '/elsewhere' }, 'darwin'), `/tmp/fstack-handoff-${process.getuid()}`);
});

test('after /clear the hook adds the handoff to the context once, and moves it to .read.md', () => {
  const s = setup();
  const path = save(s, '# Handoff\n\n## Next step\n\nRun the tests.\n');
  const r = run([], { env: s.env, input: payload('clear', '/somewhere/else') });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  const context = out.hookSpecificOutput.additionalContext;
  assert.match(context, /## Next step\n\nRun the tests\./);
  assert.ok(context.includes(readPath(path)));
  assert.match(context, /as if the user had asked you to read the handoff/);
  assert.match(out.systemMessage, /is in this session's context/);
  assert.ok(out.systemMessage.includes(readPath(path)));
  assert.equal(existsSync(path), false);
  assert.equal(readFileSync(readPath(path), 'utf8'), '# Handoff\n\n## Next step\n\nRun the tests.\n');
  // A second /clear finds no handoff.
  const again = clear(s);
  assert.equal(again.status, 0);
  assert.equal(again.stdout, '');
});

test('the hook names the age of the handoff', () => {
  const s = setup();
  const path = save(s, 'old work\n');
  const written = Date.now() - 3 * 24 * 3_600_000;
  utimesSync(path, written / 1000, written / 1000);
  const out = sessionStart(JSON.parse(payload('clear', s.project)), { env: s.env });
  assert.match(out.hookSpecificOutput.additionalContext, /, 3 days ago, at \d{4}-\d\d-\d\dT/);
});

test('the newest handoff wins, and each older unread one moves to .old.md and is named', async () => {
  const s = setup();
  const first = save(s, 'first\n');
  await new Promise((r) => setTimeout(r, 5));
  const second = save(s, 'second\n');
  const out = JSON.parse(clear(s).stdout);
  const context = out.hookSpecificOutput.additionalContext;
  assert.match(context, /second/);
  assert.doesNotMatch(context, /\n\nfirst/);
  assert.ok(context.includes(oldPath(first)));
  assert.ok(existsSync(readPath(second)));
  assert.ok(existsSync(oldPath(first)));
  assert.equal(clear(s).stdout, '');
});

test('a session that starts any other way leaves the handoff where it is', () => {
  const s = setup();
  const path = save(s, 'work\n');
  for (const source of ['startup', 'resume', 'compact', 'fork']) {
    const r = run([], { env: s.env, input: payload(source, s.project) });
    assert.equal(r.status, 0, source);
    assert.equal(r.stdout, '', source);
  }
  assert.ok(existsSync(path));
});

test('the hook reads only the handoff of its own project folder', () => {
  const s = setup();
  const path = save(s, 'work\n');
  const other = join(scratch, 'other project');
  const r = run([], { env: { ...s.env, CLAUDE_PROJECT_DIR: other }, input: payload('clear', other) });
  assert.equal(r.stdout, '');
  assert.ok(existsSync(path));
});

test('without CLAUDE_PROJECT_DIR the hook takes the cwd of the payload', () => {
  const s = setup();
  save(s, 'work\n');
  const out = sessionStart(JSON.parse(payload('clear', s.project)), { env: { FSTACK_HANDOFF_DIR: s.dir } });
  assert.match(out.hookSpecificOutput.additionalContext, /work/);
});

test('a handoff that passes the limit with its header gets a note that names the file, and still moves', () => {
  const s = setup();
  const path = save(s, `${'x'.repeat(CONTEXT_LIMIT - 200)}\n`);
  const out = JSON.parse(clear(s).stdout);
  const context = out.hookSpecificOutput.additionalContext;
  assert.ok(context.length <= CONTEXT_LIMIT);
  assert.match(context, /too long for this note\. Read .+\.read\.md before you answer/);
  assert.match(out.systemMessage, /too long for the context, so Claude reads it from .+\.read\.md/);
  assert.ok(existsSync(readPath(path)));
});

test('the hook reads no handoff from a folder that another user can write', () => {
  const s = setup();
  const path = save(s, 'work\n');
  for (const folder of [s.dir, dirname(path)]) {
    chmodSync(folder, 0o777);
    assert.equal(clear(s).stdout, '', folder);
    chmodSync(folder, 0o700);
  }
  assert.ok(existsSync(path));
});

test('the hook follows no link, for the file or for the folder', () => {
  const s = setup();
  const path = save(s, 'unused\n');
  rmSync(path);
  const target = join(scratch, `target-${count}.md`);
  writeFileSync(target, 'planted\n');
  symlinkSync(target, path);
  assert.equal(clear(s).stdout, '');
  const t = setup();
  const folder = projectHandoffs(t.project, t.dir);
  const elsewhere = join(scratch, `elsewhere-${count}`);
  mkdirSync(t.dir, { mode: 0o700 });
  mkdirSync(elsewhere, { mode: 0o700 });
  writeFileSync(join(elsewhere, '2026-01-01T00-00-00-000Z-1.md'), 'planted\n');
  symlinkSync(elsewhere, folder);
  assert.equal(clear(t).stdout, '');
});

test('a handoff that cannot be read counts as blank, and the one before it still loads', { skip: process.getuid?.() === 0 }, async () => {
  const s = setup();
  save(s, 'readable\n');
  await new Promise((r) => setTimeout(r, 5));
  const locked = save(s, 'locked\n');
  chmodSync(locked, 0o200);
  const out = JSON.parse(clear(s).stdout);
  assert.match(out.hookSpecificOutput.additionalContext, /readable/);
  chmodSync(locked, 0o600);
});

test('a blank handoff adds nothing, and bad input never blocks the session', () => {
  const s = setup();
  save(s, '  \n');
  assert.equal(clear(s).stdout, '');
  for (const input of ['', 'not json', 'null', '[]']) {
    const r = run([], { env: s.env, input });
    assert.equal(r.status, 0, input);
    assert.equal(r.stdout, '', input);
  }
});

test('the hook reads only the files that path names, not .read.md, .old.md or others', () => {
  const s = setup();
  const path = save(s, 'work\n');
  rmSync(path);
  const folder = dirname(path);
  for (const name of ['2026-01-01T00-00-00-000Z-1.read.md', '2026-01-01T00-00-00-000Z-1.old.md', 'notes.md']) writeFileSync(join(folder, name), 'other\n');
  assert.equal(clear(s).stdout, '');
  assert.equal(readdirSync(folder).length, 3);
});

test('an unknown argument exits 2', () => {
  const s = setup();
  assert.equal(run(['bogus'], { env: s.env }).status, 2);
});
