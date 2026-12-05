---
id: TASK-8
title: >-
  The bare-read scan takes calls that read no file, and readsIn throws outside
  every package
status: In Progress
assignee:
  - '@worker-8'
created_date: '2026-12-05T15:49:19Z'
updated_date: '2026-12-05T15:49:59Z'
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
- [ ] #1 A call such as window.open('docs/help') or router.open('x') in a test is no read for the guard, while fs and fs.promises calls, bare or through fs., fsp. or promises., still are
- [ ] #2 readsIn returns the reads of a file outside every package, with PROJECTS null and TESTS_RUN_FROM 'package', instead of throwing
- [ ] #3 The template tests cover both cases, and each template's fstack template line names its fingerprint
<!-- AC:END -->
