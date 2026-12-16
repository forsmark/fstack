#!/usr/bin/env node
/**
 * Asks for a handoff and a /clear before automatic compaction, and holds
 * compaction back while that handoff is due. Claude Code runs it as two
 * hooks, with the payload on stdin:
 *
 *   Stop                       past the threshold, asks Claude once per
 *                              session to write a handoff with the
 *                              fstack:handoff skill and to tell the user to
 *                              type /clear, which only the user can do
 *   PreCompact, matcher auto   blocks automatic compaction while the handoff
 *                              is due and the context is under the ceiling
 *
 * Each session past the threshold gets a record in .asked/ of the handoff
 * folder. Stop writes it when it asks. PreCompact writes it when the session
 * passed the threshold within one turn, before any Stop could ask; the next
 * Stop then asks. The handoff is due from the record's start until a new
 * handoff of the project folder appears in the folder of handoff.mjs.
 *
 * Past the ceiling, compaction runs as the fallback, and the record notes
 * it, so no later compaction of the session waits. When the context size is
 * the same as at the last block, no answer came since: the request failed,
 * such as by an interrupt, a network error or the context limit. Then that
 * one compaction runs, and the hold goes on at the next new size. Claude Code
 * runs PreCompact again before each request after a block (probe of
 * 2026-12-16 on Claude Code 2.1.348), so the first request past the ceiling
 * compacts.
 *
 * The context size is the input, cache and output tokens of the last
 * assistant message's usage in the transcript. The transcript format is not
 * documented, so each hook does nothing when it cannot read a size. The
 * context window comes from the model id of that message, by the table of
 * code.claude.com/docs/en/model-config. When the window is unknown, the
 * ceiling is the threshold, so the hook never blocks. When the ceiling is at
 * or under the threshold, nothing is held.
 *
 * The environment changes the defaults. A count takes a k or M suffix:
 *
 *   FSTACK_HANDOFF_ASK_TOKENS        the threshold: the smaller of 300k and 60% of
 *                                    a known window, else 300k; 0 turns both hooks off
 *   FSTACK_HANDOFF_CEILING_PERCENT   the ceiling as a percentage of the window, 50;
 *                                    0 holds nothing, a value that is no number
 *                                    from 0 to 100 counts as 50
 *   FSTACK_HANDOFF_CEILING_TOKENS    the ceiling as a count, which wins over the percentage
 *
 * Each hook exits 0, and blocks nothing after an error of its own.
 */
import { randomBytes } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HANDOFF, handoffDir, projectHandoffs, safeDir, safeFile } from './handoff.mjs';

export const DEFAULT_ASK_TOKENS = 300_000;
export const DEFAULT_CEILING_PERCENT = 50;

/** The default threshold on a known window, as a percentage of it, when that is under DEFAULT_ASK_TOKENS. */
export const DEFAULT_ASK_PERCENT = 60;

/** How far back the hook reads a transcript, at most. */
const MAX_TAIL = 64 * 1024 * 1024;

/** How long a record stays. */
const RECORD_DAYS = 30;

/** A token count such as 300000, 300k or 1M, or null when the value is no count. */
export function parseTokens(value) {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([kKmM]?)\s*$/.exec(value ?? '');
  if (!match) return null;
  const unit = { '': 1, k: 1_000, m: 1_000_000 }[match[2].toLowerCase()];
  return Math.floor(Number(match[1]) * unit);
}

/**
 * The threshold of the ask for a model: the count from the environment, else
 * the smaller of DEFAULT_ASK_TOKENS and DEFAULT_ASK_PERCENT of a known
 * window. 0 means off.
 */
export function askTokens(model, env = process.env) {
  const tokens = parseTokens(env.FSTACK_HANDOFF_ASK_TOKENS);
  if (tokens !== null) return tokens;
  const window = contextWindow(model, env);
  return window ? Math.min(DEFAULT_ASK_TOKENS, Math.floor((window * DEFAULT_ASK_PERCENT) / 100)) : DEFAULT_ASK_TOKENS;
}

/**
 * The context window of a model id, or null when the model is unknown. From
 * code.claude.com/docs/en/model-config, read on 2026-12-16: the Fable
 * models, Sonnet 5 and later, Haiku 5.5 and Opus 4.7 and later run with 1M;
 * older models with 200K, or 1M with the [1m] suffix.
 * CLAUDE_CODE_DISABLE_1M_CONTEXT holds every model at 200K, and
 * CLAUDE_CODE_MAX_CONTEXT_TOKENS sets the window of an id that Claude Code
 * does not know.
 */
export function contextWindow(model, env = process.env) {
  if (typeof model !== 'string') return null;
  const id = model.toLowerCase();
  const family = /claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(id);
  const fable = /\bfable\b|claude-fable/.test(id);
  if (!family && !fable) return parseTokens(env.CLAUDE_CODE_MAX_CONTEXT_TOKENS) || null;
  if (/^(1|true)$/i.test(env.CLAUDE_CODE_DISABLE_1M_CONTEXT ?? '')) return 200_000;
  if (fable || id.includes('[1m]')) return 1_000_000;
  const version = Number(family[2]) * 100 + Number(family[3] ?? 0);
  const native = { opus: 407, sonnet: 500, haiku: 505 }[family[1]];
  return version >= native ? 1_000_000 : 200_000;
}

/**
 * The ceiling of the hold for a model: a count from the environment, a
 * percentage of the window, or the threshold when the window is unknown. A
 * percentage that is no number from 0 to 100 counts as the default.
 */
export function ceilingTokens(model, env = process.env, threshold = askTokens(model, env)) {
  const tokens = parseTokens(env.FSTACK_HANDOFF_CEILING_TOKENS);
  if (tokens !== null) return tokens;
  const window = contextWindow(model, env);
  if (!window) return threshold;
  const percent = parseTokens(env.FSTACK_HANDOFF_CEILING_PERCENT);
  const share = percent !== null && percent <= 100 ? percent : DEFAULT_CEILING_PERCENT;
  return Math.floor((window * share) / 100);
}

/** The context size and model of the last assistant message of one transcript line, or null. */
function usageOf(line) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  const message = entry?.message;
  if (entry?.type !== 'assistant' || entry.isSidechain || message?.model === '<synthetic>') return null;
  const usage = message?.usage;
  if (!Number.isFinite(usage?.input_tokens)) return null;
  const count = (n) => (Number.isFinite(n) && n > 0 ? n : 0);
  // The answer's output is part of the next request's input.
  const tokens = count(usage.input_tokens) + count(usage.cache_creation_input_tokens) + count(usage.cache_read_input_tokens) + count(usage.output_tokens);
  const model = [message.model, entry.requestedModel].find((m) => typeof m === 'string' && m.includes('[1m]')) ?? message.model;
  return { tokens, model: typeof model === 'string' ? model : null };
}

/**
 * The context size and model of a transcript, from its last assistant
 * message, or null when it has none or cannot be read. It reads the tail
 * first and reads further back only when the tail holds no such message.
 */
export function contextUsage(path) {
  if (typeof path !== 'string' || !path) return null;
  let fd;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
    for (let tail = 256 * 1024; ; tail *= 4) {
      const start = Math.max(0, size - tail);
      const buffer = Buffer.alloc(size - start);
      readSync(fd, buffer, 0, buffer.length, start);
      const lines = buffer.toString('utf8').split('\n');
      if (start > 0) lines.shift();
      for (let i = lines.length - 1; i >= 0; i--) {
        const usage = lines[i].trim() && usageOf(lines[i]);
        if (usage) return usage;
      }
      if (start === 0 || tail >= MAX_TAIL) return null;
    }
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** The folder of the records. No project folder's slug starts with a dot. */
export const askDir = (env = process.env) => join(handoffDir(env), '.asked');

const sessionName = (id) => (typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null);

/**
 * The record of a session, or null. since is when the hold or the ask began,
 * askedAt when Stop asked, blockedAt the context size of the last block, and
 * fallbackAt when the fallback ran.
 */
export function readRecord(session, env = process.env) {
  const name = sessionName(session);
  const dir = askDir(env);
  if (!name || !safeDir(handoffDir(env)) || !safeDir(dir)) return null;
  const path = join(dir, `${name}.json`);
  if (!safeFile(path)) return null;
  try {
    const record = JSON.parse(readFileSync(path, 'utf8'));
    return Number.isFinite(record?.since) && typeof record.project === 'string' ? record : null;
  } catch {
    return null;
  }
}

/** Whether a folder is missing, or a folder of this user that no other user can write. */
function usable(dir) {
  try {
    lstatSync(dir);
  } catch (error) {
    return error.code === 'ENOENT';
  }
  return safeDir(dir);
}

/**
 * Whether the hooks may use the handoff folder and the record folder. When
 * either is there but another user could have put a file in it, the hooks
 * write no record and block nothing. They never repair a folder's mode.
 */
export const foldersSafe = (env = process.env) => usable(handoffDir(env)) && usable(askDir(env));

/** Makes a missing folder for this user alone, and tells whether the folder is safe. */
function ensureDir(dir) {
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return safeDir(dir);
}

/**
 * Writes the record of a session, and deletes the records older than
 * RECORD_DAYS. It writes a new file and renames it over the record, so it
 * never writes through a link. It returns false and writes nothing when a
 * folder is unsafe, or when something other than a regular file of this
 * user holds the record's path.
 */
function writeRecord(session, record, env, now) {
  if (!foldersSafe(env)) return false;
  const dir = askDir(env);
  if (!ensureDir(handoffDir(env)) || !ensureDir(dir)) return false;
  const path = join(dir, `${sessionName(session)}.json`);
  if (!usableFile(path)) return false;
  for (const name of readdirSync(dir)) {
    try {
      if (now - lstatSync(join(dir, name)).mtimeMs > RECORD_DAYS * 86_400_000) unlinkSync(join(dir, name));
    } catch {
      // Another session may have deleted it.
    }
  }
  const temp = join(dir, `.${sessionName(session)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  writeFileSync(temp, `${JSON.stringify(record)}\n`, { mode: 0o600, flag: 'wx' });
  try {
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
  return true;
}

/** Whether a path is missing, or a regular file of this user. */
function usableFile(path) {
  try {
    lstatSync(path);
  } catch (error) {
    return error.code === 'ENOENT';
  }
  return safeFile(path);
}

/** Whether a handoff of the project folder was written at or after a time. */
export function handoffSince(project, time, env = process.env) {
  const folder = projectHandoffs(project, handoffDir(env));
  let names;
  try {
    names = readdirSync(folder);
  } catch {
    return false;
  }
  return names.some((name) => {
    if (!HANDOFF.test(name)) return false;
    try {
      const stat = lstatSync(join(folder, name));
      return stat.isFile() && stat.size > 0 && stat.mtimeMs >= time;
    } catch {
      return false;
    }
  });
}

const thousands = (n) => `${Math.round(n / 1000)}K`;

/** The project folder of a payload, as the fstack:handoff skill names it. */
const projectOf = (payload, env) => {
  const project = env.CLAUDE_PROJECT_DIR || payload.cwd;
  return typeof project === 'string' && project ? project : null;
};

/** The hook's output for a Stop payload, or null when it lets Claude stop. */
export function stop(payload, { env = process.env, now = Date.now() } = {}) {
  if (payload?.hook_event_name !== 'Stop' || payload.stop_hook_active || payload.agent_id) return null;
  const session = sessionName(payload.session_id);
  const project = projectOf(payload, env);
  if (!session || !project || !foldersSafe(env)) return null;
  const record = readRecord(session, env);
  if (record?.askedAt) return null;
  const usage = contextUsage(payload.transcript_path);
  if (!usage) return null;
  const threshold = askTokens(usage.model, env);
  if (!threshold || usage.tokens < threshold) return null;
  const ceiling = ceilingTokens(usage.model, env, threshold);
  if (!writeRecord(session, { ...(record ?? { since: now, project, session }), askedAt: now, tokens: usage.tokens }, env, now)) return null;
  const hold = ceiling > threshold && ceiling > usage.tokens ? ` Until a handoff is written, the fstack plugin holds back automatic compaction up to ${thousands(ceiling)} tokens.` : '';
  return {
    decision: 'block',
    reason:
      `fstack: this session's context holds about ${thousands(usage.tokens)} tokens, past the handoff threshold of ${thousands(threshold)}. ` +
      'Write a handoff now with the fstack:handoff skill. Then end your turn with a short message: the handoff is written, and the user can type /clear, which only the user can do. The session that /clear starts reads the handoff. ' +
      `Repeat in that message any question your last message asked the user.${hold} This ask comes once per session.`,
  };
}

/** The hook's output for a PreCompact payload, or null when compaction runs. */
export function preCompact(payload, { env = process.env, now = Date.now() } = {}) {
  if (payload?.hook_event_name !== 'PreCompact' || payload.trigger !== 'auto' || payload.agent_id) return null;
  const session = sessionName(payload.session_id);
  if (!session || !foldersSafe(env)) return null;
  const usage = contextUsage(payload.transcript_path);
  if (!usage) return null;
  const threshold = askTokens(usage.model, env);
  const ceiling = ceilingTokens(usage.model, env, threshold);
  if (!threshold || ceiling <= threshold) return null;
  let record = readRecord(session, env);
  if (record) {
    if (record.fallbackAt || handoffSince(record.project, record.since, env)) return null;
    if (usage.tokens >= ceiling) {
      // The fallback ran, so later compactions of this session run too.
      writeRecord(session, { ...record, fallbackAt: now }, env, now);
      return null;
    }
    // No answer since the last block, so the request failed: this one compaction runs.
    if (usage.tokens === record.blockedAt) return null;
  } else {
    // The session passed the threshold within one turn: hold now, and the next Stop asks.
    const project = projectOf(payload, env);
    if (!project || usage.tokens < threshold || usage.tokens >= ceiling) return null;
    record = { since: now, project, session };
  }
  if (!writeRecord(session, { ...record, blockedAt: usage.tokens }, env, now)) return null;
  return {
    decision: 'block',
    reason: `fstack: automatic compaction waits for a handoff of this session, up to ${thousands(ceiling)} tokens. Write it with the fstack:handoff skill, then have the user type /clear.`,
  };
}

function main() {
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return 0;
  }
  try {
    const output = payload?.hook_event_name === 'PreCompact' ? preCompact(payload) : stop(payload);
    if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch (error) {
    process.stderr.write(`fstack handoff-ask: ${error.message}\n`);
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
