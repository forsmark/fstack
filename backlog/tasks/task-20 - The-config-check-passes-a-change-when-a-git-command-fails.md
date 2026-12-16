---
id: TASK-20
title: The config check passes a change when a git command fails
status: In Progress
assignee:
  - '@worker-20'
created_date: '2026-12-16T10:14:27Z'
updated_date: '2026-12-16T10:27:24Z'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q48): file the findings of the code review of sieve's fstack update as tasks. Not chosen: fix them at once, or leave them.
<!-- SECTION:NOTES:END -->
