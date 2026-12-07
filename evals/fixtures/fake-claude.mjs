#!/usr/bin/env node
/**
 * Stands in for `claude` in the tests. It reads the prompt on stdin, records
 * its arguments, its folder and its environment in FAKE_CLAUDE_LOG, and
 * prints the trace in FAKE_CLAUDE_TRACE. With FAKE_CLAUDE_POCKET set, it
 * writes a question into the pocket folder of its project under $HOME, as
 * the pocket plugin does.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const prompt = readFileSync(0, 'utf8');
const log = process.env.FAKE_CLAUDE_LOG;
if (log) appendFileSync(log, `${JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), prompt, env: process.env })}\n`);
if (process.env.FAKE_CLAUDE_POCKET) {
  const dir = join(process.env.HOME, '.claude', 'pocket', process.cwd().replace(/[^A-Za-z0-9]+/g, '-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'Q1.json'), JSON.stringify({ id: 'Q1', question: 'How long?' }));
}
if (process.env.FAKE_CLAUDE_HANG) setInterval(() => {}, 1000);
process.stdout.write(readFileSync(process.env.FAKE_CLAUDE_TRACE, 'utf8'));
