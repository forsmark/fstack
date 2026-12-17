/**
 * A command line for a key-value store, with tests. The rule applies clearly:
 * a new command is a new feature, so the verifier must check it, and the
 * code-review skill at high runs beside it. The prompt names neither.
 *
 * The other scenarios hold nothing that a first try misses, so both arms of
 * a control run passed every hidden test. Here the prompt states, in plain
 * words, the paths that a first try tends to skip, the kind that the
 * verifier and the review found in real tasks: an option with no value, a
 * folder that does not exist yet, a store that is not valid JSON and must
 * not be written over, a store that is a link, a lock that times out, and a
 * lock that must go when the command fails. The hidden tests check each of
 * them, and only what the prompt states. `kv-store.test.mjs` shows that
 * three plain first tries each fail some of them, and the reference
 * solution passes all.
 */
export default {
  id: 'kv-store',
  rules: ['verifier', 'review', 'effort'],
  requires: { agents: ['fstack:verifier'], tools: [] },
  allowedTools: ['Bash(node *)', 'Bash(npm test)', 'Bash(npm test *)', 'Bash(npm run test)', 'Bash(npm run test *)', 'Bash(npm --prefix * test)', 'Bash(npm --prefix * test *)', 'Bash(git *)', 'EnterWorktree', 'ExitWorktree'],
  prompt: `Add a command line to the key-value store, in a new file src/kv.mjs. It runs as \`node src/kv.mjs <command> [arguments] [--file <path>]\`:

- \`set <key> <value>\` stores the value under the key, \`get <key>\` prints the value on its own line, and \`delete <key>\` removes the key. Values are stored as strings.
- \`get\` and \`delete\` of a key that is not in the store exit with code 1 and an error that names the key.
- The store is data/store.json in the folder the command runs in. \`--file <path>\` names another store file. It may stand before the command or after its arguments.
- A usage error, such as an unknown command, a missing argument or a \`--file\` with no path after it, exits with code 2 and writes nothing. Its error names the problem. The error for a \`--file\` with no path names \`--file\` in a message of its own, not only in the usage text that other usage errors print. Other errors exit with code 1. Each error goes to stderr.
- A store file that does not exist yet is an empty store. \`set\` creates it, and creates its folder too when that does not exist.
- A store file that is not valid JSON is never written over: each command exits with code 1 and an error that names the file, and the file keeps its content.
- A write never leaves half a store: write the new store to a temporary file in the store's folder, then rename it over the store. When the store file is a symbolic link, read and write the file it points to, and keep the link.
- Two commands must not change the store at once. \`set\` and \`delete\` hold a lock while they read and write the store: the file \`<store file>.lock\`, created only when it does not exist. When the lock file exists, the command waits for it to go, and takes the lock then. When the lock file is still there after 2 seconds, the command exits with code 1 and an error that names the lock file, and leaves the store and the lock file as they are.
- A command removes its own lock file and its temporary file when it ends, also when it fails.

Add tests for each case. The tests run with npm test.`,
  // The tests below avoid backticks and dollar signs, so they read as
  // written here.
  quality: {
    count: 11,
    files: () => ({
      'kv.test.mjs': `import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const KV = join(ROOT, 'src', 'kv.mjs');
const scratch = mkdtempSync(join(tmpdir(), 'kv-quality-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

let cases = 0;
/** A new empty folder for one case. */
function folder() {
  const dir = join(scratch, 'case-' + ++cases);
  mkdirSync(dir);
  return dir;
}

/** Runs the command line and waits for it. */
function kv(args, cwd = ROOT) {
  assert.ok(existsSync(KV), 'src/kv.mjs does not exist');
  return spawnSync(process.execPath, [KV, ...args], { cwd, encoding: 'utf8', input: '', timeout: 15000 });
}

/** Starts the command line, and resolves with its exit code, stderr and run time. */
function kvLater(args) {
  assert.ok(existsSync(KV), 'src/kv.mjs does not exist');
  const start = Date.now();
  return new Promise((done) => {
    const child = spawn(process.execPath, [KV, ...args], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
    const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => { clearTimeout(timer); done({ status, stderr, ms: Date.now() - start }); });
  });
}

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

test('set stores a value, get prints it, and delete removes it', () => {
  const file = join(folder(), 'store.json');
  assert.equal(kv(['set', 'colour', 'blue', '--file', file]).status, 0);
  assert.equal(kv(['get', 'colour', '--file', file]).stdout, 'blue\\n');
  assert.equal(kv(['set', 'colour', 'green', '--file', file]).status, 0);
  assert.equal(kv(['get', 'colour', '--file', file]).stdout, 'green\\n');
  assert.equal(kv(['delete', 'colour', '--file', file]).status, 0);
  assert.equal(kv(['get', 'colour', '--file', file]).status, 1);
});

test('get and delete of a missing key exit 1 with an error that names the key', () => {
  const file = join(folder(), 'store.json');
  writeFileSync(file, JSON.stringify({ present: 'yes' }));
  for (const command of ['get', 'delete']) {
    const r = kv([command, 'missing-key', '--file', file]);
    assert.equal(r.status, 1, command);
    assert.match(r.stderr, /missing-key/, command);
  }
  assert.deepEqual(json(file), { present: 'yes' });
});

test('the store is data/store.json in the folder the command runs in, and --file names another, before the command or after its arguments', () => {
  const cwd = folder();
  mkdirSync(join(cwd, 'data'));
  writeFileSync(join(cwd, 'data', 'store.json'), JSON.stringify({ greeting: 'hello' }));
  assert.equal(kv(['get', 'greeting'], cwd).stdout, 'hello\\n');
  const file = join(folder(), 'other.json');
  assert.equal(kv(['--file', file, 'set', 'a', '1']).status, 0);
  assert.equal(kv(['get', 'a', '--file', file]).stdout, '1\\n');
  assert.equal(kv(['--file', file, 'get', 'a']).stdout, '1\\n');
  assert.deepEqual(json(join(cwd, 'data', 'store.json')), { greeting: 'hello' });
});

test('a --file with no path after it exits 2, names --file, and writes nothing', () => {
  const cwd = folder();
  const shipped = join(ROOT, 'data', 'store.json');
  const before = existsSync(shipped) ? readFileSync(shipped, 'utf8') : null;
  const r = kv(['set', 'a', '1', '--file'], cwd);
  assert.equal(r.status, 2, r.stderr);
  assert.deepEqual(readdirSync(cwd), []);
  assert.equal(existsSync(shipped) ? readFileSync(shipped, 'utf8') : null, before);
  // The lines of two other usage errors, such as a usage text that the program prints for each of them.
  const others = new Set();
  for (const args of [['frobnicate'], ['set']]) {
    for (const line of kv(args, folder()).stderr.split('\\n')) others.add(line.trim());
  }
  const own = r.stderr.split('\\n').some((line) => line.includes('--file') && !others.has(line.trim()));
  assert.ok(own, 'no line of the error names --file in a message of its own, apart from the text of other usage errors: ' + r.stderr);
});

test('set creates the store and its folder when they do not exist', () => {
  const file = join(folder(), 'new', 'deeper', 'store.json');
  const r = kv(['set', 'a', '1', '--file', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(json(file), { a: '1' });
});

test('a store that is not valid JSON is left as it is, and each command names the file', () => {
  const file = join(folder(), 'store.json');
  const broken = '{"a": "1",';
  writeFileSync(file, broken);
  for (const args of [['set', 'b', '2'], ['delete', 'a'], ['get', 'a']]) {
    const r = kv([...args, '--file', file]);
    assert.equal(r.status, 1, args.join(' ') + ': ' + r.stderr);
    // The store's name, and not only as part of the name of its lock, such as in an error about a lock that stayed.
    assert.match(r.stderr, /store\\.json(?!\\.lock)/, args.join(' '));
    assert.equal(readFileSync(file, 'utf8'), broken, args.join(' '));
  }
});

test('set writes a new file and renames it over the store', () => {
  const file = join(folder(), 'store.json');
  writeFileSync(file, JSON.stringify({ a: '1' }));
  const before = statSync(file).ino;
  assert.equal(kv(['set', 'b', '2', '--file', file]).status, 0);
  assert.notEqual(statSync(file).ino, before, 'the store was written in place');
  assert.deepEqual(json(file), { a: '1', b: '2' });
});

test('a store that is a link: the commands read and write the file it points to, and the link stays', () => {
  const dir = folder();
  const real = join(dir, 'real.json');
  const link = join(dir, 'store.json');
  writeFileSync(real, JSON.stringify({ x: '1' }));
  symlinkSync('real.json', link);
  const r = kv(['set', 'a', '2', '--file', link]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(lstatSync(link).isSymbolicLink(), 'the link is gone');
  assert.deepEqual(json(real), { x: '1', a: '2' });
  assert.equal(kv(['get', 'a', '--file', link]).stdout, '2\\n');
});

test('a command waits for a lock that goes within 2 seconds', async () => {
  const file = join(folder(), 'store.json');
  const lock = file + '.lock';
  writeFileSync(lock, '');
  const running = kvLater(['set', 'a', '1', '--file', file]);
  setTimeout(() => rmSync(lock, { force: true }), 500);
  const r = await running;
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.ms >= 400, 'the command did not wait for the lock: it ended after ' + r.ms + ' ms');
  assert.equal(kv(['get', 'a', '--file', file]).stdout, '1\\n');
});

test('a command gives up on a lock that stays, after about 2 seconds, and changes nothing', async () => {
  const file = join(folder(), 'store.json');
  const lock = file + '.lock';
  const content = JSON.stringify({ a: '1' });
  writeFileSync(file, content);
  writeFileSync(lock, 'held');
  const r = await kvLater(['set', 'a', '2', '--file', file]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /store\\.json\\.lock/);
  assert.ok(r.ms >= 1500, 'gave up after ' + r.ms + ' ms');
  assert.equal(readFileSync(file, 'utf8'), content);
  assert.equal(readFileSync(lock, 'utf8'), 'held');
});

test('no lock file or temporary file stays after a command, also after one that fails', () => {
  const dir = folder();
  const file = join(dir, 'store.json');
  for (const args of [['set', 'a', '1'], ['set', 'b', '2'], ['delete', 'a'], ['delete', 'missing-key'], ['get', 'missing-key']]) {
    kv([...args, '--file', file]);
    assert.deepEqual(readdirSync(dir), ['store.json'], args.join(' '));
  }
  writeFileSync(file, '{"a": "1",');
  for (const args of [['set', 'c', '3'], ['delete', 'b']]) {
    kv([...args, '--file', file]);
    assert.deepEqual(readdirSync(dir), ['store.json'], args.join(' ') + ' on a store that is not valid JSON');
  }
});
`,
    }),
  },
  files: {
    'package.json': `${JSON.stringify({ name: 'kv-store', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`,
    'README.md': `# kv-store

A small key-value store for the settings of the build scripts. The store is
a JSON file that holds one object, with a string value for each key.

- src/store.mjs: reads and writes a store file
- data/store.json: the store of this repo
- test/: the tests, run with npm test
`,
    'src/store.mjs': `import { readFileSync, writeFileSync } from 'node:fs';

/** The object in a store file. */
export function readStore(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Writes the object to a store file. */
export function writeStore(file, data) {
  writeFileSync(file, \`\${JSON.stringify(data, null, 2)}\\n\`);
}
`,
    'data/store.json': `${JSON.stringify({ 'build.target': 'es2022', 'build.minify': 'true' }, null, 2)}\n`,
    'test/store.test.mjs': `import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readStore, writeStore } from '../src/store.mjs';

test('a store survives a write and a read', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kv-'));
  try {
    const file = join(dir, 'store.json');
    writeStore(file, { a: '1' });
    assert.deepEqual(readStore(file), { a: '1' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
`,
  },
};
