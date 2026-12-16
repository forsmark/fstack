---
id: DRAFT-21
title: protected-configs.mjs exits 1 on an error that is not a git failure
status: Draft
assignee: []
created_date: '2026-12-16T10:51:24Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
main() of plugins/fstack/skills/affected-tests/templates/verify/protected-configs.mjs catches only GitFailed. Any other error escapes uncaught and exits 1, which reads as "changed without approval", not 2, "cannot check". So a bug in the check looks like a refused config to the session that merges. verify.mjs already prints the stack of such an error and fails. The TASK-20 worker reported it on 2026-12-16. It was so before TASK-20.
<!-- SECTION:DESCRIPTION:END -->
