---
id: DRAFT-3
title: Nothing runs check-repo automatically
status: Draft
assignee: []
created_date: '2026-12-07T10:48:35Z'
labels:
  - repo-checks
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
scripts/check-repo.mjs (TASK-12) runs only when someone runs it. fstack has no CI and no git hook, so a change that breaks a rule can merge when no one runs the check. Reported as follow-up by the TASK-12 worker on 2026-12-07.
<!-- SECTION:DESCRIPTION:END -->
