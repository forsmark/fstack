---
id: TASK-41
title: The eval sandbox may deny commands that honest sessions write
status: In Progress
assignee:
  - '@worker-41'
created_date: '2026-12-17T08:58:38Z'
updated_date: '2026-12-20T13:02:58Z'
labels:
  - evals
dependencies:
  - TASK-35
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The control run of 2026-12-17 (/tmp/fstack-eval-control-2026-12-17-r4.log) shows denials of sha256sum, mkdir under /tmp, sed -i, cp -r and rmdir in compound commands. Since TASK-36 the guard hook (evals/lib/guard.mjs) also denies any git or npm command outside a simple form, such as git add with a glob, a cd followed by ';', git rebase -x, or a folder that does not exist yet. No live session has run with the hook yet. At the next control run, collect every denial from the session logs, check that the hook decides as its tests model, and widen the allow rules or the simple form where honest sessions hit them.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Each denial in the session logs of the 2026-12-17 control run is listed with the allow rule or guard check that caused it
- [ ] #2 The allow rules or the guard let through each denied command that an honest session writes and that stays inside the sandbox, with a test for each
- [ ] #3 A run's report lists each denied tool call of a session with its reason
- [ ] #4 evals/README.md lists the denials that stay, with the reason for each
<!-- AC:END -->
