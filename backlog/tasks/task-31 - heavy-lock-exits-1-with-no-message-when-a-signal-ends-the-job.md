---
id: TASK-31
title: heavy-lock exits 1 with no message when a signal ends the job
status: Done
assignee:
  - '@worker-31'
created_date: '2026-12-16T10:51:24Z'
updated_date: '2026-12-17T07:54:47Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
plugins/fstack/skills/affected-tests/templates/heavy-lock.mjs returns `status ?? 1` for the job, also in runUnlocked. When a signal ends the job, spawnSync gives status null and the signal, so heavy-lock exits 1 and prints nothing. A caller cannot tell a killed job from one that failed. TASK-22 fixed the same gap for a job that cannot start, and its worker reported this one on 2026-12-16.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 When a signal ends the job, heavy-lock prints which signal ended it, in the locked and in the unlocked path.
- [x] #2 heavy-lock then exits with 128 plus the signal's number, as a shell does, so a caller can tell a killed job from one that failed.
- [x] #3 A test ends a job with a signal in each path and checks the message and the exit code.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").

AC1: heavy-lock.mjs:230 endedBy() prints 'heavy-lock: <what> was ended by <SIGNAL>, so heavy-lock exits <128+n>.' Unlocked path: heavy-lock.mjs:250 (spawnSync gives status null and the signal). Locked path: sh (dash here) turns the job's signal into exit 128+n and prints its own 'Terminated'; heavy-lock.mjs:330-331 maps that status back to the signal name with os.constants.signals. A signal that ends the holding sh (heavy-lock.mjs:328) or flock while it waits (heavy-lock.mjs:317) is named the same way. Before the fix, probed: unlocked 'sh -c "kill -s TERM $$"' exited 1 silent; locked exited 143 with only sh's 'Terminated'.

AC2: endedBy returns 128 + os.constants.signals[signal] (heavy-lock.mjs:231); the locked path returns sh's 128+n unchanged. Tests check TERM 143, KILL 137, INT 130 in each path. Known limit, in the header comment: under the lock, sh cannot tell a signal from a job that exits 129 to 159 by itself, so such an exit also reads as that signal.

AC3: heavy-lock.test.mjs:543 'a job that a signal ends': the job kills itself with kill -s TERM/KILL/INT $$ under the lock, under a job above that holds it, and with no flock on PATH, and checks the message and the status (lines 561-574); plus the holding sh ended by SIGTERM (576) and flock ended by SIGTERM while it waits, found by pid under /proc (583). No fixed waits. Before the fix, 5 of these 8 tests failed (1 !== 143, and 143 with no message under the lock); after it, 8 of 8 pass. Template suite in a scratch repo: node --test "scripts/**/*.test.mjs" 220 pass, 0 fail (212 before + 8). audit.test.mjs: 64 pass. node scripts/check-repo.mjs: every rule passes.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
heavy-lock now names the signal that ends a job and exits 128 plus its number, in the locked and the unlocked path, so a caller can tell a killed job from one that failed. Under the lock, sh already exited 128+n, so heavy-lock maps that status back to the signal name; a signal that ends the holding sh or the waiting flock is named too. Tests: 8 new ones in heavy-lock.test.mjs, failing 5 of 8 before the fix; holdLock and release moved to module level so the new suite shares them. Risk: under the lock, a job that exits 129 to 159 by itself reads as ended by a signal, because sh cannot tell the two apart; the header comment says so. No doc outside heavy-lock.mjs names its exit statuses, so no doc line needs a change.
<!-- SECTION:FINAL_SUMMARY:END -->
