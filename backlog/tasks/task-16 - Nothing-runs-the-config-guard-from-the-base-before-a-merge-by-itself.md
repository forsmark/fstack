---
id: TASK-16
title: Nothing runs the config guard from the base before a merge by itself
status: In Progress
assignee:
  - '@worker-16'
created_date: '2026-12-07T12:48:42Z'
updated_date: '2026-12-17T08:07:29Z'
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
- [x] #1 In a project with the practice, each local merge of a task branch runs the base's protected-config check, without the merging session having to remember a separate command
- [x] #2 A branch that the check refuses does not merge, and the output names the refused files
- [x] #3 new-project sets the merge step up, and the update-project audit reports a repo that lacks it
- [x] #4 The AGENTS.md template and the backlog practice's merge step name the new way to merge
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Choice: a git hook, not a merge script, and no script beside it.
- The hook: verify/merge-hook.sh, installed as the clone's prepare-commit-msg hook in the repo's own hooks folder (git rev-parse --git-path hooks). It runs HEAD's committed copy of protected-configs.mjs, from a temporary folder with --as, on each commit that MERGE_HEAD names, in the main checkout only.
- Why prepare-commit-msg and not pre-merge-commit: tried on git 2.53. pre-merge-commit sees no MERGE_HEAD, is skipped by --no-verify, and does not run on the git commit that ends a conflicted merge. prepare-commit-msg runs on the merge commit, on that git commit, and with --no-verify, and MERGE_HEAD is there each time.
- Why not core.hooksPath to a versioned folder: tried. git looks the hook up after the merge wrote the branch's files, so a branch that edits its copy of the hook runs its own copy. The hook must live in the git folder, which no branch changes.
- Why HEAD's copy from a temp folder: the working tree holds the merged files when the hook runs. protected-configs.mjs gets --as <path>, which runs a copy outside the checkout only when its text equals the base's copy at that path.
- Why no merge script: it is one more command that the session must remember in place of git merge, which is the gap this task closes. Gaps the hook leaves (fast-forward, fresh clone, core.hooksPath, linked worktree, squash) go in How far this holds; the audit reports a missing hook and core.hooksPath.
Steps:
1. merge-hook.sh and merge-hook.test.mjs; --as in protected-configs.mjs with a test; merge-hook.sh in the list and guardPaths.
2. affected-tests SKILL.md: The merge hook, set-up step, How far this holds, the exit-2 wording for a throw.
3. new-project SKILL.md installs the hook and checks it; AGENTS.md template names the hook.
4. audit.mjs: merge-hook line, rule-config-merge reads merge-hook.sh; tests.
5. update-project SKILL.md: merge-hook items; backlog practice After the merge names the hook.
6. Checks: template suite in a scratch repo, audit test, backlog tests, check-repo, evals dry run.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision (2026-12-07): make this a task. A merge script that always runs the base's config check becomes part of the fstack practice, so the check before a merge no longer rests on the rule in AGENTS.md alone. Not chosen: keep it a draft, or archive it.

AC1: plugins/fstack/skills/affected-tests/templates/verify/merge-hook.test.mjs:111 passes a plain `git merge --no-ff` through the installed hook, and plugins/fstack/skills/affected-tests/templates/verify/merge-hook.test.mjs:95, :124, :141, :156 show the check runs on the merge commit, with --no-verify, and on the git commit after a conflict. Template suite in a scratch repo: 223 pass.

AC2: plugins/fstack/skills/affected-tests/templates/verify/merge-hook.test.mjs:95 asserts the merge exits non-zero, HEAD stays, and the output holds '  tsconfig.json: changed, not approved'. With the hook body replaced by exit 0 (the state before this change: no check on a merge), that test and 4 others fail: tests 8, pass 3, fail 5.

AC3: plugins/fstack/skills/new-project/SKILL.md:140 installs the hook and :162 checks it. plugins/fstack/skills/update-project/scripts/audit.mjs:797 mergeHookCheck reports missing, old, differs (foreign hook, core.hooksPath) and a hook that is not executable; audit.test.mjs:289 covers each. update-project SKILL.md has the merge-hook items.

AC4: plugins/fstack/skills/new-project/templates/AGENTS.md:23-24 and the Branches and merges line name the merge hook; plugins/backlog/skills/practice/SKILL.md:121 (After the merge) names it, with git merge --abort and --no-ff. audit rule-config-merge now reads merge-hook.sh.
<!-- SECTION:NOTES:END -->
