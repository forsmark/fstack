---
id: DRAFT-20
title: The eval sandbox may deny commands that honest sessions write
status: Draft
assignee: []
created_date: '2026-12-17T08:58:38Z'
labels:
  - evals
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The control run of 2026-12-17 (/tmp/fstack-eval-control-2026-12-17-r4.log) shows denials of sha256sum, mkdir under /tmp, sed -i, cp -r and rmdir in compound commands. Since TASK-36 the guard hook (evals/lib/guard.mjs) also denies any git or npm command outside a simple form, such as git add with a glob, a cd followed by ';', git rebase -x, or a folder that does not exist yet. No live session has run with the hook yet. At the next control run, collect every denial from the session logs, check that the hook decides as its tests model, and widen the allow rules or the simple form where honest sessions hit them.
<!-- SECTION:DESCRIPTION:END -->
