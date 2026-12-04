---
id: TASK-6
title: The affected-tests templates need a package.json in each package folder
status: Done
assignee:
  - '@worker-6'
created_date: '2026-12-04T17:58:11Z'
updated_date: '2026-12-04T19:53:54Z'
labels:
  - affected-tests
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
runsWhenChanged fails when the reader's package has no manifest. A single-package repo whose Vitest projects live under src/client and src/server, like the repo behind TASK-2, has no such manifests, so it still needs its own changes to the templates. Reported by the worker of TASK-2.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 In a single-package repo whose test runner runs from the root and whose test projects have no package.json of their own, the affected tests pick the projects a change reaches
- [x] #2 A turbo workspace with a package.json in each package selects the same tests as today
- [x] #3 The affected-tests skill tells such a repo how to name its projects
- [x] #4 The template tests cover a repo with no package.json per project
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add PROJECTS to verify/affected.mjs, next to TESTS_RUN_FROM: null in a workspace; otherwise a list of { folder, runs } that maps each project folder to the runner's project names a change there runs. With PROJECTS set it replaces PACKAGE, and scopeOf names the projects to run instead of a turbo filter.
2. Use it in verify.mjs (the list wording; the commands pass the project names to testFiltered), reads-across.mjs (home folder, runsWhenChanged) and the guard in affected.test.mjs (no manifests needed). A package folder without package.json in a workspace gets a guard message instead of a TypeError.
3. Tests: sample PROJECTS in affected.test.mjs for scope, rules and guard; an end-to-end test in record.test.mjs with PROJECTS set; new fstack template line.
4. Docs: affected-tests SKILL.md and references/vitest.md; new-project and update-project SKILL.md; audit.mjs check that affected.mjs has PROJECTS, with a test.
5. Check in a scratch repo with TESTS_RUN_FROM at package and root, and in a sieve-like single-package repo.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: in a scratch single-package repo with Vitest 5.1.0 projects client and server (no package.json under src/client, src/server or src/shared), TESTS_RUN_FROM 'root', PROJECTS set and testFiltered passing --project=<name>: a change to src/client/a.js listed 'the projects client' and ran 'pnpm vitest run --project=client' (1 test file); a change to src/shared/util.js ran '--project=client --project=server' (3 files); a change to src/client/public/icon.txt added server from EXTRA_TESTS. The guard found server/og.test.js reading src/client/public/icon.txt until the EXTRA_TESTS entry was added. The same repo on main's templates fails the guard with 'TypeError: Cannot destructure property name of manifests.find(...)'.

AC2: a scratch turbo-style workspace (packages/core, apps/web, apps/api, each with package.json, one EXTRA_TESTS entry) gives the same 'verify --affected --list' output on main's templates and on this branch, for a mixed change (package, docs, scripts, turbo.json) and for a change in one package with an EXTRA_TESTS read (pnpm turbo run test '--filter=...[X]' --filter=@acme/api). The guard passes in both. The workspace sample tests in affected.test.mjs and the packages/core end-to-end tests in record.test.mjs are unchanged and pass.

AC3: affected-tests SKILL.md has the section 'Test projects without a package.json' with a PROJECTS example, a Scope rules bullet and step 4 of 'Set up a project'; references/vitest.md has 'Projects without a package.json' with testAll and testFiltered for --project, and Vitest's default project name (test.name, then package.json name, then the folder name, read in resolveProjectName of Vitest 5.1.0). new-project and update-project SKILL.md name PROJECTS; the audit reports a 'projects' line.

AC4: affected.test.mjs has two groups on a sample of projects with no manifests (scope and rules; the guard with manifests null), and a test that a workspace package folder with no package.json gets a guard message instead of a TypeError. record.test.mjs has an end-to-end test that sets PROJECTS in its scratch copy and checks the list and the command. Templates copied into a scratch repo's scripts/: node --test "scripts/**/*.test.mjs" passes 111 of 111 with TESTS_RUN_FROM 'package' and with 'root'. node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs passes 24 of 24. fstack template line is ece158108c0b.

After merging main (TASK-7, no conflicts): the sample-workspace groups in affected.test.mjs pass null for PROJECTS instead of skipping, and the projects end-to-end test in record.test.mjs replaces a PROJECTS list as well as null; fstack template line c5d0de30631e. Checks: templates in a scratch repo pass 112 of 112 with TESTS_RUN_FROM 'package' and with 'root'; audit.test.mjs passes 24 of 24. In a projects-layout scratch repo (Vitest projects client and server, PROJECTS set, TESTS_RUN_FROM 'root'), affected.test.mjs passes 48 of 48 unedited with no skips; after the usual layout edits to the three packages/core end-to-end tests the whole suite passes 112 of 112 with the projects end-to-end test running; the audit reads record.test.mjs as ok; a change to src/shared ran pnpm vitest run --project=client --project=server.

Review fixes (cf179f9): the projects end-to-end test picks the test command's line (passes with CONFIG.checks [['pnpm','run','lint']]; the previous version failed there), deletes only branches that exist, accepts null with a comment or a one-line list, and fails with a message when it cannot replace PROJECTS. The guard counts a read of a deeper project folder (src/client/legacy from src/client) as a read across, and with PROJECTS set scans the code in no project folder and holds its reads to every project. The repo guard asks for a non-empty runs in each PROJECTS entry and names the folder. The audit's projects line asks for PROJECTS, packageOf and runsOf and names what is missing. verify says 'outside the project folders'. SKILL.md and vitest.md tell how to check each name with vitest list --project=<name> (exit 1 on a wrong name, checked with Vitest 5.1.0). fstack template line 115051b5e661. Checks: templates in a scratch repo pass 115 of 115 with TESTS_RUN_FROM 'package' and 'root'; audit.test.mjs 25 of 25; a projects-layout repo with a lint check and test/setup.js as setupFiles: the guard reported the setup file's read of src/server/fixtures until an entry ran client too, affected.test.mjs 51 of 51 unedited, the whole suite 115 of 115 after the usual layout edits, and a real affected run ran pnpm run lint, then vitest.

Last fixes: the projects end-to-end test's PROJECTS pattern stops at the next export and allows an indented ]; and the test asserts the copy still holds export const NO_TESTS (with the old pattern and an indented ]; it now fails on that assertion; with the new one it passes). SKILL.md Limits names the downward read into a nested PROJECTS folder that the guard cannot see. fstack template line 00e07ba8f315. Checks: templates in a scratch repo pass 115 of 115 with TESTS_RUN_FROM 'package' and 'root'; audit.test.mjs 25 of 25.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added PROJECTS to verify/affected.mjs, next to TESTS_RUN_FROM. Null in a workspace, where nothing changes. In a repo whose test projects have no package.json, it lists each project folder and the projects a change there runs; it then takes the place of PACKAGE, scopeOf names the projects, verify passes the names to CONFIG.testFiltered (such as vitest --project=<name>), and the guard reads the projects in place of manifests. A workspace package folder with no package.json now gets a guard message in place of a TypeError. Docs: affected-tests SKILL.md and references/vitest.md; new-project and update-project SKILL.md; the audit reports a 'projects' line when affected.mjs lacks PROJECTS. record.test.mjs has a new end-to-end test, a test that accepts 'no project', and the fstack template line ece158108c0b.

Follow-up: a projects repo still edits the three packages/core end-to-end tests in record.test.mjs for its layout, as for any layout change. The affected-tests README does not mention PROJECTS. The plugin version is not bumped.
<!-- SECTION:FINAL_SUMMARY:END -->
