#!/usr/bin/env node
/**
 * Gives the handoffs of the fstack:handoff skill one folder for each project
 * folder, and reads the newest into the next session after /clear.
 *
 *   node handoff.mjs path <project folder>   make the folders, print a new path
 *   node handoff.mjs                         the SessionStart hook, payload on stdin
 *
 * A handoff is <folder>/<slug>/<time>.md. The slug is the project folder
 * with each character that is no letter or digit as -, the way Claude Code
 * names its project folders. The time is UTC, so the newest handoff has the
 * last name. Each `path` prints a new name, so the Write tool always makes a
 * new file and never meets an older handoff that it has not read. The skill
 * passes ${CLAUDE_PROJECT_DIR}, and the hook reads the same folder from
 * CLAUDE_PROJECT_DIR.
 *
 * The folder is /tmp/fstack-handoff-<uid>, or fstack-handoff in the temp
 * folder on Windows. It does not follow TMPDIR: the skill runs the command
 * in the Bash tool and the hook runs in its own process, so a TMPDIR that
 * differs between the two must not split them. FSTACK_HANDOFF_DIR names
 * another folder, for the tests.
 *
 * The handoff goes into the session's context as it stands, so the hook
 * reads it only when this user owns both folders and the file, and no other
 * user can write either folder. Then no other user can put a file there.
 * The file's own mode does not count: the Write tool follows the umask, so a
 * umask of 002 makes the file group-writable.
 *
 * On SessionStart with source clear, the hook adds the newest handoff to the
 * new session's context and renames it to <time>.read.md, so it is read
 * once. It renames each older unread handoff to <time>.old.md, and names it
 * in the context. Claude Code passes a hook output of more than 10,000
 * characters only as a preview, so when the handoff and its header pass that
 * limit, the session gets a note that names the file instead. The hook never
 * blocks the session: it exits 0, also after an error.
 */
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Claude Code's limit on one string of hook output. */
export const CONTEXT_LIMIT = 10_000;

/** The name of an unread handoff: a UTC time, then the process id. */
const UNREAD = /^\d{4}-\d\d-\d\dT[\d-]+Z-\d+\.md$/;

/** The name of any handoff: unread, read or old. */
export const HANDOFF = /^\d{4}-\d\d-\d\dT[\d-]+Z-\d+(?:\.read|\.old)?\.md$/;

const uid = () => process.getuid?.() ?? null;

/** The folder of the handoffs. */
export function handoffDir(env = process.env, platform = process.platform) {
  if (env.FSTACK_HANDOFF_DIR) return resolve(env.FSTACK_HANDOFF_DIR);
  if (platform === 'win32') return join(tmpdir(), 'fstack-handoff');
  return `/tmp/fstack-handoff-${uid() ?? 'user'}`;
}

/** Claude Code's name for a folder: each character that is no letter or digit becomes -. */
export const slug = (folder) => resolve(folder).replace(/[^A-Za-z0-9]/g, '-');

/** The folder of one project folder's handoffs. */
export const projectHandoffs = (projectDir, dir = handoffDir()) => join(dir, slug(projectDir));

/** A new handoff path of a project folder, named by the time. */
export function newHandoffPath(projectDir, dir = handoffDir(), now = new Date()) {
  return join(projectHandoffs(projectDir, dir), `${now.toISOString().replace(/[:.]/g, '-')}-${process.pid}.md`);
}

/** Where the hook moves a handoff once it read it. */
export const readPath = (path) => path.replace(/\.md$/, '.read.md');

/** Where the hook moves an older handoff that it did not read. */
export const oldPath = (path) => path.replace(/\.md$/, '.old.md');

/** Makes a folder, or takes the one there only when it is a real folder of this user, and lets only this user in. */
export function makeDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || (uid() !== null && stat.uid !== uid())) throw new Error(`${dir} is no folder of this user`);
  chmodSync(dir, 0o700);
}

const owned = (stat) => uid() === null || stat.uid === uid();

/** Whether a folder is a real folder of this user that no other user can write. */
export function safeDir(dir) {
  try {
    const stat = lstatSync(dir);
    return stat.isDirectory() && owned(stat) && (uid() === null || (stat.mode & 0o022) === 0);
  } catch {
    return false;
  }
}

/** Whether a file is a regular file of this user, not a link. */
export function safeFile(path) {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && owned(stat);
  } catch {
    return false;
  }
}

/** How long ago a time was, in words. */
function ago(ms) {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 90) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}

/**
 * The hook's output for a SessionStart payload, or null when it adds
 * nothing. It acts only on source clear, and only when the project folder
 * has an unread handoff that is not blank.
 */
export function sessionStart(payload, { env = process.env, now = Date.now() } = {}) {
  if (payload?.hook_event_name !== 'SessionStart' || payload.source !== 'clear') return null;
  const project = env.CLAUDE_PROJECT_DIR || payload.cwd;
  if (typeof project !== 'string' || !project) return null;
  const dir = handoffDir(env);
  const folder = projectHandoffs(project, dir);
  if (!safeDir(dir) || !safeDir(folder)) return null;
  const unread = readdirSync(folder)
    .filter((name) => UNREAD.test(name))
    .sort()
    .reverse()
    .map((name) => join(folder, name))
    .filter(safeFile);
  // A file that cannot be read counts as blank, so it never holds up the handoffs after it.
  const texts = unread.map((path) => {
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return '';
    }
  });
  const newest = texts.findIndex((text) => text.trim());
  if (newest < 0) return null;
  const path = unread[newest];
  const text = texts[newest];
  const written = lstatSync(path).mtimeMs;
  const read = readPath(path);
  renameSync(path, read);
  const older = unread.slice(newest + 1).map((p) => {
    renameSync(p, oldPath(p));
    return oldPath(p);
  });
  const when = `${ago(now - written)} ago, at ${new Date(written).toISOString()}`;
  const source = `before /clear, a session in ${resolve(project)} wrote a handoff with the fstack:handoff skill, ${when}`;
  const others = older.length ? ` This folder also held ${older.length} older handoff(s) that no session read, now moved to: ${older.join(', ')}.` : '';
  let additionalContext = `fstack handoff: ${source}. The hook moved it to ${read}. Take it as read, as if the user had asked you to read the handoff.${others}\n\n${text}`;
  let systemMessage = `fstack: the handoff from before /clear is in this session's context. File: ${read}`;
  if (additionalContext.length > CONTEXT_LIMIT) {
    additionalContext = `fstack handoff: ${source}. It is too long for this note. Read ${read} before you answer the user's first prompt.${others}`;
    systemMessage = `fstack: the handoff from before /clear is too long for the context, so Claude reads it from ${read}`;
  }
  return { systemMessage, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } };
}

function main(args) {
  if (args[0] === 'path') {
    if (!args[1]) {
      process.stderr.write('usage: node handoff.mjs path <project folder>\n');
      return 2;
    }
    try {
      const dir = handoffDir();
      makeDir(dir);
      makeDir(projectHandoffs(args[1], dir));
      process.stdout.write(`${newHandoffPath(args[1], dir)}\n`);
      return 0;
    } catch (error) {
      process.stderr.write(`fstack handoff: ${error.message}\n`);
      return 1;
    }
  }
  if (args.length) {
    process.stderr.write('usage: node handoff.mjs path <project folder>, or no argument with a hook payload on stdin\n');
    return 2;
  }
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return 0;
  }
  try {
    const output = sessionStart(payload);
    if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch (error) {
    process.stderr.write(`fstack handoff: ${error.message}\n`);
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
