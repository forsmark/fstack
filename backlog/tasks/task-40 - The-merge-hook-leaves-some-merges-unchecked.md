---
id: TASK-40
title: The merge hook leaves some merges unchecked
status: In Progress
assignee:
  - '@worker-40'
created_date: '2026-12-17T08:58:38Z'
updated_date: '2026-12-17T09:03:33Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-16 added a prepare-commit-msg hook (plugins/fstack/skills/affected-tests/templates/verify/merge-hook.sh) that runs the protected-config check on each merge commit in the main checkout. The affected-tests SKILL.md section 'How far this holds' lists what it does not cover: a fast-forward merge, a fresh clone before the hook is installed, a set core.hooksPath, a merge in a linked worktree, and squash, rebase or cherry-pick. A project that already has its own prepare-commit-msg hook, such as one from husky, has no way to run both. Ideas from the TASK-16 worker on 2026-12-17: verify.mjs could install the hook when a clone lacks it; a chained hook could run both.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A clone without the merge hook, or with an older copy, gets the current hook, or its verify says so and names the install command
- [ ] #2 A fast-forward merge of a task branch into the base runs the protected-config check, or the practice prevents the fast-forward
- [ ] #3 A project with its own prepare-commit-msg hook, such as one from husky, runs both its hook and the merge hook
- [ ] #4 new-project, update-project and the affected-tests skill match what the code does
<!-- AC:END -->
