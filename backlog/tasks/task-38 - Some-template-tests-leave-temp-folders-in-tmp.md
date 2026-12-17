---
id: TASK-38
title: Some template tests leave temp folders in /tmp
status: In Progress
assignee:
  - '@worker-38'
created_date: '2026-12-17T08:58:38Z'
updated_date: '2026-12-17T09:03:32Z'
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
- [ ] #1 A run of the affected-tests template suite with TMPDIR set to an empty folder leaves that folder empty
- [ ] #2 The fstack template line of each template that the fix changes matches its code, so the update-project audit test passes
<!-- AC:END -->
