---
id: TASK-21
title: A heavy-lock test can hang or fail at random
status: Done
assignee:
  - '@worker-21'
created_date: '2026-12-16T10:14:27Z'
updated_date: '2026-12-16T10:39:23Z'
labels:
  - practice
dependencies: []
references:
  - plugins/fstack/skills/affected-tests/templates/heavy-lock.test.mjs
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The test 'holds the lock until the job ends, also when the command is stopped first' in heavy-lock.test.mjs (line 349) polls flock until the command holds the lock. The poll has no deadline, and it does not check that the command still runs. When the command exits before it takes the lock, `node --test` hangs. The job sleeps only 1 s before it writes the marker that the test asserts is absent. On a loaded machine, the kill and the exit can take longer, and the assertion then fails at random. holdLock in the same file already polls with a 5 s deadline. The code review of sieve's fstack update found it on 2026-12-13.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The test fails with a message, and never hangs, when the command exits before it takes the lock
- [x] #2 The test passes 20 runs in a row while another heavy job keeps the machine busy
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Let the job write a start file and wait for a go file that the test writes, with a 30 s cap, instead of a 1 s sleep, so the marker cannot appear before the test lets the job end.
2. Wait for the start file with a 10 s deadline, and fail at once with the command's exit status and stderr when the command ends before the job starts.
3. Wait for the stopped command's exit with a deadline; in a finally, write the go file and kill a command that still runs.
4. AC #1: break a scratch copy of heavy-lock.mjs so it exits at once, show the failure and its time.
5. AC #2: 20 runs in a row with one CPU-bound node process per core.
6. Template tests in a scratch repo, node scripts/check-repo.mjs.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q48): file the findings of the code review of sieve's fstack update as tasks. Not chosen: fix them at once, or leave them.

AC1 evidence: plugins/fstack/skills/affected-tests/templates/heavy-lock.test.mjs:362-372 waits for the job's start file with a 10 s deadline and fails at once when the command ended first. A scratch copy of heavy-lock.mjs that calls process.exit(3) before it takes the lock: node --test --test-name-pattern='holds the lock until the job ends' fails in 0.13 s with 'the command ended with status 3 before the job started. Its stderr: heavy-lock: broken on purpose for TASK-21'. The test before this change, on the same broken copy, ran until timeout 20 killed it (exit 124, 20.0 s).

AC2 evidence: plugins/fstack/skills/affected-tests/templates/heavy-lock.test.mjs:356-357 and :381-385: the job ends only when the test writes the go file, after it asserted the marker absent and the lock held, so no timing decides the result. With 16 'node -e for(;;){}' processes, one per core of 16, started by pid and killed by pid after: 20 of 20 runs of the test passed in a row (each 133-228 ms; loadavg 5.35 at the end, it lags). Checks: template tests in a scratch repo 186/186 pass; node scripts/check-repo.mjs: every rule passes; audit.test.mjs 62/62.

Fix round after the verifier (72b945f): a failed run could leave the job running to its 30 s cap, because the after hook deleted the test folder with the go file before the job saw it; the job's stderr pipe then kept node --test open for 31.8 s. Now the job loop also ends when the folder is gone (plugins/fstack/skills/affected-tests/templates/heavy-lock.test.mjs:360), and the finally waits up to 2 s for the job's stderr to close (plugins/fstack/skills/affected-tests/templates/heavy-lock.test.mjs:394-398). Evidence: scratch heavy-lock.mjs with fd removed from the shell's stdio (only node holds the lock): the test fails with 'the lock was free while the job ran', the whole node --test run takes 0.16 s, and ps shows 0 job processes after it. The job records HUP, INT or TERM in job-killed (plugins/fstack/skills/affected-tests/templates/heavy-lock.test.mjs:359), asserted absent at plugins/fstack/skills/affected-tests/templates/heavy-lock.test.mjs:385 and plugins/fstack/skills/affected-tests/templates/heavy-lock.test.mjs:391 with 'the job got a signal and ended early'. Evidence: scratch HOLD that sends SIGTERM to the job once the command is gone: the test fails at plugins/fstack/skills/affected-tests/templates/heavy-lock.test.mjs:391 with 'the job got a signal and ended early' in 0.17 s, 0 job processes left; the previous test said 'the lock was free while the job ran'. Unbroken: 30 runs in a row leave no job process. Rechecked: 20 of 20 runs pass with 16 CPU-bound node processes, killed by pid after; template tests 186/186; check-repo passes.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The heavy-lock test 'holds the lock until the job ends, also when the command is stopped first' no longer polls flock without a deadline. It waits up to 10 s for a start file that the job writes under the lock, and fails at once with the command's exit status and stderr when the command ends first. The job no longer ends after a 1 s sleep: it waits for a go file that the test writes after it asserted the marker absent and the lock held, with a 30 s cap, and a finally block writes the go file and kills a command that still runs. Only heavy-lock.test.mjs changed; heavy-lock.mjs is unchanged. Verified: a broken command fails the test in 0.13 s with a message (the old test hung until timeout); 20 of 20 runs pass with 16 CPU-bound node processes; template tests 186/186; check-repo passes. Follow-up: none needed for this task; TASK-22 changes heavy-lock.mjs so a job that cannot start prints why.
<!-- SECTION:FINAL_SUMMARY:END -->
