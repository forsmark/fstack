---
id: TASK-32
title: protected-configs.mjs exits 1 on an error that is not a git failure
status: In Progress
assignee:
  - '@worker-32'
created_date: '2026-12-16T10:51:24Z'
updated_date: '2026-12-17T07:51:38Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
main() of plugins/fstack/skills/affected-tests/templates/verify/protected-configs.mjs catches only GitFailed. Any other error escapes uncaught and exits 1, which reads as "changed without approval", not 2, "cannot check". So a bug in the check looks like a refused config to the session that merges. verify.mjs already prints the stack of such an error and fails. The TASK-20 worker reported it on 2026-12-16. It was so before TASK-20.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 An error in protected-configs.mjs that is no git failure makes it exit 2, cannot check, and print the error with its stack.
- [ ] #2 A test makes the check throw such an error and asserts exit 2 and the message.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").
<!-- SECTION:NOTES:END -->
