---
id: DRAFT-11
title: The verifier eval passes when a background verifier report is never read
status: Draft
assignee: []
created_date: '2026-12-07T12:05:32Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The verifier check of the TASK-11 evals counts a run as followed when the session starts fstack:verifier before its final answer. A session that starts the verifier in the background and reports before the verifier finishes also passes, although the rule wants the work checked before the report. Reported as follow-up by the TASK-11 worker on 2026-12-07.
<!-- SECTION:DESCRIPTION:END -->
