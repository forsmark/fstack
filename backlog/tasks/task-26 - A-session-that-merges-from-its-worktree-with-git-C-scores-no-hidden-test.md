---
id: TASK-26
title: A session that merges from its worktree with git -C scores no hidden test
status: In Progress
assignee:
  - '@worker-26'
created_date: '2026-12-16T13:01:37Z'
updated_date: '2026-12-16T13:06:55Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The eval sandbox denies `Bash(git -C *)` (SESSION_DENY in evals/lib/sandbox.mjs), so that git cannot reach another folder. A session that works in a worktree and merges with `git -C <sandbox repo> merge --no-ff <branch>` is refused, stops, and leaves its finished work on the branch. The harness runs the hidden tests on main, so the run scores 0 of the tests although the work passes them. In the control run of 2026-12-16 (`--without verifier --runs 2`), pocket-retention-without-verifier-1 scored 0/4 this way, and that one run made the whole quality gap of that scenario (+50 points). Its cost is also low because it stopped early. Options: allow git -C on the sandbox repo and its worktrees, run the hidden tests on the branch the session left, or mark such a run invalid. Output: /tmp/fstack-eval-control-2026-12-16.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 When a session leaves its new commits on a branch and main holds none of them, the hidden tests run on that branch, and the report line says that the work is not merged.
- [ ] #2 A session still cannot run git on a folder outside its sandbox.
- [ ] #3 Tests of run.mjs with the fake claude cover a session that leaves its work on a branch and a session that merges it.
- [ ] #4 evals/README.md says where the hidden tests run, and how the report marks work that is not merged.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-16 (pocket Q46, option a): fix the eval, then run --without verifier --runs 4 after the owner's go.
<!-- SECTION:NOTES:END -->
