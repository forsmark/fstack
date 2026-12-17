---
id: TASK-37
title: The practice calls the heavy lock machine-wide, but each project has its own
status: In Progress
assignee:
  - '@worker-37'
created_date: '2026-12-16T10:14:30Z'
updated_date: '2026-12-17T08:02:35Z'
labels:
  - practice
dependencies:
  - TASK-31
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The AGENTS.md template of new-project (line 14) and the affected-tests skill (SKILL.md lines 19, 191 and 211) say that heavy jobs wait for one machine-wide lock, and that only one heavy job runs at a time on a machine. heavy-lock.mjs puts the lock at ~/.cache/<name>/heavy.lock, where <name> is the folder name of the main checkout. So the worktrees of one project share a lock, and two projects each hold their own: a full verify in each runs at the same time. HEAVY_LOCK_FILE sets a shared path, but no template sets it. Either the text or the default does not match what the owner wants. The code review of a repo that adopted the practice with update-project found this on 2026-12-13.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 By default, heavy-lock takes one lock for the whole machine, at a path that does not depend on the project, so the heavy jobs of two projects wait for each other.
- [ ] #2 HEAVY_LOCK_FILE still sets another path.
- [ ] #3 A test runs a job from each of two project folders and shows that the second waits for the first.
- [ ] #4 The AGENTS.md template of new-project and the affected-tests skill match what the code does.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17 (pocket Q51): whole machine, so the code changes to match the text.
<!-- SECTION:NOTES:END -->
