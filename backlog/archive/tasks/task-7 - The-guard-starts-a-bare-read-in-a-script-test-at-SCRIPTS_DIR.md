---
id: TASK-7
title: The guard starts a bare read in a script test at SCRIPTS_DIR
status: Done
assignee:
  - '@worker-7'
created_date: '2026-12-04T17:58:11Z'
updated_date: '2026-12-04T19:31:22Z'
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
- [x] #1 A bare read in a script test starts at the repository root, where node --test runs it, in both TESTS_RUN_FROM settings
- [x] #2 Reads in package tests resolve as they do today
- [x] #3 The template tests cover a bare read in a script test
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: workingFolder in reads-across.mjs returns the root for a home of SCRIPTS_DIR in both modes. The new test 'starts a bare read in a script test at the repository root, in both settings' (affected.test.mjs) runs in both modes: readFileSync('docs/changelog.md') in scripts/release.test.mjs reads docs/changelog.md, resolve('../docs/a.md') leaves the repo. It fails with main's reads-across.mjs (33 pass, 1 fail) and passes with the fix. Scratch repo with the templates in scripts/: node --test "scripts/**/*.test.mjs" 97/97 pass with TESTS_RUN_FROM 'package' and 97/97 with 'root'.

AC2: a scratch script compared main's readsIn with this branch's over 5 package files x 28 read texts x both modes: 280 inputs, 0 differ. Only script-test inputs differ (package mode: docs/changelog.md now seen, resolve('../x') no longer reads 'x').

AC3: affected.test.mjs gains the test above; it covers a bare read, a read of the script folder itself, a bare climb, a climb from the file's folder and readdirSync('.') for a script test, in both settings. node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs: 23/23 pass.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
In 'package' mode the guard started a bare call in a script test at SCRIPTS_DIR, though node --test runs script tests from the repository root. workingFolder in reads-across.mjs now starts a home of SCRIPTS_DIR at the root in both TESTS_RUN_FROM settings; package reads are unchanged (280 package inputs compared with main, 0 differ). Comments in reads-across.mjs and the scope rules in the affected-tests SKILL.md say so. A new test in affected.test.mjs covers it in both settings. Template tests pass in a scratch repo in both settings (97/97), audit tests 23/23. Risk: a project whose script tests already do bare reads outside scripts/ in package mode now sees guard failures for reads it missed before; that is the intended fix. No plugin version bump (left to the orchestrator).
<!-- SECTION:FINAL_SUMMARY:END -->
