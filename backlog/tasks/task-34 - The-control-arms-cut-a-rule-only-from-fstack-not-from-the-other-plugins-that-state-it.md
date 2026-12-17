---
id: TASK-34
title: >-
  The control arms cut a rule only from fstack, not from the other plugins that
  state it
status: In Progress
assignee:
  - '@worker-34'
created_date: '2026-12-16T13:37:25Z'
updated_date: '2026-12-17T08:58:20Z'
labels:
  - global-claude-md
dependencies:
  - TASK-36
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-27 gives each arm of node evals/run.mjs --without <rule> its own copy of the fstack plugin, with the rule's texts cut. Other installed plugins still state some rules, and every arm loads them as installed. The arm without the pocket rule still sees the pocket rule in the pocket plugin's tool description (plugins/pocket/hooks/register.tsx:24-25). The arm without the verifier rule still loads the backlog practice (plugins/backlog/skills/practice/SKILL.md:121) and the spec-checks apply reference (plugins/spec-checks/skills/practice/references/apply.md:71-86), which name the verifier. The skills load only in a repo with a backlog folder or openspec/checks.json, and the scenario repos have neither, but a tool description reaches every session. Found by the TASK-27 worker and the code review on 2026-12-16.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Each arm loads its own copy of each installed plugin that states a graded rule, and the copy for an arm without the rule holds no text that states it: the pocket plugin's tool description for the pocket rule, and the backlog practice and the spec-checks apply reference for the verifier rule.
- [ ] #2 The /context check before each arm's first session shows that each copy loaded, and stops the run otherwise.
- [ ] #3 A cut that no longer matches stops the run with a message, and --dry-run shows each copy's cuts.
- [ ] #4 Tests with the fake claude cover the copies and the cuts, and evals/README.md no longer names these plugins as a limit.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").
<!-- SECTION:NOTES:END -->
