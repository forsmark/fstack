---
id: DRAFT-24
title: The control arm without the effort rule cuts no plugin text
status: Draft
assignee: []
created_date: '2026-12-16T13:37:25Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
node evals/run.mjs --without effort cuts the effort paragraph from CLAUDE.md, and since TASK-27 each arm loads its own copy of the fstack plugin. The copy for the arm without the effort rule is not cut, although step 4 of the orchestrate skill states the rule (pass effort on the Agent call for an agent other than an fstack agent and a fork). Add the cuts to CUTS.effort.plugin in evals/lib/arms.mjs, the way TASK-27 did for the verifier rule. Found by the TASK-27 worker on 2026-12-16.
<!-- SECTION:DESCRIPTION:END -->
