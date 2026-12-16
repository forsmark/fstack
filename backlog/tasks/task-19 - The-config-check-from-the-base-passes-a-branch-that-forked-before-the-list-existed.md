---
id: TASK-19
title: >-
  The config check from the base passes a branch that forked before the list
  existed
status: Done
assignee:
  - '@worker-19'
created_date: '2026-12-16T10:14:26Z'
updated_date: '2026-12-16T12:32:28Z'
labels:
  - practice
dependencies: []
references:
  - plugins/fstack/skills/affected-tests/templates/verify/protected-configs.mjs
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
`node scripts/verify/protected-configs.mjs --branch <branch>` reads the list of protected configs at the merge base of the branch with the base. A branch that forked before the repo adopted the check has a merge base without the list. checkProtectedConfigs then reports that the branch adopts the check, with ok true (protected-configs.mjs line 264), and the command exits 0. It does so although the base it runs from holds the list. So a branch from before the adoption can loosen tsconfig.json and merge while the check passes. The branch's own verify passes too, for the same reason. A rule to merge the base into the branch first closes the gap, but only when the merging session follows it. TASK-16 is about running the check at each merge. This task is about what the check finds. The code review of sieve's fstack update found it on 2026-12-13. sieve had several such branches.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Run from a base that holds the list, the check never reports a branch whose merge base lacks the list as adopting the check. It refuses or stops, and says what to do.
- [x] #2 A branch that adds the list for the first time still passes as the branch that adopts the check
- [x] #3 A test covers a branch that forked before the list existed and changes a protected config
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. checkProtectedConfigs takes the base. When the merge base lacks the list and the base holds it, return behind with ok false instead of adopting.
2. describeProtected prints the base, the branch and the git merge to run. The --branch command passes the base and exits 2 on behind. verify passes its base.
3. Tests in protected-configs.test.mjs for the command, verify from both copies of the check, the merge that lets the check refuse tsconfig.json, and the branch that still adopts.
4. Docs: affected-tests SKILL.md, update-project SKILL.md, new-project templates/AGENTS.md. Update the fstack template line of verify.mjs.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q48): file the findings of the code review of sieve's fstack update as tasks. Not chosen: fix them at once, or leave them.

Decision in one place: checkProtectedConfigs({ ..., base }) at plugins/fstack/skills/affected-tests/templates/verify/protected-configs.mjs:336-345 returns { adopting: false, behind: true, base, ok: false, changes: [] } when the merge base lacks the list and base holds it. The --branch command passes base and exits 2 (plugins/fstack/skills/affected-tests/templates/verify/protected-configs.mjs:511). verify passes its base (plugins/fstack/skills/affected-tests/templates/verify.mjs:337), so ok false fails verify with exit 1. describeProtected names the base, the branch and the git merge to run. Without base the old behavior stays, for callers that do not pass it. verify.mjs fstack template line is now 9ba689c52c7e. The existing test 'prints the stack of an error that the check throws' anchors on the signature line of checkProtectedConfigs, so its anchor changed with the signature.
On the code before the change (old protected-configs.mjs and verify.mjs, new test file), the three tests of AC 1 and AC 3 fail and the two of AC 2 pass.

AC 1: plugins/fstack/skills/affected-tests/templates/verify/protected-configs.test.mjs:772 'stops the command on a branch that loosens tsconfig.json, until the branch merges the base in' (exit 2, message names main, work and git merge main), :797 'fails the branch's own verify, from the merge base's copy of the check, until the branch merges the base in' (verify exit 1 with the same advice), :828 'fails verify with the branch's own copy when the base adopted the check after the branch forked'.
AC 2: :843 'still passes the branch that adds the list onto a base without one' (check with base and verify adopt), :856 'still passes, from the command, a branch that adds the list onto a base that holds the check but no list' (exit 0), and the existing 'counts a list that the merge base lacks as missing, so the branch adopts the check'.
AC 3: :772 and :797 fork work before main holds the list, loosen tsconfig.json, then git merge main into work: the command exits 1 and verify fails with 'tsconfig.json: changed, not approved'; with the approval line verify passes.
Checks on commit 2e856e2, clean tree: template tests in a scratch repo 209 of 209 pass; node scripts/check-repo.mjs: every rule passes; node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs: 64 of 64 pass.

Fix round after the verifier and the code review (commit b5d1d02):
1. The command also counts the list at the HEAD of the checkout that runs it, tracked at HEAD (plugins/fstack/skills/affected-tests/templates/verify/protected-configs.mjs:536-537, decision at :360). Test plugins/fstack/skills/affected-tests/templates/verify/protected-configs.test.mjs:847 'stops the command against a base that lags behind the checkout that adopted the check': --base origin/main, with origin/main without the list, exits 2. On the code before the fix it exits 0 and says 'adopts the check'. Test :875 'passes the adopting branch from an untracked copy of the check on a base without the list' exits 0.
2. The update-project step, the affected-tests skill and the header comments of verify.mjs and protected-configs.mjs now say that a branch that forked before the adoption usually carries an older verify.mjs that checks nothing. Its own verify then passes, and the command before the merge is the only stop.
3. verify passes the advice for running again to describeProtected (plugins/fstack/skills/affected-tests/templates/verify.mjs:374). An affected run names `node scripts/verify.mjs --affected --list`, and a full run says 'run verify again' (test :797, full run at :815).
4. The command reads the base's list at baseCommit and uses the name only in the message. On a detached HEAD it names a 12-character commit. Test :862 'names the base by its short commit on a detached HEAD, and reads the list at that commit'.
The test 'prints the stack of an error…' now anchors on the first line of the body of checkProtectedConfigs, not on its signature. verify.mjs fstack template line: f2a2a341efe9.
On the code before the fix, 4 tests fail: the tests at :847 and :862, plus the two whose messages changed.
Checks on b5d1d02, clean tree: template tests in a scratch repo, 212 of 212 pass; node scripts/check-repo.mjs, every rule passes; audit.test.mjs, 64 of 64 pass.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The protected-config check no longer passes a branch as adopting the check when the base holds the list and the branch's merge base does not. Such a branch forked before the base adopted the check, so the check could not see what it changes, and a loosened tsconfig.json merged while the check passed. checkProtectedConfigs now takes the base and returns behind in that case. The --branch command exits 2 and says to run git merge <base> in the branch's checkout; verify fails with the same advice. A branch that adds the list onto a base without one still adopts the check. Five new tests cover both paths; three of them fail on the old code. The affected-tests skill, the update-project step and the AGENTS.md template say so. verify.mjs carries the fstack template line 9ba689c52c7e.
Follow-up: a branch whose own verify.mjs predates the guard, or whose merge base holds an older protected-configs.mjs, still runs the old code in its own verify; the --branch command from the base is the check that catches it. Repos that took the template copy the new verify.mjs and protected-configs.mjs through update-project, which waits for the owner's approval of both.
<!-- SECTION:FINAL_SUMMARY:END -->
