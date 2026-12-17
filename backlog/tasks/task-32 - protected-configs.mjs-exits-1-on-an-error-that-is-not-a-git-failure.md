---
id: TASK-32
title: protected-configs.mjs exits 1 on an error that is not a git failure
status: Done
assignee:
  - '@worker-32'
created_date: '2026-12-16T10:51:24Z'
updated_date: '2026-12-17T07:52:37Z'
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
- [x] #1 An error in protected-configs.mjs that is no git failure makes it exit 2, cannot check, and print the error with its stack.
- [x] #2 A test makes the check throw such an error and asserts exit 2 and the message.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").

AC1: main() of templates/verify/protected-configs.mjs:483-496 now catches any error. A GitFailed keeps its one line; any other error prints 'protected-configs: the check threw, so it cannot check the branch.' and the stack (line 490), and both return 2. The header (lines 16-19) names a check that throws among the causes of exit 2.

AC2: protected-configs.test.mjs:621 'exits 2, cannot check, with the stack when the check throws an error that is no git failure' commits a base copy of the check that throws a TypeError in checkProtectedConfigs, runs the command, and asserts exit 2, the message line, 'TypeError: a bug in the check' and an 'at checkProtectedConfigs (...protected-configs.mjs:N:N)' frame. Before the fix it failed with 'actual: 1, expected: 2' (Node printed the uncaught error). Template suite in a scratch repo: 213 pass, 0 fail (212 on main plus the new test).
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
protected-configs.mjs exited 1 on any error that was no GitFailed, which read as a refused config. main() now exits 2, cannot check, on such an error and prints it with its stack; a GitFailed keeps its one-line message. A new test injects a bug into the base's copy of the check and asserts exit 2 and the message; it failed on the old code with 1 !== 2. Checks: template suite in a scratch repo 213/213, audit.test.mjs 64/64, check-repo every rule passes. No SKILL.md change: the exit codes stay as documented. The template carries no fstack template line, so no fingerprint changed.
<!-- SECTION:FINAL_SUMMARY:END -->
