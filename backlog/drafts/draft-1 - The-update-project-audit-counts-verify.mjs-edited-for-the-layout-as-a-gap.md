---
id: DRAFT-1
title: The update-project audit counts verify.mjs edited for the layout as a gap
status: Draft
assignee: []
created_date: '2026-12-04T17:58:11Z'
labels:
  - update-project
  - affected-tests
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A single-package repo must edit CONFIG in scripts/verify.mjs and the layout in scripts/verify/affected.mjs. The audit calls those files `differs`, and audit.mjs counts `differs` as a gap (GAPS = missing, old, differs), so such a repo still ends with 'Parts with gaps: affected-tests' after TASK-1. Found by the verifier of TASK-1. One idea: give these files the same `fstack template` line as record.test.mjs.
<!-- SECTION:DESCRIPTION:END -->
