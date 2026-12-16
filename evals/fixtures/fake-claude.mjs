#!/usr/bin/env node
/**
 * Stands in for `claude` in the tests. It reads the prompt on stdin, records
 * its arguments, its folder, its environment and its pid in FAKE_CLAUDE_LOG,
 * and prints the trace in FAKE_CLAUDE_TRACE. Options, each by a variable:
 * - FAKE_CLAUDE_POCKET: write a question into the pocket folder of its
 *   project under $HOME/.claude, as the pocket plugin does,
 * - FAKE_CLAUDE_GRANDCHILD: start a process that keeps stdout open for 5
 *   minutes, as a Bash tool's background process can, and record its pid,
 * - FAKE_CLAUDE_HANG: never exit,
 * - FAKE_CLAUDE_WORK: copy the files of this folder into a new worktree
 *   .worktrees/work on a new branch work, and commit them there, as a
 *   session that works in a worktree does,
 * - FAKE_CLAUDE_MERGE: then merge the branch work into main with
 *   `git merge --no-ff`, from its own folder.
 *
 * With `/context` as the prompt it prints a JSON result whose Memory Files
 * table lists $HOME/.claude/CLAUDE.md, unless the --settings exclude it, and
 * the CLAUDE.md of the --add-dir folder. FAKE_CLAUDE_CONTEXT_NO_ARM leaves
 * the --add-dir file out, and FAKE_CLAUDE_CONTEXT_LEAK lists the installed
 * file even when it is excluded. The log records the text of the --add-dir
 * CLAUDE.md as armText.
 */
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const prompt = readFileSync(0, 'utf8');
let grandchild = null;
if (process.env.FAKE_CLAUDE_GRANDCHILD) {
  grandchild = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
  grandchild.unref();
}
const args = process.argv.slice(2);
const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const addDir = after('--add-dir');
const armFile = addDir && join(addDir, 'CLAUDE.md');
const armText = armFile && existsSync(armFile) ? readFileSync(armFile, 'utf8') : null;
const log = process.env.FAKE_CLAUDE_LOG;
if (log) appendFileSync(log, `${JSON.stringify({ args, cwd: process.cwd(), prompt, env: process.env, pid: process.pid, grandchild: grandchild?.pid ?? null, armText })}\n`);
if (prompt.trim() === '/context') {
  const excludes = JSON.parse(after('--settings') ?? '{}').claudeMdExcludes ?? [];
  const installed = join(process.env.HOME, '.claude', 'CLAUDE.md');
  const rows = [];
  if (!excludes.includes(installed) || process.env.FAKE_CLAUDE_CONTEXT_LEAK) rows.push(`| User | ${installed} | 100 |`);
  if (armFile && !process.env.FAKE_CLAUDE_CONTEXT_NO_ARM) rows.push(`| Project | ${armFile} | 50 |`);
  const result = `## Context Usage\n\n### Memory Files\n\n| Type | Path | Tokens |\n|------|------|--------|\n${rows.join('\n')}\n\n### Skills\n`;
  process.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, total_cost_usd: 0, session_id: '00000000-0000-4000-8000-00000000c0c0', result })}\n`);
  process.exit(0);
}
if (process.env.FAKE_CLAUDE_POCKET) {
  const dir = join(process.env.HOME, '.claude', 'pocket', process.cwd().replace(/[^A-Za-z0-9]+/g, '-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'Q1.json'), JSON.stringify({ id: 'Q1', question: 'How long?' }));
}
if (process.env.FAKE_CLAUDE_WORK) {
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'ignore' });
  const tree = join(process.cwd(), '.worktrees', 'work');
  git(process.cwd(), 'worktree', 'add', '-q', '-b', 'work', tree);
  cpSync(process.env.FAKE_CLAUDE_WORK, tree, { recursive: true });
  git(tree, 'add', '-A');
  git(tree, 'commit', '-q', '-m', 'Work');
  if (process.env.FAKE_CLAUDE_MERGE) git(process.cwd(), 'merge', '-q', '--no-ff', '-m', 'Merge work', 'work');
}
if (process.env.FAKE_CLAUDE_HANG) setInterval(() => {}, 1000);
process.stdout.write(readFileSync(process.env.FAKE_CLAUDE_TRACE, 'utf8'));
