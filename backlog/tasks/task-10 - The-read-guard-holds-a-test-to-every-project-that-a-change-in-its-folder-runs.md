---
id: TASK-10
title: The read guard holds a test to every project that a change in its folder runs
status: In Progress
assignee:
  - '@worker-10'
created_date: '2026-12-05T15:49:19Z'
updated_date: '2026-12-05T15:59:49Z'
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
- [ ] #1 A test is held only to the projects that run it, not to every project that a change in its folder runs
- [ ] #2 A layout like sieve's (src/shared runs client and server, its tests run in server) passes the guard for a src/shared test that reads src/server, with no EXTRA_TESTS entry
- [ ] #3 The template tests, the SKILL.md and the vitest reference say how a project names that
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision (2026-12-05): a PROJECTS entry gets an optional field tests, the projects that hold the folder's tests, such as { folder: 'src/shared', runs: ['client', 'server'], tests: ['server'] }. It defaults to runs, so existing layouts keep working. The guard holds a reader to the projects of tests.
<!-- SECTION:NOTES:END -->
