---
id: DRAFT-5
title: deny-rules.sh accepts a false permissions or deny value
status: Draft
assignee: []
created_date: '2026-12-07T10:48:35Z'
labels:
  - security
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
global/deny-rules.sh (TASK-15) refuses a settings file whose permissions is not an object or whose permissions.deny is not an array. A value of false passes that check, because the jq test uses //. {"permissions":{"deny":false}} is replaced by the list with exit 0, and {"permissions":false} is refused with the wrong message, "is not a JSON object". The verifier re-check of TASK-15 found both on 2026-12-07. Its proposed fix tests with has and type instead of //.
<!-- SECTION:DESCRIPTION:END -->
