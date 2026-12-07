---
id: DRAFT-4
title: The deny list is a rule on command text, not a boundary
status: Draft
assignee: []
created_date: '2026-12-07T10:48:35Z'
labels:
  - security
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The deny list of TASK-15 (global/deny-rules.json) matches tool calls and command text. The README lists what it does not stop, such as grep -r, a script that opens a file itself, /bin/bash and bash -c "$(curl ...)". The Claude Code sandbox limits file and network access whatever the command text is. fstack does not set it up. Reported as follow-up by the TASK-15 worker on 2026-12-07.
<!-- SECTION:DESCRIPTION:END -->
