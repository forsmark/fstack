---
id: TASK-33
title: No test stops an eval run during its hidden tests
status: In Progress
assignee:
  - '@worker-33'
created_date: '2026-12-16T10:51:24Z'
updated_date: '2026-12-17T08:27:44Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
evals/run.mjs stops the hidden tests of a run through an AbortSignal when SIGINT or SIGTERM reaches the harness, kills their process group, and records the run as invalid. Only the AbortSignal path of measureQuality has a test (evals/lib/quality.test.mjs). No test sends a signal to run.mjs while the hidden tests run and checks run.json and the test processes. The TASK-18 verifier checked it by hand with the fake claude on 2026-12-16.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A test sends SIGINT, and one sends SIGTERM, to evals/run.mjs while the hidden tests of a run run, with the fake claude.
- [ ] #2 Each test checks that run.json marks the run invalid, that no hidden-test process is left, and the exit code, 130 or 143.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").
<!-- SECTION:NOTES:END -->
