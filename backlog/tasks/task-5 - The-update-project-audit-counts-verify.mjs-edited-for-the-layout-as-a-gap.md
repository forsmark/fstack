---
id: TASK-5
title: The update-project audit counts verify.mjs edited for the layout as a gap
status: In Progress
assignee:
  - '@worker-5'
created_date: '2026-12-04T17:58:11Z'
updated_date: '2026-12-04T19:55:20Z'
labels:
  - update-project
  - affected-tests
dependencies:
  - TASK-6
  - TASK-7
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A single-package repo must edit CONFIG in scripts/verify.mjs and the layout in scripts/verify/affected.mjs. The audit calls those files `differs`, and audit.mjs counts `differs` as a gap (GAPS = missing, old, differs), so such a repo still ends with 'Parts with gaps: affected-tests' after TASK-1. Found by the verifier of TASK-1. One idea: give these files the same `fstack template` line as record.test.mjs.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A repo whose scripts/verify.mjs, verify/affected.mjs and verify/affected.test.mjs differ from the templates only where its layout requires shows no gap for them in the audit
- [ ] #2 A copy of one of those files that is older than the template still shows as a gap
- [ ] #3 The tests of the audit cover both cases
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Give verify.mjs, verify/affected.mjs and verify/affected.test.mjs an fstack template line, as record.test.mjs has, with the note to keep it.
2. In audit.mjs, guard each template with a line by content: a test file must hold the template's test titles, a module must declare each top-level name and import each local name the template does. Drop the differs branch of EDITED_BY_DESIGN, which the lines replace.
3. Tests in audit.test.mjs: each template's line equals its fingerprint, for all four; a single-package projects-layout copy shows no gap; an older copy of each file (no line, an older line, a missing name or test) is old.
4. Update the text of affected-tests SKILL.md/README.md, update-project SKILL.md and new-project SKILL.md.
5. Check: audit tests; templates in a scratch repo pass node --test with TESTS_RUN_FROM package and root; audit of a scratch single-package projects repo shows no gap.
<!-- SECTION:PLAN:END -->
