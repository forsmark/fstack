---
id: TASK-31
title: heavy-lock exits 1 with no message when a signal ends the job
status: Done
assignee:
  - '@worker-31'
created_date: '2026-12-16T10:51:24Z'
updated_date: '2026-12-17T08:00:17Z'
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

Fix round 2026-12-17 (commit 3b6b726, heavy-lock.test.mjs only):
- AC4 of the verifier: the signal suite now runs a job that exits 130 by itself. When a job above holds the lock, and when flock is not on PATH, it keeps 130 with no 'ended by' line. Under the lock it reads as SIGINT with 130, as heavy-lock.mjs:33-35 says. Break: adding 'if (ran.status > 128 && signalNamed(ran.status - 128)) return endedBy(...)' after heavy-lock.mjs:250 turns the two unlocked 130 tests red (pass 51, fail 2); reverted.
- Orphan sleep: the 'names the flock that holds a real file' holder runs detached and release(holder) stops its group. Main's version of that test left 'sleep 30' (pid 1046973, killed by pid). The fixed version and a full run leave none (pgrep -x -a sleep | grep ' 30$' before and after: no new line).
- Temp folders: suiteFolder() makes each suite folder in before() and removes it in after(). Main's test file with --test-name-pattern left 4 and 3 /tmp/heavy-lock-* folders (deleted by name); the fixed file with the same filters left none.
- Deleted 158 old empty /tmp/heavy-lock-* folders (find -empty -user -mmin +60 -delete).
- Checks on a clean tree: template suite in a scratch repo 223 pass, 0 fail; audit.test.mjs 64 pass; check-repo: every rule passes.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
heavy-lock now names the signal that ends a job and exits 128 plus its number, in the locked and the unlocked path, so a caller can tell a killed job from one that failed. Under the lock, sh already exited 128+n, so heavy-lock maps that status back to the signal name; a signal that ends the holding sh or the waiting flock is named too. Tests: 8 new ones in heavy-lock.test.mjs, failing 5 of 8 before the fix; holdLock and release moved to module level so the new suite shares them. Risk: under the lock, a job that exits 129 to 159 by itself reads as ended by a signal, because sh cannot tell the two apart; the header comment says so. No doc outside heavy-lock.mjs names its exit statuses, so no doc line needs a change.
<!-- SECTION:FINAL_SUMMARY:END -->
