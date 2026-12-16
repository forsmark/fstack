---
id: DRAFT-22
title: No test stops an eval run during its hidden tests
status: Draft
assignee: []
created_date: '2026-12-16T10:51:24Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
evals/run.mjs stops the hidden tests of a run through an AbortSignal when SIGINT or SIGTERM reaches the harness, kills their process group, and records the run as invalid. Only the AbortSignal path of measureQuality has a test (evals/lib/quality.test.mjs). No test sends a signal to run.mjs while the hidden tests run and checks run.json and the test processes. The TASK-18 verifier checked it by hand with the fake claude on 2026-12-16.
<!-- SECTION:DESCRIPTION:END -->
