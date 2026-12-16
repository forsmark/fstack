---
id: DRAFT-20
title: heavy-lock exits 1 with no message when a signal ends the job
status: Draft
assignee: []
created_date: '2026-12-16T10:51:24Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
plugins/fstack/skills/affected-tests/templates/heavy-lock.mjs returns `status ?? 1` for the job, also in runUnlocked. When a signal ends the job, spawnSync gives status null and the signal, so heavy-lock exits 1 and prints nothing. A caller cannot tell a killed job from one that failed. TASK-22 fixed the same gap for a job that cannot start, and its worker reported this one on 2026-12-16.
<!-- SECTION:DESCRIPTION:END -->
