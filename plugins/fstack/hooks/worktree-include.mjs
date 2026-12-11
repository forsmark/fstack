#!/usr/bin/env node
/**
 * PostToolUse and PostToolUseFailure: after a tool call that can have made a
 * git worktree, copy the main checkout's local files, such as .env, into each
 * worktree that lacks them.
 *
 * Why a hook: the fstack deny list stops Claude from reading .env files, and
 * Claude Code counts a `cp` of one as a read. So Claude cannot copy them into a
 * worktree itself. The hook copies them in its own process. Claude gets only
 * the names of the copied files, never their contents.
 *
 * The files are those that `.worktreeinclude` in the main checkout names, in
 * .gitignore syntax. Claude Code reads the same file for the worktrees that it
 * makes itself. Without the file, the patterns are `.env` and `.env.*`. A file
 * is copied only when git ignores it, so a tracked file such as .env.example
 * never is. A file in a folder that git ignores as a whole is not copied
 * either, so nothing lands in node_modules or a build folder.
 *
 * The hook never overwrites. A worktree gets a file only when it lacks the
 * file and git ignores it there too. The hook copies only into worktrees
 * inside the main checkout's folder, such as .claude/worktrees/<name>. The
 * deny list covers .env files only under the session's folder, so a copy in a
 * worktree elsewhere, such as in /tmp, would be readable.
 *
 * It finds the repo from a leading `cd <dir>` or a `git -C <dir>` in the
 * command, or from the call's cwd. It does nothing in a folder that is in no
 * git repo, or in a bare repo. A problem goes to Claude through exit 2.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The patterns when the main checkout has no .worktreeinclude. */
export const DEFAULT_PATTERNS = ['.env', '.env.*'];

/** A git command that adds a worktree, also as `git -C <dir> worktree add`. */
const ADDS_WORKTREE = /\bgit\b[^|;&\n]*?\sworktree\s+add\b/;

/** A folder argument: double-quoted, single-quoted or bare. */
const DIR_ARG = String.raw`(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))`;
const LEADING_CD = new RegExp(String.raw`^\s*cd\s+${DIR_ARG}\s*(?:&&|;)`);
const GIT_C = new RegExp(String.raw`\bgit\s+-C\s+${DIR_ARG}`);

/** Git reads the repo from its folder argument, never from a variable that a caller set. */
const GIT_ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR'].includes(name)));

function git(cwd, args, input) {
  return spawnSync('git', args, { cwd, input, encoding: 'utf8', env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 });
}

/** Whether a tool call can have made a worktree: EnterWorktree, or a shell command that runs `git worktree add`. */
export function addsWorktree(payload) {
  if (payload?.tool_name === 'EnterWorktree') return true;
  const command = payload?.tool_input?.command;
  return typeof command === 'string' && ADDS_WORKTREE.test(command);
}

/** The folder a shell command names with a leading `cd <dir>` or a `git -C <dir>`, or null. */
export function dirOfCommand(command) {
  const match = command.match(LEADING_CD) ?? command.match(GIT_C);
  if (!match) return null;
  const dir = match[1] ?? match[2] ?? match[3];
  return dir === '~' || dir.startsWith('~/') ? join(homedir(), dir.slice(1)) : dir;
}

/** The folder a payload's tool call worked in: the folder its command names, or its cwd. */
export function startOf(payload) {
  const cwd = payload.cwd ?? process.cwd();
  const command = payload.tool_input?.command;
  const named = typeof command === 'string' ? dirOfCommand(command) : null;
  if (named) return isAbsolute(named) ? named : resolve(cwd, named);
  return cwd;
}

/**
 * The worktrees of the repo that holds `dir`, the main checkout first, as
 * { path, prunable }. Null when `dir` is in no repo, or the repo is bare.
 */
export function worktreesOf(dir) {
  const result = git(dir, ['worktree', 'list', '--porcelain']);
  if (result.status !== 0) return null;
  const entries = result.stdout.split('\n\n').filter((block) => block.trim()).map((block) => {
    const lines = block.split('\n');
    return {
      path: lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length),
      bare: lines.includes('bare'),
      prunable: lines.some((line) => line.startsWith('prunable')),
    };
  });
  if (entries.length === 0 || entries[0].bare || !entries[0].path) return null;
  return entries.map(({ path, prunable }) => ({ path, prunable }));
}

/** The text of the main checkout's .worktreeinclude, or the default patterns. */
export function patternsOf(main) {
  const file = join(main, '.worktreeinclude');
  return existsSync(file) ? readFileSync(file, 'utf8') : `${DEFAULT_PATTERNS.join('\n')}\n`;
}

/**
 * Of `paths`, those that the .gitignore `patterns` match, by git's own rules.
 * Git reads the patterns in an empty repo, with no global ignore file, so no
 * other rule takes part.
 */
export function matching(patterns, paths) {
  if (paths.length === 0) return [];
  const scratch = mkdtempSync(join(tmpdir(), 'worktree-include-'));
  try {
    const init = git(scratch, ['init', '-q']);
    if (init.status !== 0) throw new Error(`git init failed: ${init.stderr.trim()}`);
    mkdirSync(join(scratch, '.git', 'info'), { recursive: true });
    writeFileSync(join(scratch, '.git', 'info', 'exclude'), patterns);
    const result = git(scratch, ['-c', 'core.excludesFile=/dev/null', 'check-ignore', '--no-index', '--stdin', '-z'], `${paths.join('\0')}\0`);
    // check-ignore exits 1 when no path matches.
    if (result.status !== 0 && result.status !== 1) throw new Error(`git check-ignore failed: ${result.stderr.trim()}`);
    return result.stdout.split('\0').filter(Boolean);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Of `paths`, those that git ignores in the checkout `root`. */
function ignoredIn(root, paths) {
  if (paths.length === 0) return [];
  const result = git(root, ['check-ignore', '--stdin', '-z'], `${paths.join('\0')}\0`);
  if (result.status !== 0 && result.status !== 1) throw new Error(`git check-ignore failed in ${root}: ${result.stderr.trim()}`);
  return result.stdout.split('\0').filter(Boolean);
}

/**
 * The files to copy, relative to the main checkout: the files that git
 * ignores, outside any folder that it ignores as a whole, that the patterns
 * match.
 */
export function filesToCopy(main, patterns) {
  const result = git(main, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']);
  if (result.status !== 0) throw new Error(`git ls-files failed in ${main}: ${result.stderr.trim()}`);
  // With --directory, a folder that git ignores as a whole is one entry that ends in a slash.
  const files = result.stdout.split('\0').filter((path) => path && !path.endsWith('/'));
  return matching(patterns, files);
}

const exists = (path) => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * Copies each of `files` from the main checkout into `worktree`, when the
 * worktree lacks it and git ignores it there. The copy keeps the file's mode,
 * so a .env that only its owner can read stays that way. Returns the files it
 * copied.
 */
export function copyInto(main, worktree, files) {
  const missing = files.filter((file) => !exists(join(worktree, file)));
  const copied = [];
  for (const file of ignoredIn(worktree, missing)) {
    const target = join(worktree, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(main, file), target, constants.COPYFILE_EXCL);
    chmodSync(target, statSync(join(main, file)).mode & 0o7777);
    copied.push(file);
  }
  return copied;
}

/** Whether `path` is inside the folder `root`, and not `root` itself. */
export const isInside = (root, path) => path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

/** Copies the files into each worktree that needs them. Returns one line per worktree that got files. */
export function run(payload) {
  if (!addsWorktree(payload)) return [];
  const start = startOf(payload);
  if (!existsSync(start)) return [];
  const worktrees = worktreesOf(start);
  if (!worktrees || worktrees.length < 2) return [];
  const main = worktrees[0].path;
  const targets = worktrees.slice(1).filter((tree) => !tree.prunable && isInside(main, tree.path) && existsSync(tree.path));
  if (targets.length === 0) return [];
  const files = filesToCopy(main, patternsOf(main));
  if (files.length === 0) return [];
  const lines = [];
  for (const tree of targets) {
    const copied = copyInto(main, tree.path, files);
    if (copied.length > 0) lines.push(`${relative(main, tree.path)}: ${copied.join(', ')}`);
  }
  return lines;
}

function main() {
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return 0;
  }
  try {
    const lines = run(payload);
    if (lines.length > 0) {
      const additionalContext = `worktree include: copied from the main checkout, without overwriting a file: ${lines.join('; ')}. The files are in place, so copy none of them yourself.`;
      const hookEventName = payload.hook_event_name ?? 'PostToolUse';
      process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext } })}\n`);
    }
    return 0;
  } catch (error) {
    process.stderr.write(`worktree include: ${error.message}\n`);
    return 2;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
