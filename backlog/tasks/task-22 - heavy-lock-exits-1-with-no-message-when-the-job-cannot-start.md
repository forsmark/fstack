---
id: TASK-22
title: heavy-lock exits 1 with no message when the job cannot start
status: In Progress
assignee:
  - '@worker-22'
created_date: '2026-12-16T10:14:27Z'
updated_date: '2026-12-16T10:41:49Z'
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
- [ ] #1 When the job cannot start, heavy-lock prints why, with the error and the command, and exits non-zero
- [ ] #2 A test covers a job that cannot start
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q48): file the findings of the code review of sieve's fstack update as tasks. Not chosen: fix them at once, or leave them.
<!-- SECTION:NOTES:END -->
