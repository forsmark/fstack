---
id: DRAFT-2
title: The affected-tests templates need a package.json in each package folder
status: Draft
assignee: []
created_date: '2026-12-04T17:58:11Z'
labels:
  - affected-tests
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
runsWhenChanged fails when the reader's package has no manifest. A single-package repo whose Vitest projects live under src/client and src/server, like the repo behind TASK-2, has no such manifests, so it still needs its own changes to the templates. Reported by the worker of TASK-2.
<!-- SECTION:DESCRIPTION:END -->
