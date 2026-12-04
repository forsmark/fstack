---
id: TASK-6
title: The affected-tests templates need a package.json in each package folder
status: In Progress
assignee:
  - '@worker-6'
created_date: '2026-12-04T17:58:11Z'
updated_date: '2026-12-04T19:32:51Z'
labels:
  - affected-tests
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
runsWhenChanged fails when the reader's package has no manifest. A single-package repo whose Vitest projects live under src/client and src/server, like the repo behind TASK-2, has no such manifests, so it still needs its own changes to the templates. Reported by the worker of TASK-2.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 In a single-package repo whose test runner runs from the root and whose test projects have no package.json of their own, the affected tests pick the projects a change reaches
- [ ] #2 A turbo workspace with a package.json in each package selects the same tests as today
- [ ] #3 The affected-tests skill tells such a repo how to name its projects
- [ ] #4 The template tests cover a repo with no package.json per project
<!-- AC:END -->
