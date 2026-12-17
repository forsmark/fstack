---
id: DRAFT-18
title: The audit cannot name the version of most affected-tests templates
status: Draft
assignee: []
created_date: '2026-12-17T08:58:38Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The update-project audit (plugins/fstack/skills/update-project/scripts/audit.mjs, fingerprint()) names a template's version from its 'fstack template <hash>' line. Only verify.mjs, verify/affected.mjs, verify/affected.test.mjs and verify/record.test.mjs carry one. heavy-lock.mjs, verify/protected-configs.mjs, verify/merge-hook.sh, verify/frozen-tests.mjs, verify/record.mjs, verify/reads-across.mjs and their tests do not, so the audit reports an older copy of them only as 'differs from the template. It is an older or an edited copy.' Found by the TASK-37 worker on 2026-12-17.
<!-- SECTION:DESCRIPTION:END -->
