---
id: DRAFT-13
title: Nothing runs the config guard from the base before a merge by itself
status: Draft
assignee: []
created_date: '2026-12-07T12:48:42Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-14 adds a protected-config check to the affected-tests templates. A branch can edit its own scripts/verify.mjs so that its verify passes. Only the command `node scripts/verify/protected-configs.mjs --branch <branch>`, run from the main checkout, catches that, and AGENTS.md tells the merging session to run it before each `git merge`. A merging session that forgets it trusts the branch. A merge script in the practice that always runs the command would close that gap. Reported as follow-up by the TASK-14 worker on 2026-12-07.
<!-- SECTION:DESCRIPTION:END -->
