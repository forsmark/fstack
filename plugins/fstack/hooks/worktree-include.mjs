#!/usr/bin/env node
/**
 * Copies the main checkout's local files, such as .env, into each worktree
 * that a tool call made.
 *
 * Why a hook: the fstack deny list stops Claude from reading .env files, and
 * Claude Code counts a `cp` of one as a read. So Claude cannot copy them into a
 * worktree itself. The hook copies them in its own process. Claude gets only
 * the names of the copied files, never their contents.
 *
 * How it finds the new worktrees: PreToolUse records the repo's worktrees
 * before a call that can make one, a Bash call that runs `git worktree add` or
 * EnterWorktree. PostToolUse and PostToolUseFailure list them again after the
 * call, and copy only into the worktrees that were not there before. A
 * worktree that existed before the call, such as one of another session, is
 * left alone. The record also names the repo, so a `cd` in the command does
 * not change which repo the second step reads.
 *
 * The files are those that `.worktreeinclude` in the main checkout names, in
 * .gitignore syntax. Claude Code reads the same file for the worktrees that it
 * makes itself. Without the file, the patterns are `.env` and `.env.*`. A file
 * is copied only when git ignores it, so a tracked file such as .env.example
 * never is. A file in a folder that git ignores as a whole is not copied, even
 * when .worktreeinclude names it, so nothing lands in node_modules or a build
 * folder. Only a regular file, or a link to one, is copied, as a regular file.
 *
 * The hook never overwrites. A worktree gets a file only when it lacks the
 * file and git ignores it there too. The hook copies only into worktrees
 * inside the main checkout's folder, such as .claude/worktrees/<name>. The
 * deny list covers .env files only under the session's folder, so a copy in a
 * worktree elsewhere, such as in /tmp, would be readable.
 *
 * The record step never blocks a call: it always exits 0. The copy step tries
 * every file in every new worktree, and reports a failure through exit 2.
 * The records sit in a folder of the user's own in the temp folder, which
 * only that user can open. WORKTREE_INCLUDE_STATE names another folder for
 * the records, for the tests.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The patterns when the main checkout has no .worktreeinclude. */
export const DEFAULT_PATTERNS = ['.env', '.env.*'];

/** A record older than this is left over from a call that never ended, and goes. */
const STALE_MS = 24 * 60 * 60 * 1000;

/** A folder argument: double-quoted, single-quoted or bare. */
const DIR_ARG = String.raw`(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))`;
const LEADING_CD = new RegExp(String.raw`^\s*cd\s+${DIR_ARG}\s*(?:&&|;)`);

/** A git command that adds a worktree. */
const ADDS_WORKTREE = /\bgit\b[^|;&\n]*?\sworktree\s+add\b/;

/** The -C folder of the git command that adds the worktree, not of another git command on the line. */
const WORKTREE_ADD_C = new RegExp(String.raw`\bgit\s+-C\s+${DIR_ARG}[^|;&\n]*?\sworktree\s+add\b`);

/** Git reads the repo from its folder argument, never from a variable that a caller set. */
const GIT_ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR'].includes(name)));

function git(cwd, args, input) {
  return spawnSync('git', args, { cwd, input, encoding: 'utf8', env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 });
}

const home = (dir) => (dir === '~' || dir.startsWith('~/') ? join(homedir(), dir.slice(1)) : dir);
const argOf = (match) => home(match[1] ?? match[2] ?? match[3]);

/** Whether a tool call can make a worktree: EnterWorktree, or a shell command that runs `git worktree add`. */
export function addsWorktree(payload) {
  if (payload?.tool_name === 'EnterWorktree') return true;
  const command = payload?.tool_input?.command;
  return typeof command === 'string' && ADDS_WORKTREE.test(command);
}

/**
 * The folder where the command's `git worktree add` runs, from `cwd`: a
 * leading `cd <dir>`, then a `git -C <dir>` on the worktree add itself.
 */
export function folderOf(command, cwd) {
  let dir = cwd;
  const cd = command.match(LEADING_CD);
  if (cd) dir = resolve(dir, argOf(cd));
  const c = command.match(WORKTREE_ADD_C);
  if (c) dir = resolve(dir, argOf(c));
  return dir;
}

/**
 * The worktrees of the repo that holds `dir`, the main checkout first, as
 * { path, prunable }. Null when `dir` is in no repo, or the repo is bare.
 */
export function worktreesOf(dir) {
  if (!existsSync(dir)) return null;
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

/** The folder of the records, one for each user, so no other user can make it first. */
const stateDir = () => process.env.WORKTREE_INCLUDE_STATE || join(tmpdir(), `fstack-worktree-include-${process.getuid?.() ?? 'user'}`);

/**
 * Makes the record folder, or takes the one there, only when it is a real
 * folder of this user. It then lets only this user in. Returns whether the
 * folder can hold records.
 */
function privateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || (process.getuid && stat.uid !== process.getuid())) return false;
  chmodSync(dir, 0o700);
  return true;
}

/** The record file of one tool call. */
function recordFile(payload) {
  const safe = (text) => String(text ?? 'none').replace(/[^A-Za-z0-9_-]/g, '_');
  return join(stateDir(), `${safe(payload.session_id)}-${safe(payload.tool_use_id)}.json`);
}

/**
 * PreToolUse: records the main checkout and its worktrees before the call. It
 * tries the folder the command names, then the call's cwd.
 */
export function record(payload) {
  if (!addsWorktree(payload) || !payload.tool_use_id) return;
  const cwd = payload.cwd ?? process.cwd();
  const command = payload.tool_input?.command;
  const starts = typeof command === 'string' ? [folderOf(command, cwd), cwd] : [cwd];
  for (const start of starts) {
    const worktrees = worktreesOf(start);
    if (!worktrees) continue;
    if (!privateDir(stateDir())) return;
    for (const name of readdirSync(stateDir())) {
      // Another session's step can delete its record at the same moment.
      try {
        const file = join(stateDir(), name);
        if (Date.now() - lstatSync(file).mtimeMs > STALE_MS) rmSync(file, { force: true });
      } catch {
        // Gone already.
      }
    }
    const file = recordFile(payload);
    rmSync(file, { force: true });
    // wx never follows a link that someone put in place of the record.
    writeFileSync(file, JSON.stringify({ main: worktrees[0].path, before: worktrees.map((tree) => tree.path) }), { mode: 0o600, flag: 'wx' });
    return;
  }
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

/**
 * Of `paths`, those that git ignores in the checkout `root`. Git stops at a
 * path it cannot judge, such as one beyond a symbolic link. Then each path is
 * judged alone, and such a path counts as not ignored.
 */
export function ignoredIn(root, paths) {
  if (paths.length === 0) return [];
  const all = git(root, ['check-ignore', '--stdin', '-z'], `${paths.join('\0')}\0`);
  if (all.status === 0 || all.status === 1) return all.stdout.split('\0').filter(Boolean);
  return paths.filter((path) => git(root, ['check-ignore', '-q', '--', path]).status === 0);
}

/** Whether `path` is a regular file, or a link to one. */
function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * The files to copy, relative to the main checkout: the regular files that
 * git ignores, outside any folder that it ignores as a whole, that the
 * patterns match.
 */
export function filesToCopy(main, patterns) {
  const result = git(main, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']);
  if (result.status !== 0) throw new Error(`git ls-files failed in ${main}: ${result.stderr.trim()}`);
  // With --directory, a folder that git ignores as a whole is one entry that ends in a slash.
  const files = result.stdout.split('\0').filter((path) => path && !path.endsWith('/'));
  return matching(patterns, files).filter((file) => isFile(join(main, file)));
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
 * copied, and one line for each file it could not copy.
 */
export function copyInto(main, worktree, files) {
  const copied = [];
  const failed = [];
  const missing = files.filter((file) => !exists(join(worktree, file)));
  for (const file of ignoredIn(worktree, missing)) {
    const target = join(worktree, file);
    try {
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(main, file), target, constants.COPYFILE_EXCL);
      chmodSync(target, statSync(join(main, file)).mode & 0o7777);
      copied.push(file);
    } catch (error) {
      // Another process put the file there first.
      if (error.code === 'EEXIST') continue;
      failed.push(`${file}: ${error.code ?? error.message}`);
    }
  }
  return { copied, failed };
}

/** Whether `path` is inside the folder `root`, and not `root` itself. */
export const isInside = (root, path) => path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

/**
 * PostToolUse and PostToolUseFailure: copies the files into each worktree
 * that the call made. Returns the lines of the note, and the failures.
 */
export function copy(payload) {
  const none = { lines: [], failed: [] };
  if (!addsWorktree(payload) || !payload.tool_use_id) return none;
  const file = recordFile(payload);
  if (!existsSync(file)) return none;
  const { main, before } = JSON.parse(readFileSync(file, 'utf8'));
  rmSync(file, { force: true });
  const worktrees = worktreesOf(main);
  if (!worktrees || worktrees[0].path !== main) return none;
  const known = new Set(before);
  const made = worktrees.slice(1).filter((tree) => !known.has(tree.path) && !tree.prunable && isInside(main, tree.path) && existsSync(tree.path));
  if (made.length === 0) return none;
  const files = filesToCopy(main, patternsOf(main));
  const lines = [];
  const failed = [];
  for (const tree of made) {
    const name = relative(main, tree.path);
    try {
      const result = copyInto(main, tree.path, files);
      if (result.copied.length > 0) lines.push(`${name}: ${result.copied.join(', ')}`);
      for (const line of result.failed) failed.push(`${name}/${line}`);
    } catch (error) {
      failed.push(`${name}: ${error.message}`);
    }
  }
  return { lines, failed };
}

function main() {
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return 0;
  }
  if (!payload || typeof payload !== 'object') return 0;
  if (payload.hook_event_name === 'PreToolUse') {
    try {
      record(payload);
    } catch {
      // A failed record means no copy after the call. It never blocks the call.
    }
    return 0;
  }
  try {
    const { lines, failed } = copy(payload);
    const copied = lines.length > 0 ? `copied from the main checkout, without overwriting a file: ${lines.join('; ')}.` : '';
    if (failed.length > 0) {
      process.stderr.write(`worktree include: ${copied} Could not copy: ${failed.join('; ')}.\n`);
      return 2;
    }
    if (copied) {
      const additionalContext = `worktree include: ${copied} The files are in place, so copy none of them yourself.`;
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
