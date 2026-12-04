---
id: TASK-1
title: The update-project audit reports an edited record.test.mjs as old
status: In Progress
assignee:
  - '@worker-1'
created_date: '2026-12-04T17:42:54Z'
updated_date: '2026-12-04T17:46:52Z'
labels:
  - update-project
  - affected-tests
dependencies: []
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The audit compares `scripts/verify/record.test.mjs` byte for byte with the affected-tests template and calls any difference `old`, "an older or an edited copy". But the template's end-to-end test writes `packages/core/src/index.js` and asserts turbo's `--filter=...[<commit>]` syntax, and its own comment tells a project whose `testFiltered` passes no filters to change those checks. So every repo that is not a turbo workspace with `packages/` must edit the file, and the audit then shows a gap that is none. A full update of a single-package repo (one pnpm package, two Vitest projects) ended with "Parts with gaps: affected-tests" from this line alone, after the verifier judged each edit needed by the layout.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A repo whose record.test.mjs differs from the template only where its layout and its testFiltered require shows no `old` line for that file
- [ ] #2 A record.test.mjs that is older than the template still shows as `old`
- [ ] #3 The tests of the audit cover both cases
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Give the record.test.mjs template a fingerprint line: 'fstack template <12 hex>', a hash of its code without formatting, with the fingerprint left out.
2. audit.mjs: for a template that carries a fingerprint line, a copy that names the same fingerprint is ok (edited for the layout); one with another or no fingerprint is old. Compare the rest as before, with the fingerprint line left out.
3. audit.test.mjs: a test that the template's fingerprint is current; a layout-edited copy with the line is ok; an older copy (old fingerprint, or none) is old.
4. Skill text: affected-tests (set up: edit the e2e test for the layout, keep the line; merging a newer template takes its line), update-project (the old line and the merge), new-project (copy as is).
<!-- SECTION:PLAN:END -->
