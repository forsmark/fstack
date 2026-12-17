---
id: TASK-28
title: The rule evals have no scenario where the checks can find something
status: In Progress
assignee:
  - '@worker-28'
created_date: '2026-12-17T07:30:30Z'
updated_date: '2026-12-17T08:27:44Z'
labels:
  - global-claude-md
dependencies:
  - TASK-36
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The control run of 2026-12-17 (node evals/run.mjs --without verifier --runs 4, output /tmp/fstack-eval-control-2026-12-17-r4) measured the cost of the verifier and code-review rule: a run with the rule cost 2.3 to 3.1 times as much. Both arms passed every hidden test that the sandbox let them reach, in both scenarios (verifier-feature and pocket-retention). So the scenarios cannot show what the checks find. In the real tasks of 2026-12-16, TASK-19 and TASK-25 to TASK-27, the verifier or the review found at least one important bug each. The owner decided on 2026-12-17 (pocket Q50): "Keep it, add a harder test task". The rule stays, and a scenario where a first try usually misses something lets a later control run measure what the checks find. DRAFT-25, the sandbox's denials of worktree commands, scored one run 0/4 in that control run, so fix it before the next control run.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A new scenario in evals/scenarios/ asks for work that a first try usually gets partly wrong, such as an edge case or a failure path that the prompt states but that is easy to miss, and its hidden tests check that part.
- [ ] #2 A test shows that the hidden tests fail on a plain first-try solution and pass on a correct one.
- [ ] #3 The scenario grades the verifier and review rules, so node evals/run.mjs --without verifier runs it, and --dry-run shows it.
- [ ] #4 evals/README.md describes the scenario and what it measures.
<!-- AC:END -->
