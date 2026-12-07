---
id: DRAFT-6
title: The config guard does not cover inline disables in code
status: Draft
assignee: []
created_date: '2026-12-07T11:06:28Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-14 guards lint, format and compiler config files against changes that the owner did not approve. An agent can still silence a check in the code itself, with eslint-disable, @ts-expect-error or @ts-nocheck, and nothing notices. A count of such comments, held to the base like the spec-checks baselines, could catch new ones. Reported as follow-up by the TASK-14 worker on 2026-12-07.
<!-- SECTION:DESCRIPTION:END -->
