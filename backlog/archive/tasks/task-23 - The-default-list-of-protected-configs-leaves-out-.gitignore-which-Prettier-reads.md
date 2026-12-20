---
id: TASK-23
title: >-
  The default list of protected configs leaves out .gitignore, which Prettier
  reads
status: Done
assignee:
  - '@worker-23'
created_date: '2026-12-16T10:14:27Z'
updated_date: '2026-12-16T10:50:49Z'
labels:
  - practice
dependencies: []
references:
  - plugins/fstack/skills/affected-tests/templates/verify/protected-configs.txt
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Prettier 3 skips each file that .gitignore lists, also a tracked file. protected-configs.txt protects .prettierignore and .editorconfig (lines 20 and 21), but not .gitignore. So a branch can add a file that fails the format check to .gitignore, and verify then reports that no protected file changed. On 2026-12-13, with Prettier 3.10.1, a misformatted bad.ts that .gitignore lists passed `prettier --check .`. sieve added .gitignore to its own list in sieve 60f6a4b. The code review of sieve's fstack update found it on 2026-12-13.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 In a project made from the templates, a branch cannot turn the format check off for a file through .gitignore without the owner's approval
- [x] #2 The update-project audit reports a repo that leaves this gap open
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add .gitignore, with a comment that says why, to the template list protected-configs.txt.
2. Add a gitignore-protected line to the update-project audit, modeled on verify-protected, with tests for a list that holds .gitignore and one that leaves it open.
3. Add a test that the template guard, with the template list, refuses a branch that changes .gitignore until the owner approves it.
4. Describe the new entry in affected-tests, new-project and update-project, with the adoption step for an existing repo.

5. Second round: merge main (TASK-20) and make the guard count .gitignore as no config, so a new project's first configs still pass.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q48): file the findings of the code review of sieve's fstack update as tasks. Not chosen: fix them at once, or leave them.

AC #1: plugins/fstack/skills/affected-tests/templates/verify/protected-configs.txt:24 lists .gitignore. Test 'with the template list, a branch that changes .gitignore waits for the owner' (plugins/fstack/skills/update-project/scripts/audit.test.mjs:445) lays out a repo as new-project leaves it, hides a misformatted src/bad.ts through .gitignore on a branch, and runs node scripts/verify/protected-configs.mjs --branch work from main: exit 1 with '.gitignore: changed, not approved', then exit 0 after the approval line. It fails against the old list.

AC #2: audit.mjs:771 gitignoreProtectedCheck adds the gitignore-protected line. Test 'the protected configs must cover .gitignore, which Prettier reads' (audit.test.mjs:421): ok for the template list and for a glob .git*, missing for a list without .gitignore or with keys after it, and no line without a list. 'a repo laid out as new-project leaves it has no gaps' still passes. Both tests fail against the old list.

Checks on a80863b: node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs 64 of 64 pass; node scripts/check-repo.mjs every rule passes; template tests in a scratch repo, node --test "scripts/**/*.test.mjs", 186 of 186 pass. Prettier 3 ignores .gitignore'd files by default (Prettier 3.0 release notes, checked with Context7). The templates make no linter read .gitignore.

Side effect, not fixed here: new-project commits .gitignore in its first commit, and the guard counts a protected .gitignore at the merge base as a config. So the first stack change's configs no longer pass as first configs: in a scratch repo, eslint.config.mjs on a branch was refused, and without .gitignore in the list it passed. The fix belongs in templates/verify/protected-configs.mjs, which counts .gitignore with the guard's files as no config. That file was out of scope for this task.

Second round, side effect fixed: main (1481c26) merged into task-23 without conflicts (cce3492). protected-configs.mjs:314 isGitignore and :341 skip .gitignore at any depth when the guard decides whether the merge base holds a config. Tests in protected-configs.test.mjs: 'passes a new protected file while the merge base holds only .gitignore besides the guard' (:365) fails on main's guard code (ok false) and passes with the change; 'refuses an edit of .gitignore while the merge base holds no other config, and passes it with an approval' (:376) passes. Scratch repo with the template scripts and the new-project .gitignore at the base: eslint.config.mjs added on a branch passes as a first config (exit 0), and a line added to .gitignore on a branch is refused (exit 1). The guard's header, affected-tests, new-project and update-project name .gitignore among the files that count as no config. No template line changed: protected-configs.mjs carries none, and verify.mjs is unchanged.

Checks on fd959f5: node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs 64 of 64 pass; node scripts/check-repo.mjs every rule passes; template tests in a scratch repo, node --test "scripts/**/*.test.mjs", 198 of 198 pass.

Third round, review nits: main merged again (b011eb4, TASK-21 and TASK-22) without conflicts. (1) new-project/templates/AGENTS.md:20 names .gitignore, which Prettier reads; the audit still finds the agent rules by their phrases, and 'a repo laid out as new-project leaves it has no gaps' passes. (2) audit.mjs:766 GITIGNORES and :780: gitignore-protected also wants packages/a/.gitignore protected; audit.test.mjs:438 shows a list with only /.gitignore reports missing, and that test fails on the old check (actual 'ok'). (3) audit.test.mjs:468 commits bad.ts before .gitignore lists it, and :471 asserts it stays tracked. (4) update-project/SKILL.md:139 says a change to .gitignore. (5) plugins/fstack/README.md:44 says each .gitignore change waits for the owner in a project with the template list. update-project/SKILL.md also says a /.gitignore line protects only the root file.

Checks on fe2d998: node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs 64 of 64 pass; node scripts/check-repo.mjs every rule passes; template tests in a scratch repo, node --test "scripts/**/*.test.mjs", 204 of 204 pass.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The template list of protected configs now holds .gitignore, because Prettier 3 skips each file that .gitignore lists, so a branch could turn the format check off for a file. Each .gitignore change on a branch now waits for the owner. The guard counts .gitignore as no config when it decides whether the merge base holds one, so a new project, which holds .gitignore from its first commit, still adds its first lint, format and compiler configs without approval. The update-project audit reports a list that leaves .gitignore open with a gitignore-protected line, and its skill says how an existing repo adds the line and takes the new guard, with the owner's approval of both files. affected-tests and new-project describe both changes. Tests: audit 64 of 64, template tests 198 of 198, check-repo passes.
<!-- SECTION:FINAL_SUMMARY:END -->
