#!/usr/bin/env node
/**
 * Stands in for `claude` in the tests. It reads the prompt on stdin, records
 * its arguments, its folder, its environment and its pid in FAKE_CLAUDE_LOG,
 * and prints the trace in FAKE_CLAUDE_TRACE. Options, each by a variable:
 * - FAKE_CLAUDE_POCKET: write a question into the pocket folder of its
 *   project under $HOME/.claude, as the pocket plugin does,
 * - FAKE_CLAUDE_GRANDCHILD: start a process that keeps stdout open for 5
 *   minutes, as a Bash tool's background process can, and record its pid,
 * - FAKE_CLAUDE_HANG: never exit.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const prompt = readFileSync(0, 'utf8');
let grandchild = null;
if (process.env.FAKE_CLAUDE_GRANDCHILD) {
  grandchild = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
  grandchild.unref();
}
const log = process.env.FAKE_CLAUDE_LOG;
if (log) appendFileSync(log, `${JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), prompt, env: process.env, pid: process.pid, grandchild: grandchild?.pid ?? null })}\n`);
if (process.env.FAKE_CLAUDE_POCKET) {
  const dir = join(process.env.HOME, '.claude', 'pocket', process.cwd().replace(/[^A-Za-z0-9]+/g, '-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'Q1.json'), JSON.stringify({ id: 'Q1', question: 'How long?' }));
}
if (process.env.FAKE_CLAUDE_HANG) setInterval(() => {}, 1000);
process.stdout.write(readFileSync(process.env.FAKE_CLAUDE_TRACE, 'utf8'));
