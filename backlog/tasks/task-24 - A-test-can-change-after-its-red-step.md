---
id: TASK-24
title: A test can change after its red step
status: In Progress
assignee:
  - '@worker-24'
created_date: '2026-12-16T10:03:05Z'
updated_date: '2026-12-17T08:25:44Z'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16: make this a task, with the check in the affected verify only. Not chosen: a PreToolUse hook that denies an Edit or Write of a frozen test at once; a draft; nothing. Related: DRAFT-7 (test configs can loosen a test run) and TASK-16 (the config guard before a merge).
<!-- SECTION:NOTES:END -->
