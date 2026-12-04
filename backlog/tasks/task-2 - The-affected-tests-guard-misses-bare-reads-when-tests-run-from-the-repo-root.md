---
id: TASK-2
title: The affected-tests guard misses bare reads when tests run from the repo root
status: In Progress
assignee:
  - '@worker-2'
created_date: '2026-12-04T17:42:54Z'
updated_date: '2026-12-04T17:48:15Z'
labels:
  - affected-tests
dependencies: []
ordinal: 2000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
`reads-across.mjs` starts a bare call such as `resolve('x')` in the package folder, because in a turbo workspace each package's runner runs there, and it follows only paths that climb with `..`. In a single-package repo whose runner runs from the repo root, such as Vitest with projects, server code that calls `resolve('src/client/public/icon.png')` reads the other project's file, and the guard does not see it. In that repo this hid a real gap: a change to the icon alone would have run only the client tests and skipped the server test that serves the icon. The repo now carries its own second guard in `scripts/verify/affected.test.mjs` and an EXTRA_TESTS entry. The comment in reads-across.mjs ("A bare call starts from the working directory, which is the package's folder in a test run") is wrong for such repos.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 In a repo whose test runner runs from the repository root, the guard reports a bare read of another package's file that no EXTRA_TESTS entry covers
- [x] #2 In a turbo workspace whose runners run in each package folder, the guard reports the same reads as today
- [ ] #3 The affected-tests skill tells a project how to say where its runner runs, if the guard needs to know
- [x] #4 The template tests cover a bare read from the repository root
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add TESTS_RUN_FROM ('package' default, or 'root') to the layout in affected.mjs.
2. In reads-across.mjs, start a bare call at the package folder or at the root by that setting, and read bare non-climbing paths too; fix the wrong comment.
3. Template tests: a bare read from the root is reported in 'root', and the same text reports nothing in 'package'; the setting holds a known value.
4. SKILL.md and the references (vitest, turborepo): how a project says where its runner runs.
5. new-project and update-project skills, and an audit check for an affected.mjs without TESTS_RUN_FROM, with its test.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: with TESTS_RUN_FROM = 'root', missingEntries on apps/api/src/icon.ts with readFileSync(resolve('apps/web/public/icon.png')) reports 'reads apps/web/public/icon.png, and no entry in EXTRA_TESTS runs it'; the template reads-across.mjs before this change returned no reads for that text. Test 'starts a bare read at the repository root when the runner runs there' passes (commit 8c0d4ab).

AC2: TESTS_RUN_FROM defaults to 'package'. In that mode a bare path that does not climb resolves inside the reader's own package, so it adds no report; every earlier guard test passes unchanged. readsIn before and after the change gave identical results on all 6 package and script-test files of the two local turbo workspaces that carry the templates (4 of them with reads).

AC4: affected.test.mjs gains five tests for bare reads from the root (report, entry passes, the ways a read is written and what is no read, resolve('.') as a climb to the root, an unknown setting refused) and one guard test that TESTS_RUN_FROM holds a known value. node --test on the templates copied into a fresh repo: 81 tests, 81 pass.
<!-- SECTION:NOTES:END -->
