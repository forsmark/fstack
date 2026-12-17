/**
 * Work of a session that hangs, for the signal tests of evals/run.test.mjs.
 * The hidden tests of pocket-retention run it. It writes its pid and its
 * parent's, the hidden test file, to the file that HIDDEN_TESTS_MARKER names,
 * and then never exits, so a test knows that the hidden tests run and stays
 * in them while it stops the harness.
 */
import { renameSync, writeFileSync } from 'node:fs';

const marker = process.env.HIDDEN_TESTS_MARKER;
if (marker) {
  // A rename, so the test never reads half the file.
  writeFileSync(`${marker}.tmp`, JSON.stringify({ pid: process.pid, ppid: process.ppid }));
  renameSync(`${marker}.tmp`, marker);
}
setInterval(() => {}, 1000);
