---
id: TASK-11
title: Nothing measures whether Claude follows the rules in global/CLAUDE.md
status: In Progress
assignee:
  - '@worker-11'
created_date: '2026-12-07T10:07:54Z'
updated_date: '2026-12-07T11:06:51Z'
labels:
  - global-claude-md
dependencies: []
references:
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/skills/skill-comply/SKILL.md
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/docs/gateguard/question-effectiveness.md
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
global/CLAUDE.md sets rules that an agent can skip without anyone seeing it: put each question in the pocket, give finished work to fstack:verifier before the report, clean up at the end of a round, and set an effort level for each agent. No test in fstack measures whether Claude follows them. A new rule, a reworded rule or a new model can break one, and the break shows only when someone notices it in a session.

The ecc repo has a harness for this. Its skill-comply runs `claude -p` scenarios in a temp git repo with a local bare origin and a stub `gh`, at three levels of prompt support, and grades the tool-call trace against the expected steps. Its GateGuard study shows how to keep such a test honest: a placebo arm, a pass bar fixed before the run, scenarios that the baseline fails part of the time, and null results reported. Its pilot passed every session in every arm, 72 of 72, so it measured nothing.

Source: the comparison of ecc (github.com/affaan-m/ecc at commit 4adeee6) on 2026-12-07. The owner asked to "compile a list of interesting practices and takeaways that could be beneficial for the fstack setup", and picked this item from the list.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 One command runs scenarios against rules of global/CLAUDE.md and reports, for each rule, how many runs followed it
- [ ] #2 The verifier rule and the pocket rule each have a scenario whose prompt does not mention the rule
- [ ] #3 No run changes the fstack checkout, the user's settings or memory, or any remote
- [ ] #4 The README says how to run it, what one run costs, and what a result means when every scenario passes or every scenario fails
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision (2026-12-07): while building the harness, the worker may run at most 6 live claude -p sessions, on the default model. That is about one run of each scenario, enough to show the harness works for the verifier rule and the pocket rule. Not chosen: at most 2 sessions, or a dry run only.
<!-- SECTION:NOTES:END -->
