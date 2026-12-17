---
id: TASK-29
title: A change under backlog/ runs every test in an affected verify
status: Done
assignee:
  - '@worker-29'
created_date: '2026-12-16T10:14:30Z'
updated_date: '2026-12-17T07:53:08Z'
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
- [x] #1 In the affected verify, a change only under backlog/ runs no test.
- [x] #2 A template test covers a change under backlog/.
- [x] #3 affected.mjs carries a new fstack template line, so the update-project audit reports an older copy, and the affected-tests SKILL.md names backlog/ among the defaults that run nothing.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").

AC1: NO_TESTS in plugins/fstack/skills/affected-tests/templates/verify/affected.mjs:81 names 'backlog/'. scopeOf(['backlog/tasks/task-12 - ...md', 'backlog/config.yml']) gives packages 'none', scripts false, and ruleOf gives rule 'no-tests' (commit c6a1876).

AC2: test 'runs nothing for a task file of the backlog' at templates/verify/affected.test.mjs:104. On the code before the fix it failed in a scratch repo (213 tests, 212 pass, 1 fail: actual packages 'all', scripts true). After the fix: 213 pass, 0 fail.

AC3: affected.mjs carries 'fstack template 9c99a68bd46f' (was a62fe1064f4e) and affected.test.mjs 'fstack template 11aa2e8b9882' (was 922139d383c6), both from fingerprint() of audit.mjs. audit.mjs on a scratch repo with main's templates: 'old scripts/verify/affected.mjs is an older copy: it follows template a62fe1064f4e, and the template is 9c99a68bd46f.' and the same for affected.test.mjs; with the new templates both read 'ok ... is the template'. SKILL.md:127 names docs/, e2e/, .claude/, backlog/ and Markdown at the root. Checks on the clean tree at c6a1876: audit.test.mjs 64 pass 0 fail; node scripts/check-repo.mjs 'every rule passes'.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
NO_TESTS in the affected-tests template now names backlog/, so a task branch's task file alone runs no test in the affected verify. A new template test covers a change under backlog/, and it failed on the code before the fix. Both affected.mjs and affected.test.mjs carry new fstack template lines, so the update-project audit reports an older copy of either. The affected-tests SKILL.md lists the defaults, now with .claude/ and backlog/. Follow-up: a project that adopted the practice before this change keeps its own NO_TESTS until update-project merges the new template.
<!-- SECTION:FINAL_SUMMARY:END -->
