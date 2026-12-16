---
id: TASK-19
title: >-
  The config check from the base passes a branch that forked before the list
  existed
status: In Progress
assignee:
  - '@worker-19'
created_date: '2026-12-16T10:14:26Z'
updated_date: '2026-12-16T12:21:41Z'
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
- [ ] #1 Run from a base that holds the list, the check never reports a branch whose merge base lacks the list as adopting the check. It refuses or stops, and says what to do.
- [ ] #2 A branch that adds the list for the first time still passes as the branch that adopts the check
- [ ] #3 A test covers a branch that forked before the list existed and changes a protected config
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q48): file the findings of the code review of sieve's fstack update as tasks. Not chosen: fix them at once, or leave them.
<!-- SECTION:NOTES:END -->
