---
id: TASK-13
title: The 90% handoff has no section for what failed or for the next step
status: In Progress
assignee:
  - '@worker-13'
created_date: '2026-12-07T10:08:06Z'
updated_date: '2026-12-07T10:30:03Z'
labels:
  - usage-limits
dependencies: []
references:
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/commands/save-session.md
  - plugins/usage-limits/hooks/register.ts
ordinal: 3000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
At 90% of a usage window, usage-limits tells Claude to write a handoff with the mattpocock-skills handoff skill (plugins/usage-limits/hooks/register.ts:34-35). That skill fixes one section, suggested skills. It names no section for the approaches that were tried and failed, or for the exact next step. Without them, the next session can retry an approach that already failed, and it spends its start finding where the work stopped.

The ecc repo's /save-session command writes a file with fixed sections: What We Are Building, What WORKED (with evidence), What Did NOT Work (and why), What Has NOT Been Tried Yet, Current State of Files, Decisions Made, Blockers & Open Questions, and Exact Next Step.

Source: the comparison of ecc (github.com/affaan-m/ecc at commit 4adeee6) on 2026-12-07. The owner asked to "compile a list of interesting practices and takeaways that could be beneficial for the fstack setup", and picked this item from the list.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A handoff that Claude writes at the 90% notice holds each approach that was tried and failed, with the reason
- [ ] #2 The handoff holds the exact next step, and the state of the files that the work changed
- [ ] #3 The usage-limits tests pass and cover the change, and its README says what the handoff holds
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Keep the mattpocock-skills:handoff skill in the 90% notice, and name in the notice the three parts the skill leaves out: Tried and failed (each approach, with the exact reason), Next step (the exact next step), Files (each file the work changed, with its state). Ask for "none" in a part that has nothing, so an empty part reads as checked, not forgotten.
   Why keep the skill: it already fixes where the file goes (the OS temp folder, outside the repo), redaction, references instead of copies, and suggested skills. A second, full format in the notice would duplicate that and drift from it. The notice already depends on the skill, and the brief rules out editing it. The ecc sections Worked, Not tried yet, Decisions and Blockers stay out: the task asks for the three parts, and the skill's rule to reference specs, plans and issues covers decisions.
2. Tests first: one test per new part of the notice (failed approaches with reason, next step, files with state, none for an empty part). Run them on main's register.ts to see them fail, then change register.ts and see them pass.
3. README: say what the handoff holds, and fix the test command to the path that runs from the repo root.
4. Run claude plugin test plugins/usage-limits from the worktree root and node scripts/check-repo.mjs.
<!-- SECTION:PLAN:END -->
