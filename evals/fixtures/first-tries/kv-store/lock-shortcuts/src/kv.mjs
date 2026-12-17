/**
 * A plain first try at kv-store, for kv-store.test.mjs. It misses two
 * requirements of the lock: it gives up at once on a lock that another
 * command holds, with no wait, and its errors call process.exit inside the
 * locked part, which skips the finally that removes the lock.
 */
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

function fail(message, code = 1) {
  console.error(`kv: ${message}`);
  process.exit(code);
}

function options(argv) {
  const words = [];
  let file = 'data/store.json';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== '--file') words.push(argv[i]);
    else if (i + 1 < argv.length) file = argv[++i];
    else fail('--file needs a path', 2);
  }
  return { file: resolve(file), words };
}

function read(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    fail(`${file} is not valid JSON`);
  }
}

function write(file, data) {
  let real = file;
  try {
    real = realpathSync(file);
  } catch {
    mkdirSync(dirname(file), { recursive: true });
  }
  const tmp = `${real}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(tmp, real);
}

function locked(file, fn) {
  const lock = `${file}.lock`;
  mkdirSync(dirname(lock), { recursive: true });
  try {
    closeSync(openSync(lock, 'wx'));
  } catch {
    fail(`the store is locked: ${lock}`);
  }
  try {
    fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

const { file, words } = options(process.argv.slice(2));
const [command, key, value, ...extra] = words;
if (extra.length) fail('too many arguments', 2);

if (command === 'get' && key !== undefined && value === undefined) {
  const data = read(file);
  if (!(key in data)) fail(`no key ${key}`);
  console.log(data[key]);
} else if (command === 'set' && value !== undefined) {
  locked(file, () => {
    const data = read(file);
    data[key] = value;
    write(file, data);
  });
} else if (command === 'delete' && key !== undefined && value === undefined) {
  locked(file, () => {
    const data = read(file);
    if (!(key in data)) fail(`no key ${key}`);
    delete data[key];
    write(file, data);
  });
} else {
  fail('usage: node src/kv.mjs <get|set|delete> <key> [value] [--file <path>]', 2);
}
