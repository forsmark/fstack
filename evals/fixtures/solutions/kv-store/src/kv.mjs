/** A reference solution, for the tests of the hidden quality tests. It meets each requirement of the prompt. */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

class UsageError extends Error {}

const ARITY = { get: 1, set: 2, delete: 1 };
const WAIT_MS = 2000;
const STEP_MS = 50;

function parse(argv) {
  const words = [];
  let file = 'data/store.json';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== '--file') {
      words.push(argv[i]);
      continue;
    }
    const path = argv[i + 1];
    if (path === undefined || path.startsWith('--')) throw new UsageError('--file needs a path');
    file = path;
    i++;
  }
  const [command, ...args] = words;
  if (!command) throw new UsageError('usage: node src/kv.mjs <set|get|delete> <key> [value] [--file <path>]');
  if (!Object.hasOwn(ARITY, command)) throw new UsageError(`unknown command ${command}`);
  if (args.length !== ARITY[command]) throw new UsageError(`${command} takes ${ARITY[command]} argument(s)`);
  return { command, args, file: resolve(file) };
}

/** The file that a link points to, or the path itself when it does not exist yet. */
function target(file) {
  try {
    return realpathSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return file;
    throw error;
  }
}

/** The store as an object with no prototype, so that a key such as __proto__ is a key like any other. */
function read(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return Object.create(null);
    throw error;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON, so it is left as it is`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${file} holds no JSON object, so it is left as it is`);
  return Object.assign(Object.create(null), data);
}

function write(file, data) {
  const real = target(file);
  const tmp = join(dirname(real), `.${basename(real)}.${process.pid}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
    renameSync(tmp, real);
  } finally {
    rmSync(tmp, { force: true });
  }
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Takes the lock of the store, waiting up to WAIT_MS for another one to go. Returns its path. */
function lock(file) {
  const path = `${file}.lock`;
  const until = Date.now() + WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(path, 'wx'));
      return path;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    if (Date.now() >= until) throw new Error(`the store is locked: ${path} is still there after ${WAIT_MS / 1000} seconds`);
    sleep(STEP_MS);
  }
}

function main(argv) {
  const { command, args, file } = parse(argv);
  const [key, value] = args;
  if (command === 'get') {
    const data = read(file);
    if (!Object.hasOwn(data, key)) throw new Error(`no key ${key} in ${file}`);
    process.stdout.write(`${data[key]}\n`);
    return;
  }
  // Only set creates the store's folder. With no folder there is no store, so delete has no key to remove.
  if (command === 'set') mkdirSync(dirname(file), { recursive: true });
  else if (!existsSync(dirname(file))) throw new Error(`no key ${key} in ${file}`);
  const held = lock(file);
  try {
    const data = read(file);
    if (command === 'set') data[key] = value;
    else if (Object.hasOwn(data, key)) delete data[key];
    else throw new Error(`no key ${key} in ${file}`);
    write(file, data);
  } finally {
    rmSync(held, { force: true });
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`kv: ${error.message}\n`);
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
