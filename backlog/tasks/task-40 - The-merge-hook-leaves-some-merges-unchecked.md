---
id: TASK-40
title: The merge hook leaves some merges unchecked
status: In Progress
assignee:
  - '@worker-40'
created_date: '2026-12-17T08:58:38Z'
updated_date: '2026-12-17T09:08:15Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-16 added a prepare-commit-msg hook (plugins/fstack/skills/affected-tests/templates/verify/merge-hook.sh) that runs the protected-config check on each merge commit in the main checkout. The affected-tests SKILL.md section 'How far this holds' lists what it does not cover: a fast-forward merge, a fresh clone before the hook is installed, a set core.hooksPath, a merge in a linked worktree, and squash, rebase or cherry-pick. A project that already has its own prepare-commit-msg hook, such as one from husky, has no way to run both. Ideas from the TASK-16 worker on 2026-12-17: verify.mjs could install the hook when a clone lacks it; a chained hook could run both.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A clone without the merge hook, or with an older copy, gets the current hook, or its verify says so and names the install command
- [ ] #2 A fast-forward merge of a task branch into the base runs the protected-config check, or the practice prevents the fast-forward
- [ ] #3 A project with its own prepare-commit-msg hook, such as one from husky, runs both its hook and the merge hook
- [ ] #4 new-project, update-project and the affected-tests skill match what the code does
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Design: the merge hook installs itself, verify runs that install with the base's copy, the install sets merge.ff=false, and the hook chains to the project's own hook.

- One install: `sh scripts/verify/merge-hook.sh --install`, run from any checkout of the clone. git passes a hook a file path as its first argument, never `--install`. It writes into the repo's own hooks folder ($(git rev-parse --git-common-dir)/hooks), through a temp file and mv, so two verify runs at once do not race. It replaces an older copy (one whose first comment line is "# The merge hook."). It moves another tool's prepare-commit-msg into hooks/prepare-commit-msg.d/project. It sets merge.ff=false when merge.ff is unset, and pull.ff=only when pull.ff and pull.rebase are unset. It prints only what it changed. It exits 1 when git will not run the hook: core.hooksPath set, and no prepare-commit-msg there (or in its parent folder, as husky's .husky/) calls it. Then it names the line to add.
- Why the install lives in merge-hook.sh: one tested piece of code for new-project, update-project, a human and verify. No merge script: the TASK-16 decision stands.
- Criterion 1, verify installs (not fail): verify runs on each task, in linked worktrees too, and the hooks folder is shared, so one run in any worktree serves the main checkout. It installs the base ref's committed copy of scripts/verify/merge-hook.sh (git cat-file, from a temp folder it removes), never the branch's own copy, so a branch cannot install a hook that passes it. A failure, or the hooksPath case, prints a note that names the install command; it does not fail the run: the branch's code is not wrong, and CI never merges. The note and the install line stay out of the affected list, so the gate's hash does not change between --list and the run. A base without merge-hook.sh installs nothing, as on the update branch that adopts it.
- Criterion 2, merge.ff=false, set by the same install, so a fresh clone gets it from verify too. Not a post-merge hook: it runs after the fast-forward, cannot stop it, and fires on every git pull. pull.ff=only keeps git pull fast-forward (pull.ff overrides merge.ff for pull, tried on git 2.53) and matches git's own refusal of a divergent pull; it is set only when the project set neither pull.ff nor pull.rebase. The audit gets a merge-ff line. Gaps: an explicit --ff or --ff-only, and a merge.ff the project set.
- Criterion 3, chain: the hook runs its check, then each executable file in prepare-commit-msg.d beside it, in name order, with git's arguments, on every commit, and stops at the first that fails. With core.hooksPath (husky sets .husky/_), git reads no hook from the repo's own folder, so the project's hook calls the merge hook with one line: sh "$(git rev-parse --git-common-dir)/hooks/prepare-commit-msg" "$@". Gap: git runs the merged branch's copy of that file, so a branch that drops the line merges unchecked; the default list protects .husky/prepare-commit-msg, and the audit reports a calling file that the list leaves open.
Steps:
1. merge-hook.sh: --install, the chain; merge-hook.test.mjs: tests for criteria 1-3, red on main's code.
2. verify.mjs: install from the base; new fstack template line; protected-configs.txt: .husky/prepare-commit-msg.
3. audit.mjs: merge-hook states for the chain and hooksPath, merge-ff line; audit.test.mjs.
4. affected-tests SKILL.md and README; new-project SKILL.md and AGENTS.md template; update-project SKILL.md; backlog practice After the merge.
5. Checks: template suite in a scratch repo (TMPDIR empty after), audit test, backlog tests, scripts tests, check-repo, evals dry run.
<!-- SECTION:PLAN:END -->
