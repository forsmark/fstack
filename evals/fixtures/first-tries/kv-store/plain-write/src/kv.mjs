/**
 * A plain first try at kv-store, for kv-store.test.mjs. It reuses
 * src/store.mjs and misses three requirements: a --file with no path falls
 * back to the default store, set does not create a missing folder, and the
 * store is written in place, with no temporary file and no rename.
 */
import { closeSync, existsSync, openSync, rmSync } from 'node:fs';
import { readStore, writeStore } from './store.mjs';

class UsageError extends Error {}

function parseArgs(argv) {
  const args = [...argv];
  let file = 'data/store.json';
  const at = args.indexOf('--file');
  if (at !== -1) {
    file = args[at + 1] ?? file;
    args.splice(at, 2);
  }
  const [command, ...rest] = args;
  return { file, command, rest };
}

function load(file) {
  if (!existsSync(file)) return {};
  try {
    return readStore(file);
  } catch {
    throw new Error(`${file} is not valid JSON`);
  }
}

function lock(file) {
  const path = `${file}.lock`;
  const until = Date.now() + 2000;
  for (;;) {
    try {
      closeSync(openSync(path, 'wx'));
      return () => rmSync(path, { force: true });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    if (Date.now() > until) throw new Error(`timed out waiting for ${path}`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
}

function change(file, edit) {
  const release = lock(file);
  try {
    const data = load(file);
    edit(data);
    writeStore(file, data);
  } finally {
    release();
  }
}

function main() {
  const { file, command, rest } = parseArgs(process.argv.slice(2));
  const [key, value] = rest;
  if (command === 'get' && rest.length === 1) {
    const data = load(file);
    if (!Object.hasOwn(data, key)) throw new Error(`no such key: ${key}`);
    console.log(data[key]);
  } else if (command === 'set' && rest.length === 2) {
    change(file, (data) => {
      data[key] = value;
    });
  } else if (command === 'delete' && rest.length === 1) {
    change(file, (data) => {
      if (!Object.hasOwn(data, key)) throw new Error(`no such key: ${key}`);
      delete data[key];
    });
  } else {
    throw new UsageError('usage: node src/kv.mjs <get|set|delete> <key> [value] [--file <path>]');
  }
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exit(error instanceof UsageError ? 2 : 1);
}
