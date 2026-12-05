---
id: TASK-8
title: >-
  The bare-read scan takes calls that read no file, and readsIn throws outside
  every package
status: Done
assignee:
  - '@worker-8'
created_date: '2026-12-05T15:49:19Z'
updated_date: '2026-12-05T15:57:13Z'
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

Re-check fix (verifier round 1): the first CALL lost reads that main found, such as require('fs').readFileSync, (await import('fs')).readFileSync, fs on its own line, fs.default., fs?., path.posix.resolve, this.fs., nodeFs., fsPromises., _fs. and fse.. CALL (reads-across.mjs:43) now counts a call that is bare, made on the result of a call, or made on fs, fsp, path, promises or a name that starts or ends with fs. A default., promises., posix. or win32. segment may follow, and the dot may be ?. or start a new line. The new test 'sees a call made on fs or path under any name, or on the result of a call' (affected.test.mjs:315) covers 22 forms. The test at affected.test.mjs:293 adds window on its own line, window?.open and Promise.resolve as no reads, and shows window.open('../../web/help') in apps/api/src/a.test.ts still reads apps/web/help from the file's folder. Comparison of main's readsIn with this branch's: 3240 inputs (4 files x 45 calls x 9 paths x both modes). 0 differ on a call of fs or path, and 380 differ on a call on another object. On main's reads-across.mjs the template tests give 54 tests and 2 failures, the two new criterion tests. With the fix: 118/118 pass with TESTS_RUN_FROM 'package', 118/118 with 'root'. Fingerprint a338e69c86ce; audit.test.mjs 37/37. SKILL.md Limits (lines 146-147) names the fs and path names the guard knows. It says a call on another object counts only a path that climbs, from the file's own folder, and that nodePath.resolve and vol.readFileSync stay unseen unless they climb.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The guard's bare-read scan took any open(, stat( or access( call for a file read, so window.open('docs/help') in a client test failed the guard. CALL in reads-across.mjs now counts a call only when it is bare, made on the result of a call such as require('fs'), or made on fs or path under a name the guard knows: fs, fsp, path, promises, or a name that starts or ends with fs, with optional default., promises., posix. or win32. segments. A bare open( stays a read. A call on any other object counts only a path that climbs with .., from the file's own folder. readsIn threw for a file outside every package with PROJECTS null. workingFolder now starts such a file at the root. Tests in affected.test.mjs cover both cases; the fingerprint line is a338e69c86ce. SKILL.md Limits says what counts as a read. Template tests pass in scratch repos in both TESTS_RUN_FROM settings (118/118 each), audit tests 37/37. Against main, 3240 inputs show 0 differences on calls of fs or path. Risk: fs or path under a name the guard does not know, such as nodePath.resolve or vol.readFileSync, is no longer seen unless it climbs. Follow-up: missingEntries for a file outside every package with PROJECTS null names its home as 'undefined' in its message; the repo scan does not reach such files today. No plugin version bump (left to the orchestrator).
<!-- SECTION:FINAL_SUMMARY:END -->
