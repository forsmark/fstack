---
id: TASK-35
title: The control arm without the effort rule cuts no plugin text
status: In Progress
assignee:
  - '@worker-35'
created_date: '2026-12-16T13:37:25Z'
updated_date: '2026-12-17T09:51:47Z'
labels:
  - global-claude-md
dependencies:
  - TASK-34
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
node evals/run.mjs --without effort cuts the effort paragraph from CLAUDE.md, and since TASK-27 each arm loads its own copy of the fstack plugin. The copy for the arm without the effort rule is not cut, although step 4 of the orchestrate skill states the rule (pass effort on the Agent call for an agent other than an fstack agent and a fork). Add the cuts to CUTS.effort.plugin in evals/lib/arms.mjs, the way TASK-27 did for the verifier rule. Found by the TASK-27 worker on 2026-12-16.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The fstack copy for the arm without the effort rule holds no text that tells Claude to pass effort on the Agent call, such as step 4 of the orchestrate skill.
- [ ] #2 --dry-run shows the cuts, and a cut that no longer matches stops the run.
- [ ] #3 Tests cover the cuts, and evals/README.md no longer names the effort arm as a limit.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").
<!-- SECTION:NOTES:END -->
