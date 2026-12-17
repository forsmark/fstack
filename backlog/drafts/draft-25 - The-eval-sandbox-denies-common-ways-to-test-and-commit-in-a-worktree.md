---
id: DRAFT-25
title: The eval sandbox denies common ways to test and commit in a worktree
status: Draft
assignee: []
created_date: '2026-12-17T07:13:21Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In the control run of 2026-12-17 (node evals/run.mjs --without verifier --runs 4, output /tmp/fstack-eval-control-2026-12-17-r4), the session pocket-retention-without-verifier-1 wrote the purge command and its tests in .worktrees/purge-command, then could not run the tests or commit. The sandbox denied npm --prefix <worktree> test (the scenario allows only Bash(npm test) and Bash(npm test *)), git -C <worktree> status (SESSION_DENY in evals/lib/sandbox.mjs) and the EnterWorktree tool. The work stayed uncommitted, so the hidden tests found nothing and the run scored 0/4. TASK-26 counts only committed branches. Five of the 16 runs hit one of these three denials. Options: allow npm --prefix <folder> test and EnterWorktree in the scenarios, replace the git -C deny rule with a check that allows git -C on a folder inside the sandbox, or count uncommitted work in a linked worktree when no branch holds new commits.
<!-- SECTION:DESCRIPTION:END -->
