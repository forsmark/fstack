---
id: TASK-2
title: The affected-tests guard misses bare reads when tests run from the repo root
status: In Progress
assignee:
  - '@worker-2'
created_date: '2026-12-04T17:42:54Z'
updated_date: '2026-12-04T17:45:11Z'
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
- [ ] #1 In a repo whose test runner runs from the repository root, the guard reports a bare read of another package's file that no EXTRA_TESTS entry covers
- [ ] #2 In a turbo workspace whose runners run in each package folder, the guard reports the same reads as today
- [ ] #3 The affected-tests skill tells a project how to say where its runner runs, if the guard needs to know
- [ ] #4 The template tests cover a bare read from the repository root
<!-- AC:END -->
