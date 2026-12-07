import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'global/deny-rules.sh');
const LIST = JSON.parse(readFileSync(join(ROOT, 'global/deny-rules.json'), 'utf8')).permissions.deny;

const scratch = mkdtempSync(join(tmpdir(), 'deny-rules-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

// HOME and CLAUDE_CONFIG_DIR point into the scratch folder, so no run can
// reach the real settings, even one that names no file.
const configDir = join(scratch, 'config');
const ENV = { ...process.env, HOME: join(scratch, 'home'), CLAUDE_CONFIG_DIR: configDir };

let count = 0;
function settingsFile(value) {
  const dir = join(scratch, `case-${count++}`);
  mkdirSync(dir);
  const file = join(dir, 'settings.json');
  if (value !== undefined) writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
  return file;
}

const run = (...args) => spawnSync('bash', [SCRIPT, ...args], { env: ENV, encoding: 'utf8' });
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

const USER_SETTINGS = {
  model: 'opus',
  statusLine: { type: 'command', command: '~/.claude/statusline.sh' },
  permissions: {
    allow: ['Bash(npm run *)'],
    deny: ['Bash(git push --force *)', 'Read(./secrets/**)'],
    defaultMode: 'auto',
  },
  enabledPlugins: { 'pocket@fstack': true },
};

test('the list covers credential folders, .env files and a download piped into a shell', () => {
  for (const rule of ['Read(~/.ssh/**)', 'Read(~/.aws/**)', 'Read(**/.env*)', 'Bash(sh)', 'Bash(bash)']) {
    assert.ok(LIST.includes(rule), rule);
  }
  assert.equal(new Set(LIST).size, LIST.length, 'no rule twice');
  for (const rule of LIST) assert.match(rule, /^(Read|Bash)\(.+\)$/, rule);
});

test('the list lets a session read .env.example, after the rule it carves from', () => {
  const env = LIST.indexOf('Read(**/.env*)');
  const example = LIST.indexOf('Read(!.env.example)');
  assert.ok(example > env, 'a ! rule only carves out of the rules before it');
});

test('the list blocks no shell that runs a script file or a -c string', () => {
  for (const rule of LIST.filter((r) => r.startsWith('Bash('))) {
    assert.match(rule, /^Bash\((sudo )?(sh|bash|zsh)( -s \*)?\)$/, rule);
  }
});

test('install keeps every other key and rule, and adds the list after the user rules', () => {
  const file = settingsFile(USER_SETTINGS);
  const result = run('install', file);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^added /);
  const after = read(file);
  assert.deepEqual({ ...after, permissions: { ...after.permissions, deny: undefined } }, {
    ...USER_SETTINGS,
    permissions: { ...USER_SETTINGS.permissions, deny: undefined },
  });
  assert.deepEqual(after.permissions.deny, [...USER_SETTINGS.permissions.deny, ...LIST]);
});

test('a second install changes nothing', () => {
  const file = settingsFile(USER_SETTINGS);
  run('install', file);
  const bytes = readFileSync(file, 'utf8');
  const mtime = statSync(file).mtimeMs;
  const result = run('install', file);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^ok /);
  assert.equal(readFileSync(file, 'utf8'), bytes);
  assert.equal(statSync(file).mtimeMs, mtime);
});

test('install moves a list rule the user already had to its place in the list, once', () => {
  const file = settingsFile({ permissions: { deny: ['Read(!.env.example)', 'Bash(rm -rf *)'] } });
  run('install', file);
  assert.deepEqual(read(file).permissions.deny, ['Bash(rm -rf *)', ...LIST]);
  assert.match(run('install', file).stdout, /^ok /);
});

test('remove takes out only the list rules', () => {
  const file = settingsFile(USER_SETTINGS);
  run('install', file);
  const result = run('remove', file);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^removed /);
  assert.deepEqual(read(file), USER_SETTINGS);
  assert.match(run('remove', file).stdout, /^ok /);
});

test('remove drops the deny list and permissions that install made', () => {
  const file = settingsFile({ model: 'opus' });
  run('install', file);
  run('remove', file);
  assert.deepEqual(read(file), { model: 'opus' });
});

test('install makes a missing file, and remove of a missing file does nothing', () => {
  const file = join(scratch, 'new', 'deeper', 'settings.json');
  assert.equal(run('remove', file).status, 0);
  assert.equal(existsSync(file), false);
  assert.equal(run('install', file).status, 0);
  assert.deepEqual(read(file), { permissions: { deny: LIST } });
});

test('install treats an empty file as empty settings', () => {
  const file = settingsFile('\n');
  assert.equal(run('install', file).status, 0);
  assert.deepEqual(read(file), { permissions: { deny: LIST } });
});

test('a file that is not a JSON object stays as it is', () => {
  for (const text of ['{ "model": ', '[1, 2]\n']) {
    const file = settingsFile(text);
    for (const mode of ['install', 'remove']) {
      const result = run(mode, file);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /not a JSON object/);
      assert.equal(readFileSync(file, 'utf8'), text);
    }
  }
});

test('install writes through a link and keeps the mode', () => {
  const target = settingsFile(USER_SETTINGS);
  spawnSync('chmod', ['600', target]);
  const link = join(scratch, 'link-settings.json');
  symlinkSync(target, link);
  assert.equal(run('install', link).status, 0);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.deepEqual(read(target).permissions.deny, [...USER_SETTINGS.permissions.deny, ...LIST]);
  assert.equal(statSync(target).mode & 0o777, 0o600);
});

test('with no file named, the script uses settings.json in CLAUDE_CONFIG_DIR', () => {
  assert.equal(run('install').status, 0);
  assert.deepEqual(read(join(configDir, 'settings.json')), { permissions: { deny: LIST } });
});

test('a wrong call prints the usage and changes nothing', () => {
  for (const args of [[], ['add'], ['install', 'a', 'b']]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /usage: deny-rules\.sh install\|remove/);
  }
});
