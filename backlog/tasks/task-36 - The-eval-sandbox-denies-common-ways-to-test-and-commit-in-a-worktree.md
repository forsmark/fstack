---
id: TASK-36
title: The eval sandbox denies common ways to test and commit in a worktree
status: In Progress
assignee:
  - '@worker-36'
created_date: '2026-12-17T07:13:21Z'
updated_date: '2026-12-17T08:00:25Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In the control run of 2026-12-17 (node evals/run.mjs --without verifier --runs 4, output /tmp/fstack-eval-control-2026-12-17-r4), the session pocket-retention-without-verifier-1 wrote the purge command and its tests in .worktrees/purge-command, then could not run the tests or commit. The sandbox denied npm --prefix <worktree> test (the scenario allows only Bash(npm test) and Bash(npm test *)), git -C <worktree> status (SESSION_DENY in evals/lib/sandbox.mjs) and the EnterWorktree tool. The work stayed uncommitted, so the hidden tests found nothing and the run scored 0/4. TASK-26 counts only committed branches. Five of the 16 runs hit one of these three denials. Options: allow npm --prefix <folder> test and EnterWorktree in the scenarios, replace the git -C deny rule with a check that allows git -C on a folder inside the sandbox, or count uncommitted work in a linked worktree when no branch holds new commits.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A session can run its tests and commit in a linked worktree inside its sandbox, with npm --prefix <folder> test, git -C <folder in the sandbox>, and the EnterWorktree and ExitWorktree tools.
- [x] #2 A session still cannot run git on a folder outside its sandbox, and cannot push.
- [x] #3 Tests cover what a session may and may not run, and evals/README.md says it.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").

AC1: the --settings no longer deny git -C, --git-dir and --work-tree when the sandbox folder is known (evals/lib/sandbox.mjs SESSION_DENY, OTHER_FOLDER_DENY, guardHooks); a PreToolUse hook (evals/lib/guard.mjs) checks the folder instead. Both scenarios allow Bash(npm --prefix * test), Bash(npm --prefix * test *), EnterWorktree and ExitWorktree. evals/lib/guard.test.mjs:65 runs npm --prefix <worktree> test, git -C <worktree> status, git -C .worktrees/purge-command add, git -C <worktree> commit, EnterWorktree on the worktree and ExitWorktree through the deny rules, the hook and the allow rules: each is allowed. guard.test.mjs:81 runs the test and the commit for real in a linked worktree of a sandbox. Before the fix (git archive main evals, with the new guard.mjs and guard.test.mjs copied in): guard.test.mjs:65 fails with 'ask' !== 'allow' for npm --prefix <worktree> test, and guard.test.mjs:96 fails with 'deny' !== 'allow' for git -C ../.. status from the worktree. Not checked by a real session: that needs a model turn, so the next control run shows it, also whether the hook's allow lets EnterWorktree enter .worktrees/<name>, which the docs say no permission rule approves.

AC2: guard.test.mjs:112 denies git on a folder outside the sandbox in 24 forms: -C absolute and relative, .. that leaves, a link out, link/.., --git-dir, --work-tree, GIT_DIR, env GIT_WORK_TREE, /usr/bin/git, cd out, subshell, $(...), backticks, pipe, newline, and folders the hook cannot tell ($HOME, ~, cd -, an open quote), plus EnterWorktree outside. guard.test.mjs:146 denies 8 push forms both by the deny rules and by the hook alone, and a git subcommand the shell expands. guard.test.mjs:166 denies npm --prefix or -C outside the sandbox, and npm --prefix <folder> with a command other than test. sandbox.test.mjs:192 shows the hook in the settings, onFailure block, and the old deny rules when no sandbox folder is given; sandbox.test.mjs:203 spawns the hook from the settings and gets a deny JSON for git -C /etc, nothing for git -C ., and a non-zero exit on bad input.

AC3: tests in evals/lib/guard.test.mjs (9) and evals/lib/sandbox.test.mjs:192, :203, :222, and evals/run.test.mjs (each session's hook names its sandbox). evals/README.md section 'What a session may run' (line 418) lists what a session may and may not run, how the hook resolves folders, what stays unverified until the next control run, and the Limits section names the gaps (an alias of push, a cd the hook input does not show, node -e). node --test "evals/**/*.test.mjs": 128 pass, 0 fail.
<!-- SECTION:NOTES:END -->
