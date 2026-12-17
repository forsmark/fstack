---
id: TASK-38
title: Some template tests leave temp folders in /tmp
status: Done
assignee:
  - '@worker-38'
created_date: '2026-12-17T08:58:38Z'
updated_date: '2026-12-17T09:05:26Z'
labels:
  - tests
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
plugins/fstack/skills/affected-tests/templates/verify/record.test.mjs makes a new temp folder in beforeEach (:90 and :284) but removes only the last one in after() (:93 and :283), so each run of the template suite leaves several /tmp/verify-records-* folders. Found by the TASK-37 worker on 2026-12-17. Fix with afterEach, or one folder per suite through a helper like suiteFolder() in heavy-lock.test.mjs. Also: 160 /tmp/heavy-lock-* folders remain from runs of 2026-12-16, before TASK-31 made heavy-lock.test.mjs create its folders in before().
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A run of the affected-tests template suite with TMPDIR set to an empty folder leaves that folder empty
- [x] #2 The fstack template line of each template that the fix changes matches its code, so the update-project audit test passes
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: the template suite copied into scripts/ of a scratch git repo, run with TMPDIR set to an empty folder (node --test "scripts/**/*.test.mjs", 284 pass). On main, two runs left 4 verify-records-* folders each, and nothing else. After the fix (verify/record.test.mjs:91-95, afterEach), three runs left the folder empty. A list of /tmp before and after each run showed no new entry, on main or after the fix, so no test writes to a fixed /tmp path. merge-hook.test.mjs left nothing.

AC2: verify/record.test.mjs:11 reads 'fstack template 16e02ab9adb3', which equals fingerprint() of audit.mjs on the new file. node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs: 68 pass, 0 fail. node scripts/check-repo.mjs: every rule passes. The fix changed no other template.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The writeRecord, findRecord and prune suite of templates/verify/record.test.mjs made a temp folder in beforeEach and removed only the last one in after(), so each run of the template suite left 4 verify-records-* folders. afterEach now removes each folder, and the fstack template line holds the new hash. The verify.mjs suite of the same file (the second place the task named) makes one folder in before() and removes it in after(), so it leaked nothing and stays. No other test file of the templates leaks: runs with TMPDIR set to an empty folder leave it empty, and /tmp gains no entry. Checks: template suite 284 pass in a scratch repo; audit.test.mjs 68 pass; check-repo passes. Follow-up: none from this task. The 160 old /tmp/heavy-lock-* folders that the description names come from runs before TASK-31; this task did not delete them.
<!-- SECTION:FINAL_SUMMARY:END -->
