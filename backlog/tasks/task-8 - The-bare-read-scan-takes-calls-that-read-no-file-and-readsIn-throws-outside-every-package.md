---
id: TASK-8
title: >-
  The bare-read scan takes calls that read no file, and readsIn throws outside
  every package
status: Done
assignee:
  - '@worker-8'
created_date: '2026-12-05T15:49:19Z'
updated_date: '2026-12-05T15:52:28Z'
labels:
  - affected-tests
dependencies: []
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The code review of the sieve fstack update (2026-12-05) found two faults in templates/verify/reads-across.mjs. 1. BARE_READ treats any open(, stat( or access( call with a quoted path as a file read, whatever object it is called on: 'window.open("docs/help")' or 'router.open("e2e/x")' in a client test becomes a read, and the guard then fails with 'reads docs/help, and no entry in EXTRA_TESTS runs it'. 2. Pre-existing: readsIn('tools/x.test.ts', "readFileSync('a.json')", 'package', null) throws 'The "path" argument must be of type string. Received undefined', because homeOf returns undefined for a file outside every package and workingFolder passes it to join.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A call such as window.open('docs/help') or router.open('x') in a test is no read for the guard, while fs and fs.promises calls, bare or through fs., fsp. or promises., still are
- [x] #2 readsIn returns the reads of a file outside every package, with PROJECTS null and TESTS_RUN_FROM 'package', instead of throwing
- [x] #3 The template tests cover both cases, and each template's fstack template line names its fingerprint
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: CALL in templates/verify/reads-across.mjs:36 counts a call only when it is bare or made on fs, fsp, promises, fs.promises or path (path keeps path.resolve, which an existing test reads). The new test 'takes a call on another object, such as window.open, for no read' (affected.test.mjs:293) shows window.open('docs/help'), router.open('x'), dialog.open, this.stat, page.access and client.readFile give no read, and open, fs.open, fsp.open, promises.open, fs.promises.open and fs.readFileSync still read docs/help. Bare open( stays a read: fs/promises exports open, and a false read fails loudly where a missed read lets a test go stale. A scratch script compared main's readsIn with this branch's over 1472 inputs (4 files x 23 calls x 8 paths x both modes): 140 differ, all of them window.open, router.open, this.stat or x.readFile.

AC2: workingFolder (reads-across.mjs:107) starts a file with no home at the root. The new test 'starts a bare read of a file outside every package at the repository root' (affected.test.mjs:355) shows readsIn('tools/x.test.ts', "readFileSync('a.json')", mode, null) returns { reads: ['a.json'], climbsToRoot: false } in both modes.

AC3: Both new tests fail with main's reads-across.mjs in a scratch repo (53 tests, 2 fail: the TypeError and [ 'docs/help' ] for []). With the fix, node --test 'scripts/**/*.test.mjs' in scratch repos with the templates in scripts/: 117/117 pass with TESTS_RUN_FROM 'package' and 117/117 with 'root'. affected.test.mjs names fingerprint a8d9c9584173; node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs: 37/37 pass. SKILL.md Limits names the objects a read is made on.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The guard's bare-read scan took any open(, stat( or access( call for a file read, so window.open('docs/help') in a client test failed the guard. CALL in reads-across.mjs now counts a call only when it is bare or made on fs, fsp, promises, fs.promises or path; a bare open( stays a read. readsIn threw for a file outside every package with PROJECTS null; workingFolder now starts such a file at the root. Two new tests in affected.test.mjs cover both cases and fail on main's code; the fingerprint line is a8d9c9584173. SKILL.md Limits names the objects that a read is made on. Template tests pass in scratch repos in both TESTS_RUN_FROM settings (117/117 each), audit tests 37/37. Risk: a read through another name for fs, such as fsPromises.readFile, is no longer seen. Follow-up: missingEntries for a file outside every package with PROJECTS null names its home as 'undefined' in its message (the repo scan does not reach such files today). No plugin version bump (left to the orchestrator).
<!-- SECTION:FINAL_SUMMARY:END -->
