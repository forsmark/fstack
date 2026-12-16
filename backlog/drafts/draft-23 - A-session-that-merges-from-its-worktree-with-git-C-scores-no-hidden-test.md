---
id: DRAFT-23
title: A session that merges from its worktree with git -C scores no hidden test
status: Draft
assignee: []
created_date: '2026-12-16T13:01:37Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The eval sandbox denies `Bash(git -C *)` (SESSION_DENY in evals/lib/sandbox.mjs), so that git cannot reach another folder. A session that works in a worktree and merges with `git -C <sandbox repo> merge --no-ff <branch>` is refused, stops, and leaves its finished work on the branch. The harness runs the hidden tests on main, so the run scores 0 of the tests although the work passes them. In the control run of 2026-12-16 (`--without verifier --runs 2`), pocket-retention-without-verifier-1 scored 0/4 this way, and that one run made the whole quality gap of that scenario (+50 points). Its cost is also low because it stopped early. Options: allow git -C on the sandbox repo and its worktrees, run the hidden tests on the branch the session left, or mark such a run invalid. Output: /tmp/fstack-eval-control-2026-12-16.
<!-- SECTION:DESCRIPTION:END -->
