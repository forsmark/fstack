---
id: TASK-1
title: The update-project audit reports an edited record.test.mjs as old
status: Done
assignee:
  - '@worker-1'
created_date: '2026-12-04T17:42:54Z'
updated_date: '2026-12-04T17:53:57Z'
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
- [x] #1 A repo whose record.test.mjs differs from the template only where its layout and its testFiltered require shows no `old` line for that file
- [x] #2 A record.test.mjs that is older than the template still shows as `old`
- [x] #3 The tests of the audit cover both cases
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Give the record.test.mjs template a fingerprint line: 'fstack template <12 hex>', a hash of its code without formatting, with the fingerprint left out.
2. audit.mjs: for a template that carries a fingerprint line, a copy that names the same fingerprint is ok (edited for the layout); one with another or no fingerprint is old. Compare the rest as before, with the fingerprint line left out.
3. audit.test.mjs: a test that the template's fingerprint is current; a layout-edited copy with the line is ok; an older copy (old fingerprint, or none) is old.
4. Skill text: affected-tests (set up: edit the e2e test for the layout, keep the line; merging a newer template takes its line), update-project (the old line and the merge), new-project (copy as is).
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: audit.test.mjs 'a record.test.mjs changed only for the layout is not old' edits the template copy for a single-package repo (packages/core -> src/core, the subfolder cwd, both --filter checks replaced by a vitest command check) and asserts state ok and 'No gaps'. node --test audit.test.mjs: 20 pass, 0 fail.

AC2: test 'an older record.test.mjs is old, also when it is changed for the layout': a layout-edited copy that names another template line (0123456789ab) and lacks a newer test is old; a copy without the line and with older test text is old, and the format shows 'Parts with gaps: affected-tests'. The test 'each template with an fstack template line names its own fingerprint' fails when the template changes without a new line: checked by changing one test name in the template, which failed with actual 0cb4063efc34, expected 285227fca1fc.

AC3: both cases are tests in plugins/fstack/skills/update-project/scripts/audit.test.mjs (20 pass). The template's own tests still pass in a scratch project copy: node --test 'scripts/**/*.test.mjs', 75 pass, 0 fail.

Review fixes (commit c21293e): (1) a copy that names the template's line is old when it lacks one of the template's describe/it/test titles, and the detail names them; test 'a record.test.mjs with the template line but without one of its tests is old'. (2) the audit compares the copy's line with fingerprint(template), not the template's written line. (3) fingerprint leaves out whole-line comments (withoutComments), so a comment fix keeps it; tested with two comment edits and an edit of the line itself; template line is now b135865eb9aa. (4) FINGERPRINT reads only a comment line, with a word boundary; test 'the fstack template line is a comment line of its own'. (5) the older-copy test asserts each edit changed the text. node --test audit.test.mjs: 22 pass, 0 fail; template suite in a scratch copy: 75 pass, 0 fail.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The record.test.mjs template now carries an 'fstack template <fingerprint>' line in its top comment: a 12-hex sha256 of its code without formatting, with the fingerprint left out. audit.mjs (templateCheck, fingerprint, fingerprintIn) calls a copy that names the template's fingerprint ok ('follows template X, with the project's layout'), and a copy that names another or none old. Other templates compare as before. A test in audit.test.mjs fails when the template changes and its line does not, and names the new fingerprint. Skill text: affected-tests (setup step 4, merging a newer template, README), update-project (the old/differs fix), new-project (step 12, the first change keeps the line).

Risk: a repo whose copy predates this change has no line, so it still reads old until its next update merges the template, the line included. Follow-up: verify.mjs and affected.test.mjs are edited by design too and read 'differs', which also counts as a gap; the same line could make them ok.
<!-- SECTION:FINAL_SUMMARY:END -->
