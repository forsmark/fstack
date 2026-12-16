---
id: TASK-20
title: The config check passes a change when a git command fails
status: In Progress
assignee:
  - '@worker-20'
created_date: '2026-12-16T10:14:27Z'
updated_date: '2026-12-16T10:29:52Z'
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
- [ ] #1 When a git command that the check needs fails, verify and --branch fail and name the failed command, instead of passing
- [ ] #2 A path that is missing at a commit still counts as missing, so the adopting branch and a new protected file keep their verdicts
- [ ] #3 Tests cover a failed git read of the list, of the diff, and of the base's copy of the check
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
<!-- SECTION:NOTES:END -->
