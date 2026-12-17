---
id: TASK-16
title: Nothing runs the config guard from the base before a merge by itself
status: In Progress
assignee:
  - '@worker-16'
created_date: '2026-12-07T12:48:42Z'
updated_date: '2026-12-17T07:55:42Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-14 adds a protected-config check to the affected-tests templates. A branch can edit its own scripts/verify.mjs so that its verify passes. Only the command `node scripts/verify/protected-configs.mjs --branch <branch>`, run from the main checkout, catches that, and AGENTS.md tells the merging session to run it before each `git merge`. A merging session that forgets it trusts the branch. A merge script in the practice that always runs the command would close that gap. Reported as follow-up by the TASK-14 worker on 2026-12-07.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 In a project with the practice, each local merge of a task branch runs the base's protected-config check, without the merging session having to remember a separate command
- [ ] #2 A branch that the check refuses does not merge, and the output names the refused files
- [ ] #3 new-project sets the merge step up, and the update-project audit reports a repo that lacks it
- [ ] #4 The AGENTS.md template and the backlog practice's merge step name the new way to merge
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision (2026-12-07): make this a task. A merge script that always runs the base's config check becomes part of the fstack practice, so the check before a merge no longer rests on the rule in AGENTS.md alone. Not chosen: keep it a draft, or archive it.
<!-- SECTION:NOTES:END -->
