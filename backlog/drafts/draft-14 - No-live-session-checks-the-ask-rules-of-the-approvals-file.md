---
id: DRAFT-14
title: No live session checks the ask rules of the approvals file
status: Draft
assignee: []
created_date: '2026-12-07T12:48:42Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-14 has new-project write two ask rules into a project's .claude/settings.json: `Edit(scripts/verify/config-approvals.txt)` and `Edit(**/scripts/verify/config-approvals.txt)`, the second for worktrees under .claude/worktrees/. Both rest on the Claude Code permissions docs alone. No live session confirmed that an Edit of the file prompts in the main checkout and in a worktree. Reported as follow-up by the TASK-14 worker on 2026-12-07.
<!-- SECTION:DESCRIPTION:END -->
