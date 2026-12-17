---
id: TASK-39
title: The audit cannot name the version of most affected-tests templates
status: In Progress
assignee:
  - '@worker-39'
created_date: '2026-12-17T08:58:38Z'
updated_date: '2026-12-17T09:59:05Z'
labels:
  - practice
dependencies:
  - TASK-38
  - TASK-40
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The update-project audit (plugins/fstack/skills/update-project/scripts/audit.mjs, fingerprint()) names a template's version from its 'fstack template <hash>' line. Only verify.mjs, verify/affected.mjs, verify/affected.test.mjs and verify/record.test.mjs carry one. heavy-lock.mjs, verify/protected-configs.mjs, verify/merge-hook.sh, verify/frozen-tests.mjs, verify/record.mjs, verify/reads-across.mjs and their tests do not, so the audit reports an older copy of them only as 'differs from the template. It is an older or an edited copy.' Found by the TASK-37 worker on 2026-12-17.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Each script and test that new-project copies from the affected-tests templates carries an fstack template line that matches its code
- [ ] #2 The update-project audit tells an older copy from an edited one by that line, with a test for a shell script and for a JS module
- [ ] #3 A test fails when the code of a template changes and its line does not
<!-- AC:END -->
