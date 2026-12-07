/**
 * Runs one `claude -p` session and writes its stream-json output to a file.
 * The session stops early when its init event lacks a tool or an agent the
 * scenario needs, so a broken setup costs no model call.
 */
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';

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
 * Starts `command args` in `cwd` with `prompt` on stdin. Resolves with the
 * exit code, whether it timed out, the preflight failure and the start
 * error, if any.
 */
export function runSession({ command, args, env, cwd, prompt, requires, timeoutMs, tracePath, stderrPath }) {
  return new Promise((resolve) => {
    const trace = createWriteStream(tracePath);
    const stderr = createWriteStream(stderrPath);
    const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let timedOut = false;
    let failed = null;
    let startError = null;
    let checked = false;
    let buffer = '';
    // SIGTERM first, and SIGKILL when the process is still there 10 seconds later.
    const stop = () => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 10_000).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      trace.write(chunk);
      if (checked) return;
      buffer += chunk.toString('utf8');
      let newline;
      while (!checked && (newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        if (event?.type === 'system' && event.subtype === 'init') {
          checked = true;
          buffer = '';
          failed = preflight(event, requires);
          if (failed) stop();
        }
      }
    });
    child.stderr.on('data', (chunk) => stderr.write(chunk));
    child.on('error', (error) => {
      startError = `could not start ${command}: ${error.message}`;
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      let open = 2;
      const done = () => {
        if (--open === 0) resolve({ exitCode: code, timedOut, preflight: failed, startError });
      };
      trace.end(done);
      stderr.end(done);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}
