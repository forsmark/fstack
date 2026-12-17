---
id: TASK-31
title: heavy-lock exits 1 with no message when a signal ends the job
status: In Progress
assignee:
  - '@worker-31'
created_date: '2026-12-16T10:51:24Z'
updated_date: '2026-12-17T07:51:37Z'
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
- [ ] #1 When a signal ends the job, heavy-lock prints which signal ended it, in the locked and in the unlocked path.
- [ ] #2 heavy-lock then exits with 128 plus the signal's number, as a shell does, so a caller can tell a killed job from one that failed.
- [ ] #3 A test ends a job with a signal in each path and checks the message and the exit code.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").
<!-- SECTION:NOTES:END -->
