---
id: DRAFT-23
title: >-
  The control arms cut a rule only from fstack, not from the other plugins that
  state it
status: Draft
assignee: []
created_date: '2026-12-16T13:37:25Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-27 gives each arm of node evals/run.mjs --without <rule> its own copy of the fstack plugin, with the rule's texts cut. Other installed plugins still state some rules, and every arm loads them as installed. The arm without the pocket rule still sees the pocket rule in the pocket plugin's tool description (plugins/pocket/hooks/register.tsx:24-25). The arm without the verifier rule still loads the backlog practice (plugins/backlog/skills/practice/SKILL.md:121) and the spec-checks apply reference (plugins/spec-checks/skills/practice/references/apply.md:71-86), which name the verifier. The skills load only in a repo with a backlog folder or openspec/checks.json, and the scenario repos have neither, but a tool description reaches every session. Found by the TASK-27 worker and the code review on 2026-12-16.
<!-- SECTION:DESCRIPTION:END -->
