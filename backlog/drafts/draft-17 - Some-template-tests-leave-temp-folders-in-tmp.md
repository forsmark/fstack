---
id: DRAFT-17
title: Some template tests leave temp folders in /tmp
status: Draft
assignee: []
created_date: '2026-12-17T08:58:38Z'
labels:
  - tests
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
plugins/fstack/skills/affected-tests/templates/verify/record.test.mjs makes a new temp folder in beforeEach (:90 and :284) but removes only the last one in after() (:93 and :283), so each run of the template suite leaves several /tmp/verify-records-* folders. Found by the TASK-37 worker on 2026-12-17. Fix with afterEach, or one folder per suite through a helper like suiteFolder() in heavy-lock.test.mjs. Also: 160 /tmp/heavy-lock-* folders remain from runs of 2026-12-16, before TASK-31 made heavy-lock.test.mjs create its folders in before().
<!-- SECTION:DESCRIPTION:END -->
