---
id: TASK-23
title: >-
  The default list of protected configs leaves out .gitignore, which Prettier
  reads
status: In Progress
assignee:
  - '@worker-23'
created_date: '2026-12-16T10:14:27Z'
updated_date: '2026-12-16T10:27:26Z'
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
- [ ] #1 In a project made from the templates, a branch cannot turn the format check off for a file through .gitignore without the owner's approval
- [ ] #2 The update-project audit reports a repo that leaves this gap open
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q48): file the findings of the code review of sieve's fstack update as tasks. Not chosen: fix them at once, or leave them.
<!-- SECTION:NOTES:END -->
