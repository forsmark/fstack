---
id: DRAFT-8
title: The rule evals have no control arm
status: Draft
assignee: []
created_date: '2026-12-07T12:05:32Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The evals of TASK-11 (evals/run.mjs) run each scenario with the rules of global/CLAUDE.md loaded. With no run that leaves a rule out, an all-pass result shows that the rules hold in these scenarios, not that the rules cause the behaviour. The ecc GateGuard pilot passed 72 of 72 runs in every arm, so it measured nothing (https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/docs/gateguard/question-effectiveness.md). The first 4 live runs of TASK-11 also all passed. Reported as follow-up by the TASK-11 worker on 2026-12-07.
<!-- SECTION:DESCRIPTION:END -->
