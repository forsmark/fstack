---
id: DRAFT-3
title: The guard starts a bare read in a script test at SCRIPTS_DIR
status: Draft
assignee: []
created_date: '2026-12-04T17:58:11Z'
labels:
  - affected-tests
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In 'package' mode, reads-across.mjs starts a bare call in a script test at SCRIPTS_DIR, but node --test runs script tests from the repo root. So readFileSync('docs/changelog.md') in scripts/release.test.mjs resolves to scripts/docs/changelog.md. Found by the code review of TASK-2; kept as is so TASK-2 changed no package-mode result.
<!-- SECTION:DESCRIPTION:END -->
