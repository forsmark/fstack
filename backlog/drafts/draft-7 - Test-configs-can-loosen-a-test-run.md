---
id: DRAFT-7
title: Test configs can loosen a test run
status: Draft
assignee: []
created_date: '2026-12-07T11:06:28Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-14 does not protect test configs. An agent can make a failing run pass by changing them, for example with passWithNoTests or lower coverage thresholds in a vitest or playwright config. Reported as follow-up by the TASK-14 worker on 2026-12-07.
<!-- SECTION:DESCRIPTION:END -->
