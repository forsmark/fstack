---
id: TASK-18
title: The rule evals have no control arm
status: Done
assignee:
  - '@claude'
created_date: '2026-12-07T12:05:32Z'
updated_date: '2026-12-16T10:29:47Z'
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
- [x] #1 An eval run can leave one rule of global/CLAUDE.md out, and the report names the arm of each run
- [x] #2 For each rule with a control arm, the report compares the two arms on how many runs follow the rule and on the cost per run
- [x] #3 The comparison also covers the quality of the finished work, so a rule that costs more with no better result shows as such
- [x] #4 A dry run prints the CLAUDE.md of each arm and starts no session
- [x] #5 evals/README.md says how to run a control arm and how to read the comparison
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

Evidence, 2026-12-16, at 5ecacb8. Checks: node --test "evals/**/*.test.mjs" 88 of 88 pass; node scripts/check-repo.mjs passes.
AC1: --without <rule> runs a full and a without-<rule> arm (evals/lib/arms.mjs CUTS, makeArms). Each run block of the report names its arm, as '[arm full]'. Test: run.test 'a control run checks each arm with /context, runs both arms in turn, and compares them'.
AC2: the report of a control run gives each scenario and arm its valid runs and cost per valid run, then the followed counts of each rule side by side, then a difference line per scenario (evals/run.mjs comparison). Test: run.test 'the comparison gives each scenario of each arm its valid runs, mean cost and hidden tests, and counts an invalid run nowhere'.
AC3: hidden tests per scenario run on a copy of the finished repo (evals/lib/quality.mjs) and enter the comparison. Verifier re-check C3 passed: the solutions pass 7 of 7 and 4 of 4, the untouched repos pass 0 of 7 and 0 of 4, and each test checks only what the prompt or the repo states.
AC4: node evals/run.mjs --dry-run --without verifier prints '== Arm full' and '== Arm without-verifier' with the text of each, and starts nothing. Test: run.test 'the dry run of a control arm prints the CLAUDE.md of each arm, and starts nothing'.
AC5: evals/README.md sections Control arms and Read a comparison. Verifier re-check C5 failed only on the --help line for --work, fixed in 5ecacb8 (wording, no re-check).
Checks: round 1 verifier and code-review at high; round 2 verifier re-check passed C3 and R1 to R8, and all 6 breaks went red.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
evals/run.mjs --without <rule> runs each scenario that grades the rule in two arms, full and without-<rule>, which load their CLAUDE.md the same way through --add-dir, with the installed file excluded. A free /context check before each arm session confirms what loaded. Each scenario has hidden acceptance tests that run on a copy of the finished repo, so the comparison shows followed counts, cost per valid run and hidden tests passed, per scenario and arm. The arm order alternates from run to run. A dry run prints the text of each arm. evals/README.md documents how to run and read a control run.

No live control run has run: a live run costs money and waits for the owner's go.

Follow-ups, not filed: (1) no automated test sends a signal to run.mjs during the hidden tests; the verifier checked it by hand with the fake claude. (2) The without-verifier arm keeps '- high for a review or a long task.' in the effort list, read as effort advice, not as the review rule.
<!-- SECTION:FINAL_SUMMARY:END -->
