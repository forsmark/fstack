---
id: TASK-21
title: A heavy-lock test can hang or fail at random
status: In Progress
assignee:
  - '@worker-21'
created_date: '2026-12-16T10:14:27Z'
updated_date: '2026-12-16T10:27:24Z'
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
- [ ] #1 The test fails with a message, and never hangs, when the command exits before it takes the lock
- [ ] #2 The test passes 20 runs in a row while another heavy job keeps the machine busy
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q48): file the findings of the code review of sieve's fstack update as tasks. Not chosen: fix them at once, or leave them.
<!-- SECTION:NOTES:END -->
