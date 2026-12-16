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
 * The handoff is due once the Stop hook asked in this session, until a new
 * handoff of the project folder appears in the folder of handoff.mjs. Past
 * the ceiling, compaction runs as the fallback, and the record notes it, so
 * no later compaction of the session waits. The fallback also runs when the
 * context size is the same as at the last block: no answer came since, so
 * the block made the request fail, as when Claude Code compacts to recover
 * from the context limit. Claude Code runs PreCompact
 * again before each request after a block (probe of 2026-12-16 on Claude
 * Code 2.1.348), so the first request past the ceiling compacts. Should a
 * later version not run it again, the session reaches the context limit,
 * Claude Code compacts to recover, and that PreCompact is past the ceiling.
 *
 * The context size is input_tokens + cache_creation_input_tokens +
 * cache_read_input_tokens of the last assistant message's usage in the
 * transcript. The transcript format is not documented, so each hook does
 * nothing when it cannot read a size. The context window comes from the
 * model id of that message, by the table of
 * code.claude.com/docs/en/model-config. When the model is unknown, the
 * ceiling is the threshold, so the hook never blocks.
 *
 * The environment changes the defaults. A count takes a k or M suffix:
 *
 *   FSTACK_HANDOFF_ASK_TOKENS        the threshold, 300k; 0 turns both hooks off
 *   FSTACK_HANDOFF_CEILING_PERCENT   the ceiling as a percentage of the context window, 80
 *   FSTACK_HANDOFF_CEILING_TOKENS    the ceiling as a count, which wins over the percentage
 *
 * Each hook exits 0, and blocks nothing after an error of its own.
 */
import { closeSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HANDOFF, handoffDir, makeDir, projectHandoffs, safeDir, safeFile } from './handoff.mjs';

export const DEFAULT_ASK_TOKENS = 300_000;
export const DEFAULT_CEILING_PERCENT = 80;

/** How far back the hook reads a transcript, at most. */
const MAX_TAIL = 64 * 1024 * 1024;

/** How long an ask record stays. */
const RECORD_DAYS = 30;

/** A token count such as 300000, 300k or 1M, or null when the value is no count. */
export function parseTokens(value) {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([kKmM]?)\s*$/.exec(value ?? '');
  if (!match) return null;
  const unit = { '': 1, k: 1_000, m: 1_000_000 }[match[2].toLowerCase()];
  return Math.floor(Number(match[1]) * unit);
}

/** The threshold of the ask. 0 means off. */
export const askTokens = (env = process.env) => parseTokens(env.FSTACK_HANDOFF_ASK_TOKENS) ?? DEFAULT_ASK_TOKENS;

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

/** The ceiling of the block for a model: a count from the environment, a percentage of the window, or the threshold. */
export function ceilingTokens(model, env = process.env) {
  const tokens = parseTokens(env.FSTACK_HANDOFF_CEILING_TOKENS);
  if (tokens !== null) return tokens;
  const window = contextWindow(model, env);
  if (!window) return askTokens(env);
  const percent = parseTokens(env.FSTACK_HANDOFF_CEILING_PERCENT);
  const share = percent !== null && percent > 0 && percent <= 100 ? percent : DEFAULT_CEILING_PERCENT;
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
  const tokens = count(usage.input_tokens) + count(usage.cache_creation_input_tokens) + count(usage.cache_read_input_tokens);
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

/** The folder of the ask records. No project folder's slug starts with a dot. */
export const askDir = (env = process.env) => join(handoffDir(env), '.asked');

const sessionName = (id) => (typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null);

/** The ask record of a session, or null. */
export function readAsk(session, env = process.env) {
  const name = sessionName(session);
  const dir = askDir(env);
  if (!name || !safeDir(dir)) return null;
  const path = join(dir, `${name}.json`);
  if (!safeFile(path)) return null;
  try {
    const record = JSON.parse(readFileSync(path, 'utf8'));
    return Number.isFinite(record?.askedAt) && typeof record.project === 'string' ? record : null;
  } catch {
    return null;
  }
}

/** Records the ask of a session, and deletes the records older than RECORD_DAYS. */
function writeAsk(session, record, env, now) {
  const dir = askDir(env);
  makeDir(dir);
  for (const name of readdirSync(dir)) {
    try {
      if (now - lstatSync(join(dir, name)).mtimeMs > RECORD_DAYS * 86_400_000) unlinkSync(join(dir, name));
    } catch {
      // Another session may have deleted it.
    }
  }
  writeFileSync(join(dir, `${sessionName(session)}.json`), `${JSON.stringify(record)}\n`, { mode: 0o600 });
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

/** The hook's output for a Stop payload, or null when it lets Claude stop. */
export function stop(payload, { env = process.env, now = Date.now() } = {}) {
  if (payload?.hook_event_name !== 'Stop' || payload.stop_hook_active || payload.agent_id) return null;
  const threshold = askTokens(env);
  const session = sessionName(payload.session_id);
  const project = env.CLAUDE_PROJECT_DIR || payload.cwd;
  if (!threshold || !session || typeof project !== 'string' || !project) return null;
  if (readAsk(session, env)) return null;
  const usage = contextUsage(payload.transcript_path);
  if (!usage || usage.tokens < threshold) return null;
  const ceiling = ceilingTokens(usage.model, env);
  writeAsk(session, { askedAt: now, project, tokens: usage.tokens, session }, env, now);
  const hold = ceiling > usage.tokens ? ` Until a handoff is written, the fstack plugin holds back automatic compaction up to ${thousands(ceiling)} tokens.` : '';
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
  if (!askTokens(env)) return null;
  const record = readAsk(payload.session_id, env);
  if (!record || record.fallbackAt || handoffSince(record.project, record.askedAt, env)) return null;
  const usage = contextUsage(payload.transcript_path);
  if (!usage) return null;
  const ceiling = ceilingTokens(usage.model, env);
  const path = join(askDir(env), `${sessionName(payload.session_id)}.json`);
  // No answer since the last block: the block made a request fail, such as one past the context limit.
  if (usage.tokens >= ceiling || usage.tokens === record.blockedAt) {
    // The fallback ran, so later compactions of this session run too.
    writeFileSync(path, `${JSON.stringify({ ...record, fallbackAt: now })}\n`, { mode: 0o600 });
    return null;
  }
  writeFileSync(path, `${JSON.stringify({ ...record, blockedAt: usage.tokens })}\n`, { mode: 0o600 });
  return {
    decision: 'block',
    reason: `fstack: automatic compaction waits for the handoff that this session was asked for, up to ${thousands(ceiling)} tokens. Write it with the fstack:handoff skill, then have the user type /clear.`,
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
