/**
 * Runs one `claude -p` session and writes its stream-json output to a file.
 * The session stops early when its init event lacks a tool or an agent the
 * scenario needs, so a broken setup costs no model call.
 *
 * The session runs in its own process group. A process that a Bash tool
 * leaves behind belongs to that group, and it can keep stdout open after
 * claude ends. So the harness stops the whole group, and does not wait for
 * stdout to close.
 */
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

/** How long the harness waits for stdout to close after claude exits, or after SIGTERM before SIGKILL. */
export const GRACE_MS = 3000;

/** What the init event lacks of the scenario's needs, or null when it has all. */
export function preflight(init, requires = {}) {
  const missing = [];
  const tools = Array.isArray(init?.tools) ? init.tools : [];
  for (const tool of requires.tools ?? []) if (!tools.includes(tool)) missing.push(`tool ${tool}`);
  // An init event without an agents list cannot show an agent missing.
  if (Array.isArray(init?.agents)) {
    for (const agent of requires.agents ?? []) if (!init.agents.includes(agent)) missing.push(`agent ${agent}`);
  }
  return missing.length ? `the session lacks ${missing.join(', ')}` : null;
}

/**
 * Returns a function that takes chunks of bytes and calls onLine with each
 * whole line. One decoder reads all chunks, so a character whose bytes are
 * split between two chunks arrives whole.
 */
export function lineSplitter(onLine) {
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  return (chunk) => {
    buffer += decoder.write(chunk);
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      onLine(line);
    }
  };
}

/** Sends a signal to a process group. A group that is gone is no error. */
function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group has ended.
  }
}

/**
 * Starts `command args` in `cwd` with `prompt` on stdin. Returns
 * { done, stop }: `done` resolves with the exit code, whether it timed out,
 * the preflight failure and the start error; `stop()` ends the session's
 * process group, such as when the harness itself is stopped.
 */
export function startSession({ command, args, env, cwd, prompt, requires, timeoutMs, tracePath, stderrPath }) {
  const trace = createWriteStream(tracePath);
  const stderr = createWriteStream(stderrPath);
  const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  let timedOut = false;
  let failed = null;
  let startError = null;
  let checked = false;

  // SIGTERM to the group first, and SIGKILL when it is still there after the grace.
  const stop = () => {
    if (!child.pid) return;
    signalGroup(child.pid, 'SIGTERM');
    setTimeout(() => signalGroup(child.pid, 'SIGKILL'), GRACE_MS).unref();
  };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, timeoutMs);

  const readLine = lineSplitter((line) => {
    if (checked) return;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (event?.type === 'system' && event.subtype === 'init') {
      checked = true;
      failed = preflight(event, requires);
      if (failed) stop();
    }
  });
  child.stdout.on('data', (chunk) => {
    trace.write(chunk);
    if (!checked) readLine(chunk);
  });
  child.stderr.on('data', (chunk) => stderr.write(chunk));
  child.stdin.on('error', () => {});
  child.stdin.end(prompt);

  const done = new Promise((resolve) => {
    let finished = false;
    const finish = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      // What is left of the group, such as a process a Bash tool started, ends with the session.
      if (child.pid) signalGroup(child.pid, 'SIGKILL');
      child.stdout.destroy();
      child.stderr.destroy();
      let open = 2;
      const closed = () => {
        if (--open === 0) resolve({ exitCode: code, timedOut, preflight: failed, startError });
      };
      trace.end(closed);
      stderr.end(closed);
    };
    child.on('error', (error) => {
      startError = `could not start ${command}: ${error.message}`;
      finish(null);
    });
    child.on('close', (code) => finish(code));
    // A process outside claude can hold stdout open. Wait for it a short while, then stop waiting.
    child.on('exit', (code) => setTimeout(() => finish(code), GRACE_MS).unref());
  });
  return { done, stop };
}

/** startSession, for a caller that needs only the result. */
export const runSession = (options) => startSession(options).done;
