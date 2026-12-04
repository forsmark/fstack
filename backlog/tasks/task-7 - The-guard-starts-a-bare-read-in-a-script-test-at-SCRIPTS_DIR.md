---
id: TASK-7
title: The guard starts a bare read in a script test at SCRIPTS_DIR
status: In Progress
assignee:
  - '@worker-7'
created_date: '2026-12-04T17:58:11Z'
updated_date: '2026-12-04T19:29:53Z'
labels:
  - affected-tests
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In 'package' mode, reads-across.mjs starts a bare call in a script test at SCRIPTS_DIR, but node --test runs script tests from the repo root. So readFileSync('docs/changelog.md') in scripts/release.test.mjs resolves to scripts/docs/changelog.md. Found by the code review of TASK-2; kept as is so TASK-2 changed no package-mode result.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A bare read in a script test starts at the repository root, where node --test runs it, in both TESTS_RUN_FROM settings
- [ ] #2 Reads in package tests resolve as they do today
- [ ] #3 The template tests cover a bare read in a script test
<!-- AC:END -->
