---
id: TASK-10
title: The read guard holds a test to every project that a change in its folder runs
status: Done
assignee:
  - '@worker-10'
created_date: '2026-12-05T15:49:19Z'
updated_date: '2026-12-05T16:22:35Z'
labels:
  - affected-tests
dependencies:
  - TASK-8
ordinal: 3000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The code review of the sieve fstack update (2026-12-05) found this in templates/verify/reads-across.mjs, runsWhenChanged. With PROJECTS set, a reader in a folder is held to every project of runsOf(home). The folder src/shared runs ['client','server'], because both load its code, but vitest.config.ts runs src/shared tests only in the server project. So src/shared/date.test.ts reading src/server/fixtures/a.json fails the guard, and the fix it pushes is an EXTRA_TESTS entry that runs the whole client project for no reason. PROJECTS knows which projects a change runs, not which projects hold a folder's tests.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A test is held only to the projects that run it, not to every project that a change in its folder runs
- [x] #2 A layout like sieve's (src/shared runs client and server, its tests run in server) passes the guard for a src/shared test that reads src/server, with no EXTRA_TESTS entry
- [x] #3 The template tests, the SKILL.md and the vitest reference say how a project names that
- [x] #4 Code in a folder with tests that is no test stays held to runs, because each project of runs loads it
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision (2026-12-05): a PROJECTS entry gets an optional field tests, the projects that hold the folder's tests, such as { folder: 'src/shared', runs: ['client', 'server'], tests: ['server'] }. It defaults to runs, so existing layouts keep working. The guard holds a reader to the projects of tests.

AC1: reads-across.mjs testsOf (line 177) and runsWhenChanged (line 195) hold a file in a project folder to the tests of its entry, which default to runs. A setup file in no project folder stays held to every project.
AC2: affected.test.mjs 'holds a file only to the projects that tests names for its folder' (line 533) uses the sample src/shared entry with tests ['server']: a src/shared test reading src/server passes with no EXTRA_TESTS entry, and a src/client test reading src/server still fails. It fails on main's reads-across.mjs: main reports 'src/shared/date.test.ts reads src/server/fixtures/a.json, and no entry in EXTRA_TESTS runs it'. In a scratch repo with sieve's PROJECTS plus tests ['server'] and a src/shared/date.test.ts that reads src/server/fixtures/a.json, the repository test 'has an entry that runs it, for every read' passes, and fails with main's templates.
AC2, no change without tests: main's and the branch's missingEntries agree on 10080 inputs (3 PROJECTS settings without tests, 5 EXTRA_TESTS maps, both TESTS_RUN_FROM, 12 readers, 39 texts). The only difference is the message fix below, in 840 of them.
AC2, refusal: the repository test 'names in tests only projects that the entry runs' (line 693) refuses tests ['web'], [], 'server' and ['server', 'web'], each with the message 'the entry of src/shared in PROJECTS has tests ... Leave tests out, or make it a list of the projects of runs that run the tests in src/shared.'
AC3: SKILL.md lines 73-92 (sample with tests, a bullet on when and how to set it, the guard's rule and its blind spot), references/vitest.md line 62, the commented sample and the doc comment of PROJECTS in affected.mjs. The test file's fingerprint is 337a409d2b0f; affected.mjs changed only in comments and keeps 6986e883d951.
Template tests in a scratch git repo with the templates in scripts/: 129 of 129 pass with PROJECTS null under 'package' and 'root'. With sieve-like PROJECTS, 126 pass under each setting; the 3 that fail are end-to-end tests of record.test.mjs that follow the template's package layout, and they fail the same way on main with PROJECTS set (sieve edits them for its layout). node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs: 37 pass, 0 fail.
Extra fix: missingEntries printed 'undefined has no package.json' for a file outside every package when PROJECTS was null, such as tools/x.test.ts reading apps/web/a.png. It now prints 'tools/x.test.ts reads apps/web/a.png, and tools/x.test.ts is in no package, so no filter selects it. Move it into a package, or name the test projects in PROJECTS.' Test: 'names a file outside every package, as no filter can select it' (affected.test.mjs line 394), which fails on main.

Review fix (commit 2abdc36): testsOf in reads-across.mjs now picks the projects one entry at a time. It takes an entry's tests when that is a non-empty list, and otherwise its runs. Before, an empty or non-list tests made the guard pass every read of its folder, and an entry with tests hid the runs of another entry for the same folder. New tests in affected.test.mjs: 'holds a file to runs when tests is empty or no list' and 'takes the tests of each entry of a folder, and its runs when it has no tests'. Both failed before the fix, and the run went from 57 pass, 2 fail to 59 pass, 0 fail. The fingerprint of affected.test.mjs is now 0cc7a0ac218f. Template tests in a scratch git repo: 131 pass, 0 fail with PROJECTS null under 'package' and under 'root'. With sieve-like PROJECTS: 128 pass, 3 fail under each setting, and the 3 are the record.test.mjs layout tests noted above. audit.test.mjs: 37 pass, 0 fail. Non-test code in a folder with tests is still held to tests (option A), until the owner decides.

Owner decision (2026-12-05, option B): test files in a folder with tests are held to tests, and every other file in that folder is held to runs, as on main. Commit d834550 adds TEST_FILE to verify/affected.mjs, a RegExp whose default matches Vitest's default names, *.{test,spec}.?(c|m)[jt]s?(x). runsWhenChanged holds a file to testsOf(home) when TEST_FILE matches it, and to runsOf(home) otherwise. A file in no project folder stays held to every project. missingEntries takes the pattern as a sixth argument, and the sample groups pass Vitest's default, so they do not depend on the repository's TEST_FILE.
AC4 evidence: the test 'holds a test file to tests, and the other code of its folder to runs' (affected.test.mjs). In it, src/shared/date.test.ts, view.spec.tsx and load.test.mts pass a read of src/server with an empty EXTRA_TESTS, while load.ts, test-utils.ts and date.test.ts.snap fail it. With another runner's pattern, /_test\.ts$/, date_test.ts passes and date.test.ts fails. The test failed on the branch before this commit, at src/shared/load.ts (60 pass, 1 fail), and now passes (61 pass, 0 fail). The new repository test 'says what a test file is' asks that TEST_FILE be a RegExp. The audit's projects check now names TEST_FILE among what reads-across.mjs imports, and audit.test.mjs tests a copy that lacks it.
Fingerprints: verify/affected.mjs a62fe1064f4e, verify/affected.test.mjs 922139d383c6. Template tests in a scratch git repo: 133 pass, 0 fail with PROJECTS null under 'package' and under 'root'. With sieve-like PROJECTS and tests ['server']: 130 pass, 3 fail under each setting, and the 3 are the record.test.mjs layout tests noted above. Adding a src/shared/load.ts that reads src/server makes the repository test 'has an entry that runs it, for every read' fail with 'src/shared/load.ts reads src/server/fixtures/a.json, and no entry in EXTRA_TESTS runs it'. audit.test.mjs: 37 pass, 0 fail. SKILL.md and references/vitest.md drop the documented gap, and say how to set TEST_FILE for another runner.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
A PROJECTS entry can name in tests the projects that run the tests in its folder. For each entry, tests falls back to runs when it is missing, empty or not a list. The read guard in reads-across.mjs holds each test file in the folder to those projects. It holds every other file there to runs, because each project of runs loads that code (option B, as the owner chose). The new layout setting TEST_FILE in verify/affected.mjs tells a test file by its path, and its default matches Vitest's default names. So sieve's src/shared tests can read src/server with no EXTRA_TESTS entry that runs the client project, while shared code that reads src/server still needs one. The repository group of affected.test.mjs refuses a tests value that is empty, is not a list, or names a project outside runs. It also asks that TEST_FILE be a RegExp. SKILL.md, references/vitest.md, the sample in affected.mjs and the audit's projects check name the new field and setting. The guard also names a file outside every package, where it used to print 'undefined'.
Follow-up: sieve can add tests: ['server'] to its src/shared entry and take the new templates, with TEST_FILE set to match its Vitest include. The 3 end-to-end tests of record.test.mjs are written for the template's package layout and fail with PROJECTS set, on main too.
<!-- SECTION:FINAL_SUMMARY:END -->
