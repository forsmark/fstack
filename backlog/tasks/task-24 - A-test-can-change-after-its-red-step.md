---
id: TASK-24
title: A test can change after its red step
status: In Progress
assignee:
  - '@worker-24'
created_date: '2026-12-16T10:03:05Z'
updated_date: '2026-12-17T08:30:19Z'
labels:
  - practice
dependencies: []
references:
  - plugins/spec-checks/skills/practice/references/apply.md
  - plugins/fstack/skills/affected-tests/SKILL.md
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The spec-checks apply practice builds each scenario in three steps: its test, the test going red, then the code (plugins/spec-checks/skills/practice/references/apply.md). The verifier's break list breaks the code and sees each test go red. Nothing stops an agent from changing a test after its red step, such as its expected value, so that the test matches wrong code. Such a test still goes red on a break, so the break list does not catch it. The owner asked on 2026-12-16: "can we make so that the implementation process freezes the upfront tests, such that an ai agent doesn't make tests pass by changing the test rather than fixing the code?" The protected-configs check of affected-tests already refuses a changed lint or TypeScript config, with a hash that the owner approves as the override.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The apply practice has the agent commit each scenario's test with its stub code at the red step, and that commit freezes the test
- [ ] #2 The affected verify fails when a branch changes a frozen test, unless the owner approved the change, and its output names the test
- [ ] #3 The verifier sees each test on the break list go red at the commit that froze it
- [ ] #4 new-project sets the check up, and the update-project audit reports a repo that lacks it
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Design, decided before the build:

1. The red commit marks itself with a git trailer, one for each test file it froze: `Red-step: <path from the root>`, in the trailer block at the end of the message. The commit holds the test and the stub code that lets it run to its assertion. Nothing else freezes a test, so a freeze is never an accident. A trailer that names a file the commit does not change fails verify, so a typo cannot leave a test open unseen.
2. What is frozen: the lines that the red commit added or changed in the named file, against its parent. Not the whole file: the practice lets a later red step change an older test of the same file ("change the test that its entry names"), and lines from before the red step are not that scenario's. A later scenario that only adds lines, anywhere in the file, needs no approval.
3. What counts as a change: a frozen line that a later commit or the working tree changes or removes, whitespace too, read from `git diff -U0 --no-renames <red commit> -- <file>`: a removed line of the red commit's version that the red commit added. A deleted or renamed file counts as removed at its path, because the runner may no longer find it. A later red step that changes an earlier one's lines counts too. A mode change does not.
4. The owner approves with the line `<hash> <path> <date> <reason>` in scripts/verify/config-approvals.txt, the hash being `git hash-object` of the test file as it is now, or `deleted`. Same file and rules as the config approvals: the ask rules already guard it, the owner knows the line, only lines the branch adds count, and a later change of the file voids the approval.
5. Where: verify only, in the full and the affected run, before any command, and the list prints each frozen test with its red commit. A refused change fails the list and the run, which records no pass. Not in the merge hook: the owner decided on 2026-12-16 that the check lives in verify; and a branch cannot drop the check from its own verify without changing scripts/verify.mjs or scripts/verify/frozen-tests.mjs, which are protected configs that the merge hook refuses without approval. A branch that rewrites its history to drop a trailer leaves the base nothing to check either way; the verifier of criterion 3 catches that, as a test on the break list without a red commit fails.
6. The verifier finds the freezing commit with `git log --format='%h %s%n%(trailers:key=Red-step,valueonly)' <base>..<branch>`, or in the verify list, then runs each break-list test at that commit in a throwaway worktree and sees it go red on its assertion.

Not chosen: freezing whole files (blocks a later red step that changes an older test); freezing test blocks by title (needs a parser for each runner, and leaves helpers and top-level values open); a PreToolUse hook (the owner chose verify).

Build:
- [ ] apply.md: commit the red step with its trailers; the verifier runs each break-list test at its red commit
- [ ] templates/verify/frozen-tests.mjs and its test; verify.mjs runs it; record.test.mjs end-to-end tests; protected-configs.txt and guardPaths protect it
- [ ] affected-tests SKILL.md and README.md
- [ ] new-project SKILL.md and templates/AGENTS.md; update-project SKILL.md, audit.mjs and audit.test.mjs; fstack template lines
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16: make this a task, with the check in the affected verify only. Not chosen: a PreToolUse hook that denies an Edit or Write of a frozen test at once; a draft; nothing. Related: DRAFT-7 (test configs can loosen a test run) and TASK-16 (the config guard before a merge).
<!-- SECTION:NOTES:END -->
