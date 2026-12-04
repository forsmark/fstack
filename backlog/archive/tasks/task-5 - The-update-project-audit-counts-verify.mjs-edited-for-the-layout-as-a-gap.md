---
id: TASK-5
title: The update-project audit counts verify.mjs edited for the layout as a gap
status: Done
assignee:
  - '@worker-5'
created_date: '2026-12-04T17:58:11Z'
updated_date: '2026-12-04T20:07:47Z'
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
- [x] #1 A repo whose scripts/verify.mjs, verify/affected.mjs and verify/affected.test.mjs differ from the templates only where its layout requires shows no gap for them in the audit
- [x] #2 A copy of one of those files that is older than the template still shows as a gap
- [x] #3 The tests of the audit cover both cases
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Give verify.mjs, verify/affected.mjs and verify/affected.test.mjs an fstack template line, as record.test.mjs has, with the note to keep it.
2. In audit.mjs, guard each template with a line by content: a test file must hold the template's test titles, a module must declare each top-level name and import each local name the template does. Drop the differs branch of EDITED_BY_DESIGN, which the lines replace.
3. Tests in audit.test.mjs: each template's line equals its fingerprint, for all four; a single-package projects-layout copy shows no gap; an older copy of each file (no line, an older line, a missing name or test) is old.
4. Update the text of affected-tests SKILL.md/README.md, update-project SKILL.md and new-project SKILL.md.
5. Check: audit tests; templates in a scratch repo pass node --test with TESTS_RUN_FROM package and root; audit of a scratch single-package projects repo shows no gap.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: a scratch single-package repo built from the templates with CONFIG edited (lint step, testAll and testFiltered for Vitest --project), TESTS_RUN_FROM 'root', PROJECTS set to src/client and src/server, and the record.test.mjs end-to-end tests edited for that layout: the audit CLI shows ok for all four files ('follows template <line>, with the project's layout') and no gap in Affected tests; node --test "scripts/**/*.test.mjs" there passes 115/115.

AC2: in that repo, the copies from main (before the line) show 'old ... has no fstack template line'; copies with the line but without the PROJECTS import (verify.mjs), without READS_THE_WHOLE_REPO (affected.mjs) or without one test (affected.test.mjs) show 'old ... lacks its names/tests'.

AC3: audit.test.mjs covers both: 'copies changed only for a single-package layout with test projects have no gap', and 'an older <file> is old, also when it is changed for the layout' for each of the three files (missing name or test, older line, no line). The fingerprint test now requires the line in all four templates. node --test audit.test.mjs: 30/30 pass. The unedited templates in a scratch repo pass node --test with TESTS_RUN_FROM 'package' (115/115) and 'root' (115/115).

Review fixes: a tokenizer (comments, strings, template literals, regex) replaces the regexes in withoutComments, moduleNames and testTitles. A '/* x */ code' line keeps its code; a top-level name counts after an indent or a comment; 'import d, { a }' and names after a comment in the braces count; it.skip/test.todo/describe.only titles count. withoutFormatting takes a double-quoted string without a quote in it as single-quoted, and 'return (a);' as 'return a;'. Checked: every template formatted with Prettier 3.10.1 defaults reads ok (heavy-lock.mjs and heavy-lock.test.mjs read old before). The ok detail says 'with the project's edits'. update-project SKILL.md and affected-tests README say that for verify.mjs and verify/affected.mjs the audit reads the line and the names, not function bodies. The template lines are unchanged. audit.test.mjs passes 37/37; the templates in a scratch repo pass 115/115 with TESTS_RUN_FROM 'package' and 'root'.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
verify.mjs, verify/affected.mjs and verify/affected.test.mjs now carry an fstack template line, as record.test.mjs does. The audit compares a copy of each templated file by that line and by its content: a test file must hold the template's test titles, a module the names the template declares at the top level and imports from its own modules. So a copy changed only for CONFIG and the layout is ok, and an older copy (another line, no line, a missing test or name) is old. The differs state for these files is gone. The skill text of affected-tests, update-project and new-project says which four files carry the line. Risk: an existing repo whose copies predate the line now reads old rather than differs, which is right, as update-project then merges the templates. Follow-up: none required; the plugin version is left for the orchestrator.
<!-- SECTION:FINAL_SUMMARY:END -->
