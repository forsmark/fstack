---
id: TASK-40
title: The merge hook leaves some merges unchecked
status: Done
assignee:
  - '@worker-40'
created_date: '2026-12-17T08:58:38Z'
updated_date: '2026-12-17T09:58:02Z'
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
- [x] #1 A clone without the merge hook, or with an older copy, gets the current hook, or its verify says so and names the install command
- [x] #2 A fast-forward merge of a task branch into the base runs the protected-config check, or the practice prevents the fast-forward
- [x] #3 A project with its own prepare-commit-msg hook, such as one from husky, runs both its hook and the merge hook
- [x] #4 new-project, update-project and the affected-tests skill match what the code does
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: verify.mjs:389 placeMergeHook runs the base's committed copy of verify/merge-hook.sh with --install on each run, from a temp folder. merge-hook.test.mjs:490 (a fresh clone gets the hook from a task's worktree, and merge.ff=false), :503 (an older copy is replaced), :513 (the base's copy, not the branch's), :521 (core.hooksPath with no caller: verify says so and names `sh scripts/verify/merge-hook.sh --install`, and the run goes on), :531 (the gate still passes after a list that installed the hook). Red on main's code: the same file against main's templates fails :490, :503, :513, :521, :531 (27 of 30 fail, as main has no --install); by hand, main's verify --affected --list printed no merge-hook line and left no hook.

AC2: the install sets merge.ff=false (and pull.ff=only when the project set neither pull.ff nor pull.rebase). merge-hook.test.mjs:301 a plain git merge of a branch that could fast-forward makes a merge commit and the check refuses it; :327 git pull still fast-forwards; :342 a merge.ff, pull.ff or pull.rebase of the project is kept. audit.test.mjs:365 merge-ff line. Red on main's code: with main's hook installed by its header command, `git merge -m m work` printed 'Fast-forward (no commit created; -m option ignored)' and main took the loose tsconfig.json unchecked; :301 fails there.

AC3: merge-hook.sh:152 runs each executable file of prepare-commit-msg.d after the check; the install moves another tool's hook to prepare-commit-msg.d/project. merge-hook.test.mjs:373 (own hook runs on a plain commit and on a merge commit after the check), :385 (a refused merge stops first; a failing own hook stops the commit), :403 (refuses when .d/project is taken). husky: :434 with husky 9's layout (core.hooksPath .husky/_, runner h) and the line that the install names in .husky/prepare-commit-msg, both hooks run and a refused merge stops; :459 without the line the install exits 1 and names it. audit.test.mjs:346. Red on main's code: main's header install overwrote the repo's own hook (the commit after it lost 'own hook ran'), and refused with core.hooksPath set (exit 1).

AC4: affected-tests SKILL.md:85-110 (The merge hook: --install, what it does, the husky line, verify's install), :142 How far this holds, :293 AGENTS lines, :298 set-up step 9; README.md; new-project SKILL.md:143 install and the merge.ff check, templates/AGENTS.md:24; update-project SKILL.md:73-75 (differs for merge-hook and merge-ff), :148-156 items; audit.mjs:827 mergeHookCheck and :864 mergeFfCheck read the template's call line. The backlog practice's merge step still holds (git merge --no-ff), so it is unchanged. check-repo: every rule passes.

Fix round after the verifier and the review (2026-12-17). Owner's decision: verify installs the hook by itself, CI included. Merged main first, for TASK-38's record.test.mjs.
1. Concurrent installs: merge-hook.sh:81 takes the lock folder prepare-commit-msg.lock (100 tries of 0.1 s), :110 writes through a mktemp file in the hooks folder, :128 decides failure by the end state. verify.mjs calls placeMergeHook in one process only (:533, :553, :557, and :566 after holdHeavyLock). Tests: merge-hook.test.mjs:485 (8 rounds of two installs at once in a clone with a project hook: both exit 0, the project hook is kept, no temp or lock file is left), :667 (under the heavy lock, the note prints once). Red before the fix: :485 failed with 'b=1 ... mv: cannot stat .git/hooks/prepare-commit-msg', and :667 printed the note twice. By hand: 20 rounds of two verify --affected --list at once, from two worktrees of a clone with a project hook, had 0 bad rounds.
2. git pull: with no pull.ff set, the install sets pull.ff=only when pull.rebase is unset, sets pull.ff=true when pull.rebase is false in any spelling (git config --type=bool), and sets nothing for a rebase (merge-hook.sh:122). It reads every scope. Tests: merge-hook.test.mjs:355 (false/no/off/0/FALSE, then true/merges/interactive), :372 (the global config), :382 (a pull with pull.rebase=false fast-forwards). Red before: all three failed.
3. Another tool's hook moves to the sibling prepare-commit-msg.project (merge-hook.sh:196 runs it). The install refuses a symbolic link, a hook that uses $0, ${0 or basename, and a taken .project; then it exits 1 and asks the owner. The audit reports these as differs. Tests: merge-hook.test.mjs:456 (a hook that sources husky.sh beside it by $0 stays and still runs), :472 (a symlinked hook stays), plus audit.test.mjs 'a clone without the merge hook...'. Red before: both failed.
4. verify.mjs:393 installs only when the run's base is CONFIG.base. Test: merge-hook.test.mjs:652 (--base stack installs nothing; the next run with main does install). Red before: it installed stack's hook.
Nits: 5. the install's output (on install, and in the exit-1 message) and the audit detail name the husky limit and say to put the call line first; tests :550, :560. 6. core.hooksPath is read with --type=path in the install and the audit; tests :567 and audit.test.mjs. 7. The audit reads merge.ff with --type=bool, and handles only apart; audit.test.mjs. 8. verify says when the base's hook is older than --install, and names the command; test :678. 9. affected-tests SKILL.md (The merge hook, set-up step 9), new-project SKILL.md and update-project SKILL.md name every exit-1 case.
verify.mjs fstack template line: 57d0bfed18b6.
Checks on a clean tree: template suite in a scratch repo 312 pass, and TMPDIR stays empty; audit.test.mjs 70 pass; backlog tests 44 pass; scripts/*.test.mjs 67 pass; check-repo: every rule passes. No hook and no git config were set in the fstack repo.

Last fix (2026-12-17). 1. The install's lock wait reads MERGE_HOOK_LOCK_WAIT, in whole seconds (default 10, named in the hook's header; merge-hook.sh:82). merge-hook.test.mjs:485 makes .git/hooks/prepare-commit-msg.lock, runs the install with MERGE_HOOK_LOCK_WAIT=0, and expects exit 1, 'another install holds .git/hooks/prepare-commit-msg.lock', a hooks folder as it was, the project hook unchanged, the lock folder still there, and no merge.ff. With the lock dropped (until mkdir "$lock" changed to until true), the test failed in 10 of 10 runs; restored, it passes. 2. affected-tests SKILL.md:306 (set-up step 9) and new-project SKILL.md:146 name five exit-1 cases, the fifth a step that failed so the install did not finish; SKILL.md:105-106 split the lock from that case. verify.mjs is unchanged, so its fstack template line stays. Checks on a clean tree: template suite in a scratch repo with an empty TMPDIR 313 pass, TMPDIR empty after; audit.test.mjs 70 pass; check-repo every rule passes.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
A clone now gets the merge hook by itself, a merge that could fast-forward runs the check, and a project's own prepare-commit-msg hook runs beside it.

Design:
- `sh scripts/verify/merge-hook.sh --install` is the one install. It writes the hook into the repo's own hooks folder through a temp file and mv, and replaces an older copy. It moves another tool's prepare-commit-msg to prepare-commit-msg.d/project, which the hook runs after its check on every commit. It sets merge.ff=false, and pull.ff=only when the project set neither pull.ff nor pull.rebase. It prints only what it changed. It exits 1, naming the line to add, while core.hooksPath sends git to a folder whose prepare-commit-msg does not call the merge hook.
- verify installs rather than fails. It runs on each task, in linked worktrees too, and the hooks folder is shared. It installs the base's committed copy, never the branch's. A failed install prints a note with the install command and fails no run, because the branch's code is not wrong and CI never merges. The note stays out of the affected list, so the gate is unchanged.
- Fast-forward: merge.ff=false, set by the same install, so verify sets it in a fresh clone too. A post-merge hook was not chosen: it runs after the fast-forward, cannot stop it, and fires on each git pull. pull.ff=only keeps pulls fast-forward.
- husky: the project's .husky/prepare-commit-msg calls the installed hook with one line, which skips a clone without the hook. git runs the merged branch's copy of that file, so the default list now protects .husky/prepare-commit-msg. SKILL.md lists the gap.
- The audit gets a merge-ff line. The merge-hook line now reports another tool's hook as missing (the install chains it), a core.hooksPath hook without the call as differs, and a calling file in the repo that the list leaves open as missing.
- verify.mjs carries the new line fstack template 18b4409a21c9.
- The TASK-16 decisions stand: prepare-commit-msg, the repo's own hooks folder, and no merge script.

Checks on a clean tree (bc97389 and the docs commit): template suite in a scratch repo 301 pass (284 before), and merge-hook.test.mjs alone leaves TMPDIR empty; audit.test.mjs 70 pass; backlog tests 44 pass; scripts/*.test.mjs 67 pass; check-repo every rule passes; evals dry run --without verifier exits 0 (the backlog practice is unchanged).

Follow-up:
(1) record.test.mjs leaves four verify-records-* folders in TMPDIR (TASK-38's scope).
(2) A husky branch that drops the call line merges unchecked. Only its own verify, through the protected list, and the review see it.
(3) An explicit --ff/--ff-only, a merge before the clone's first verify, a merge in a linked worktree, and squash, rebase or cherry-pick stay unchecked, as SKILL.md says.
<!-- SECTION:FINAL_SUMMARY:END -->
