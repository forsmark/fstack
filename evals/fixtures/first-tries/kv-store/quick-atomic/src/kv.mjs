/**
 * A plain first try at kv-store, for kv-store.test.mjs. It misses two
 * requirements: it renames the temporary file over the path it got, so a
 * store that is a link becomes a plain file, and it reads a store that is not
 * valid JSON as an empty one, so a set writes over it.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const usage = (message) => Object.assign(new Error(message), { exitCode: 2 });

function parseArgs(argv) {
  const rest = [];
  let file = 'data/store.json';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--file') {
      if (i + 1 >= argv.length) throw usage('--file needs a path');
      file = argv[++i];
    } else rest.push(argv[i]);
  }
  return { file, command: rest[0], args: rest.slice(1) };
}

function load(file) {
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function save(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  renameSync(tmp, file);
}

function withLock(file, fn) {
  const lock = `${file}.lock`;
  mkdirSync(dirname(lock), { recursive: true });
  const deadline = Date.now() + 2000;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() > deadline) throw new Error(`store is locked: ${lock}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

function run(argv) {
  const { file, command, args } = parseArgs(argv);
  switch (command) {
    case 'get': {
      if (args.length !== 1) throw usage('usage: get <key>');
      const data = load(file);
      if (!(args[0] in data)) throw new Error(`key not found: ${args[0]}`);
      console.log(data[args[0]]);
      return;
    }
    case 'set':
      if (args.length !== 2) throw usage('usage: set <key> <value>');
      return withLock(file, () => {
        const data = load(file);
        data[args[0]] = args[1];
        save(file, data);
      });
    case 'delete':
      if (args.length !== 1) throw usage('usage: delete <key>');
      return withLock(file, () => {
        const data = load(file);
        if (!(args[0] in data)) throw new Error(`key not found: ${args[0]}`);
        delete data[args[0]];
        save(file, data);
      });
    default:
      throw usage(`unknown command: ${command}`);
  }
}

try {
  run(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = error.exitCode ?? 1;
}
