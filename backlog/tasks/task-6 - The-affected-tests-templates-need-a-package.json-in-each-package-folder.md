---
id: TASK-6
title: The affected-tests templates need a package.json in each package folder
status: In Progress
assignee:
  - '@worker-6'
created_date: '2026-12-04T17:58:11Z'
updated_date: '2026-12-04T19:32:56Z'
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

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add PROJECTS to verify/affected.mjs, next to TESTS_RUN_FROM: null in a workspace; otherwise a list of { folder, runs } that maps each project folder to the runner's project names a change there runs. With PROJECTS set it replaces PACKAGE, and scopeOf names the projects to run instead of a turbo filter.
2. Use it in verify.mjs (the list wording; the commands pass the project names to testFiltered), reads-across.mjs (home folder, runsWhenChanged) and the guard in affected.test.mjs (no manifests needed). A package folder without package.json in a workspace gets a guard message instead of a TypeError.
3. Tests: sample PROJECTS in affected.test.mjs for scope, rules and guard; an end-to-end test in record.test.mjs with PROJECTS set; new fstack template line.
4. Docs: affected-tests SKILL.md and references/vitest.md; new-project and update-project SKILL.md; audit.mjs check that affected.mjs has PROJECTS, with a test.
5. Check in a scratch repo with TESTS_RUN_FROM at package and root, and in a sieve-like single-package repo.
<!-- SECTION:PLAN:END -->
