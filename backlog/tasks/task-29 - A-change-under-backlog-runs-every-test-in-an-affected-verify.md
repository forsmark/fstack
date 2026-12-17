---
id: TASK-29
title: A change under backlog/ runs every test in an affected verify
status: In Progress
assignee:
  - '@worker-29'
created_date: '2026-12-16T10:14:30Z'
updated_date: '2026-12-17T07:51:37Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
NO_TESTS in plugins/fstack/skills/affected-tests/templates/verify/affected.mjs names docs/, e2e/, .claude/ and the Markdown files at the root, but not backlog/. new-project sets up Backlog.md in every project, and under backlog:practice each task branch commits its task file. So a change under backlog/ falls to the root rule, and the affected verify of a task branch runs every test, even when the branch touches one package. No template test reads backlog/. The code review of a repo that adopted the practice with update-project found this on 2026-12-13. That repo added backlog/ to its own NO_TESTS.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 In the affected verify, a change only under backlog/ runs no test.
- [ ] #2 A template test covers a change under backlog/.
- [ ] #3 affected.mjs carries a new fstack template line, so the update-project audit reports an older copy, and the affected-tests SKILL.md names backlog/ among the defaults that run nothing.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").
<!-- SECTION:NOTES:END -->
