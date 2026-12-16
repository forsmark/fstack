---
id: TASK-20
title: The config check passes a change when a git command fails
status: Done
assignee:
  - '@worker-20'
created_date: '2026-12-16T10:14:27Z'
updated_date: '2026-12-16T10:32:52Z'
labels:
  - practice
dependencies: []
references:
  - plugins/fstack/skills/affected-tests/templates/verify/protected-configs.mjs
  - plugins/fstack/skills/affected-tests/templates/verify.mjs
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In protected-configs.mjs, git() (line 82) returns null on any non-zero exit. A null read of the list counts as no list, so the branch adopts the check. A null diff counts as no change. In verify.mjs, loadGuard (line 149) runs the branch's own copy of the check whenever `git show` of the base's copy fails, not only when the base has no copy. So a broken object, a diff larger than maxBuffer, or another git failure lets a protected config change through, in verify and in `--branch`. The code review of sieve's fstack update found it on 2026-12-13.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 When a git command that the check needs fails, verify and --branch fail and name the failed command, instead of passing
- [x] #2 A path that is missing at a commit still counts as missing, so the adopting branch and a new protected file keep their verdicts
- [x] #3 Tests cover a failed git read of the list, of the diff, and of the base's copy of the check
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. protected-configs.mjs: git() throws GitFailed, which names the command and git's reason. A file at a commit is read with ls-tree, then cat-file: an empty ls-tree means the commit lacks the path, so a missing path stays null and only a real failure throws.
2. main() of the command: rev-parse --verify --quiet and merge-base keep exit status 1 as not found; any other failure, and a GitFailed from the check, exits 2 and names the command.
3. verify.mjs: loadGuard reads the base's copy with ls-tree and cat-file, and fails the run when either fails. A thrown error of the check fails the run with its message. Update the fstack template line.
4. Tests in protected-configs.test.mjs: a broken object of the list, a diff that git refuses (a git shim on PATH), and a broken object of the base's copy of the check, each in the command and in verify. A path missing at the merge base keeps its verdicts in both.
5. SKILL.md: say that a failed git command fails verify and the command.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q48): file the findings of the code review of sieve's fstack update as tasks. Not chosen: fix them at once, or leave them.

AC1: protected-configs.mjs:91 GitFailed names the command; main() at :408 exits 2 with it; verify.mjs:149 guardGit and :311 fail the run with exit 1. Tests plugins/fstack/skills/affected-tests/templates/verify/protected-configs.test.mjs:626, :645, :669 pass, and fail red on the old code.

AC2: blobAt (protected-configs.mjs:127) uses ls-tree, which lists nothing for a path the commit lacks, so missing stays null. Tests plugins/fstack/skills/affected-tests/templates/verify/protected-configs.test.mjs:685 (adopting branch passes in verify and --branch), :702 (merge base without the module runs the branch's copy), :713 (new protected files refused in both); they pass on the old and the new code.

AC3: plugins/fstack/skills/affected-tests/templates/verify/protected-configs.test.mjs:626 broken object of the list, :645 diff refused through a git shim on PATH, :669 broken object of the base's copy of the check; each runs verify and --branch.

Checks on commit 3c27426: template tests in a scratch repo, node --test "scripts/**/*.test.mjs": 192 pass, 0 fail. node scripts/check-repo.mjs: every rule passes. node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs: 62 pass, 0 fail.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
A git command that the protected-config check needs and that fails now fails verify (exit 1) and protected-configs.mjs --branch (exit 2), and both name the command. A path that a commit lacks still reads as missing: the read uses ls-tree, then cat-file, instead of git show. verify.mjs reads the base's copy of the check the same way and fails the run when the check throws; its fstack template line is now f34cb774e79b. SKILL.md says so. Six tests cover it. Follow-up: changes() in verify.mjs still treats a failed git diff or ls-files as no changed file, so an affected run can test too little; a base whose copy of protected-configs.mjs predates this change still runs the old code until the new copy merges.
<!-- SECTION:FINAL_SUMMARY:END -->
