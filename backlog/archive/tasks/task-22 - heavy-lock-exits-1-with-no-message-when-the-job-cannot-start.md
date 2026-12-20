---
id: TASK-22
title: heavy-lock exits 1 with no message when the job cannot start
status: Done
assignee:
  - '@worker-22'
created_date: '2026-12-16T10:14:27Z'
updated_date: '2026-12-16T10:44:47Z'
labels:
  - practice
dependencies: []
references:
  - plugins/fstack/skills/affected-tests/templates/heavy-lock.mjs
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
heavy-lock.mjs starts the job through `spawnSync('sh', ...)` (line 264) and returns `held.status ?? 1`. It never reads held.error. When sh is missing from PATH, or the environment is too large for exec (ENOENT or E2BIG), the command exits 1 and prints nothing. The locked rerun of verify does the same. The code review of sieve's fstack update found it on 2026-12-13.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 When the job cannot start, heavy-lock prints why, with the error and the command, and exits non-zero
- [x] #2 A test covers a job that cannot start
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Read the error of each spawnSync that starts the job or takes the lock in heavy-lock.mjs: the plain run without flock, the run under a holder above, the flock probe, both flock calls and the sh that holds the lock.
2. On an error, say on stderr what could not start, the job and the error code, and exit 127 (NOT_STARTED). Only ENOENT from the flock probe means a missing flock.
3. Add tests in heavy-lock.test.mjs for each case, and check that they fail on the old code.
4. Run the template tests in a scratch repo, check-repo and the audit tests.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q48): file the findings of the code review of sieve's fstack update as tasks. Not chosen: fix them at once, or leave them.

AC #1: plugins/fstack/skills/affected-tests/templates/heavy-lock.mjs:84 sets NOT_STARTED = 127; notStarted() at :215 prints through say(); the checks are at :227 (runUnlocked, used without flock and under a holder above, :327), :259-263 (flock probe), :279 and :289 (flock calls), :303 (sh). Real runs in a scratch repo: PATH with only flock -> 'heavy-lock: could not start sh to run the job `<node> -e console.log(1)`: ENOENT. Nothing ran.' exit 127 (old code: exit 1, no output). PATH=/nonexistent, job /no/such/job -> 'flock was not found...' then 'could not start the job `/no/such/job arg`: ENOENT. Nothing ran.' exit 127. HEAVY_LOCK_HELD set, job no-such-job -> 'could not start the job `no-such-job`: ENOENT. Nothing ran.' exit 127 (old: exit 1, no output). Under the lock, job no-such-job -> sh's own 'sh: 1: no-such-job: not found', exit 127, unchanged. A 200000-byte variable -> 'could not start flock to take the lock for the job `true`: E2BIG. Nothing ran.' exit 127. sh -c 'exit 3' -> exit 3; true -> exit 0.

AC #2: plugins/fstack/skills/affected-tests/templates/heavy-lock.test.mjs:491, :501, :508 and :514, in describe 'a job that cannot start'. On the code before the change these 4 fail (38 pass, 4 fail of 42); after it 42 of 42 pass. :531 checks that a failing job keeps status 3 on all three paths and a job that succeeds exits 0 with no stderr.

Checks on the clean tree at f2f68de/e2ca108: template tests in a scratch repo (templates copied into scripts/, committed, node --test "scripts/**/*.test.mjs") 192 of 192 pass; node scripts/check-repo.mjs: every rule passes; node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs 62 of 62 pass. heavy-lock.mjs carries no fstack template line, so no fingerprint changed.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
heavy-lock now reads the error of every spawn that starts the job or takes the lock: the plain run without flock, the run under a holder above, the flock probe, both flock calls and the sh that holds the lock. When one cannot start, such as for ENOENT or E2BIG, it prints on stderr what could not start, the job and the error code, and exits 127, a status that heavy-lock used for nothing else (it uses 1 and 75). A flock probe that fails with anything but ENOENT no longer passes as a missing flock. A job that starts keeps its own status, and a job that sh cannot find under the lock keeps sh's own message and 127. Six tests in 'a job that cannot start' cover it; four of them fail on the old code. Follow-up: a job cut short by a signal still exits 1 with no message (status null), which this task left as it was.
<!-- SECTION:FINAL_SUMMARY:END -->
