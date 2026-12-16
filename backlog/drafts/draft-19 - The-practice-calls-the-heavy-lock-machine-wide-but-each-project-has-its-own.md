---
id: DRAFT-19
title: The practice calls the heavy lock machine-wide, but each project has its own
status: Draft
assignee: []
created_date: '2026-12-16T10:14:30Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The AGENTS.md template of new-project (line 14) and the affected-tests skill (SKILL.md lines 19, 191 and 211) say that heavy jobs wait for one machine-wide lock, and that only one heavy job runs at a time on a machine. heavy-lock.mjs puts the lock at ~/.cache/<name>/heavy.lock, where <name> is the folder name of the main checkout. So the worktrees of one project share a lock, and two projects each hold their own: a full verify in each runs at the same time. HEAVY_LOCK_FILE sets a shared path, but no template sets it. Either the text or the default does not match what the owner wants. The code review of a repo that adopted the practice with update-project found this on 2026-12-13.
<!-- SECTION:DESCRIPTION:END -->
