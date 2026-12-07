---
id: TASK-13
title: The 90% handoff has no section for what failed or for the next step
status: In Progress
assignee:
  - '@worker-13'
created_date: '2026-12-07T10:08:06Z'
updated_date: '2026-12-07T10:29:34Z'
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
