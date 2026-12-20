---
id: TASK-33
title: No test stops an eval run during its hidden tests
status: Done
assignee:
  - '@worker-33'
created_date: '2026-12-16T10:51:24Z'
updated_date: '2026-12-17T08:41:35Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
evals/run.mjs stops the hidden tests of a run through an AbortSignal when SIGINT or SIGTERM reaches the harness, kills their process group, and records the run as invalid. Only the AbortSignal path of measureQuality has a test (evals/lib/quality.test.mjs). No test sends a signal to run.mjs while the hidden tests run and checks run.json and the test processes. The TASK-18 verifier checked it by hand with the fake claude on 2026-12-16.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A test sends SIGINT, and one sends SIGTERM, to evals/run.mjs while the hidden tests of a run run, with the fake claude.
- [x] #2 Each test checks that run.json marks the run invalid, that no hidden-test process is left, and the exit code, 130 or 143.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").

AC1: evals/run.test.mjs:284 sends SIGINT and evals/run.test.mjs:286 sends SIGTERM to evals/run.mjs, through stopDuringHiddenTests (evals/run.test.mjs:233), with the fake claude. The fake claude leaves evals/fixtures/hidden-tests-hang as its work, so the hidden tests of pocket-retention block in its src/purge.mjs, which writes a marker with its pids; the signal goes at evals/run.test.mjs:255 only after the marker shows and the runner of the hidden tests is a child of run.mjs. No change to run.mjs, quality.mjs or fake-claude.mjs was needed.

AC2: each test checks the exit code, 130 or 143 (evals/run.test.mjs:258), that the runner, the test file and the purge process are gone (evals/run.test.mjs:261, ps stat, a zombie counts as ended), that run.json records the signal (evals/run.test.mjs:265) and grades as invalid 'stopped by <signal>' (evals/run.test.mjs:267), that it holds no hidden-test score, that the sandbox is gone and that run 2 never started. A finally kills each known pid that still runs, by its pid.
Breaks, each turned both new tests red, then reverted: (A) quality.mjs kills only the runner, not its group: 'hidden-test process <pid> is left'; (B) run.mjs stop() no longer aborts the hidden tests: 'hidden-test process <pid> is left'; (C) run.json records interrupted: null: strictEqual fails; (D) the harness exits 0 on a signal: exit code assert fails. After each, ps showed no test process left.
Checks on the clean tree at 36e8c47: node --test "evals/**/*.test.mjs" three times in a row: 144 tests, 144 pass, 0 fail each time (7.3 s, 7.3 s, 8.3 s); node scripts/check-repo.mjs: every rule passes, exit 0; ps afterwards: no fstack-eval, __quality__, purge.mjs, fake-claude or run.mjs process.

Fix round, 2026-12-17: the verifier found that with break 4 (purge.mjs never writes the marker) the finally sent SIGKILL to run.mjs alone, so run.mjs could not stop its detached hidden-test group, and that group stayed. The finally of stopDuringHiddenTests (evals/run.test.mjs) now collects every descendant of run.mjs from ps -A -o pid=,ppid= (Linux and macOS) before any kill. It sends run.mjs SIGTERM and waits for its exit, on an unref'd 10 s bound, and then sends SIGKILL, by pid, to each known process that still runs. Commit 2c07e4c.
Evidence in a scratch copy, with break 4 and a purge that also ignores SIGTERM, so it outlives the 30 s spawnSync timeout of the hidden test: with the old finally (36e8c47), both tests failed with 'timed out after 30000 ms waiting for the hidden tests to start', and ps right after node --test exited showed two groups each of node --test __quality__/purge.test.mjs, its child, and node src/purge.mjs (killed by pid afterwards). With the new finally, both tests failed the same way, and ps right after the exit showed no __quality__/purge.test.mjs and no src/purge.mjs. The same held with run.mjs also ignoring the signal (onSignal returns at once): no hidden-test process was left.
Checks on the clean tree at 2c07e4c: node --test "evals/**/*.test.mjs" three times in a row: 144 tests, 144 pass, 0 fail each time (17.0 s, 16.2 s, 13.6 s, with a load average of 20 from other sessions); node scripts/check-repo.mjs: every rule passes, exit 0; ps afterwards: no __quality__/purge.test.mjs, src/purge.mjs or task-33 evals process.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Two tests in evals/run.test.mjs send SIGINT and SIGTERM to evals/run.mjs while the hidden tests of a run run, with the fake claude. A new fixture, evals/fixtures/hidden-tests-hang/src/purge.mjs, is the session's work: the hidden tests run it, it writes a marker with its pids to HIDDEN_TESTS_MARKER and blocks, so the test signals without a fixed wait. Each test checks the exit code (130, 143), that run.json records the signal and grades invalid, and that no hidden-test process (runner, test file, purge) is left; a finally kills each known pid that still runs. Four breaks (no group kill, no abort, no interrupted in run.json, exit 0) each turned both tests red. No change to run.mjs or quality.mjs was needed. The fixture relies on ps for parent pids and process state, which holds on Linux and macOS.
<!-- SECTION:FINAL_SUMMARY:END -->
