---
id: TASK-18
title: The rule evals have no control arm
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-07T12:05:32Z'
updated_date: '2026-12-16T09:52:43Z'
labels:
  - global-claude-md
dependencies: []
references:
  - https://claude.dev/blog/unhobbling-agent-harnesses/
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The evals of TASK-11, in evals/run.mjs, run each scenario with the rules of global/CLAUDE.md loaded. With no run that leaves a rule out, an all-pass result shows that the rules hold in these scenarios, not that the rules cause the behaviour. The ecc GateGuard pilot passed 72 of 72 runs in every arm, so it measured nothing. Source: https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/docs/gateguard/question-effectiveness.md. The first 4 live runs of TASK-11 also all passed. The TASK-11 worker reported this follow-up on 2026-12-07.

Anthropic's article "Unhobbling agent harnesses" measures each anti-pattern this way: the same benchmark with the pattern and without it, compared on score and on cost. On that benchmark, an instruction to double-check raised cost by about 23% with no gain in score. "Be extra careful" raised cost by about 11%. A rule can hold in every run and still cost more than it returns. The owner keeps the verifier rule of global/CLAUDE.md on purpose, and wants cost data before deciding on it again.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 An eval run can leave one rule of global/CLAUDE.md out, and the report names the arm of each run
- [ ] #2 For each rule with a control arm, the report compares the two arms on how many runs follow the rule and on the cost per run
- [ ] #3 The comparison also covers the quality of the finished work, so a rule that costs more with no better result shows as such
- [ ] #4 A dry run prints the CLAUDE.md of each arm and starts no session
- [ ] #5 evals/README.md says how to run a control arm and how to read the comparison
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Mechanism, checked by probes on 2026-12-16: claudeMdExcludes in --settings drops ~/.claude/CLAUDE.md, and --add-dir <sandbox>/arm with CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1 loads the arm's CLAUDE.md, also under --setting-sources user. Nothing loads from under /tmp/claude-<uid>/.
2. evals/lib/arms.mjs: for each rule with a control arm, the paragraphs of the installed CLAUDE.md that the arm leaves out (verifier also takes review, as one paragraph holds both). An arm whose paragraphs are missing or found twice stops the run.
3. --without <rule>: each scenario that grades an affected rule runs a full arm and a without-<rule> arm, interleaved. Both arms load their text the same way. A free /context call per run checks that the arm's CLAUDE.md loaded and the user's did not, before the session starts.
4. Quality: each scenario has hidden acceptance tests that run on a copy of the finished repo. verifier-feature's prompt names the API that the tests use.
5. Report: per arm, the runs, cost per valid run and quality, and per rule the followed counts of both arms.
6. Dry run prints the CLAUDE.md of each arm. README: how to run a control arm and read the comparison.
7. Tests with the fake claude; no live eval run without the owner's go.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-12: make this a task, after the article "Unhobbling agent harnesses" named this method. Not chosen: keep it a draft.
<!-- SECTION:NOTES:END -->
