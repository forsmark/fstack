---
id: TASK-26
title: A session that merges from its worktree with git -C scores no hidden test
status: Done
assignee:
  - '@worker-26'
created_date: '2026-12-16T13:01:37Z'
updated_date: '2026-12-16T13:20:55Z'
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
- [x] #1 When a session leaves its new commits on a branch and main holds none of them, the hidden tests run on that branch, and the report line says that the work is not merged.
- [x] #2 A session still cannot run git on a folder outside its sandbox.
- [x] #3 Tests of run.mjs with the fake claude cover a session that leaves its work on a branch and a session that merges it.
- [x] #4 evals/README.md says where the hidden tests run, and how the report marks work that is not merged.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. quality.mjs: when main gained no commit and another branch holds commits main lacks, run the hidden tests on that branch (newest commit first), from its worktree or its last commit; return it as quality.unmerged.
2. run.mjs: the repo line of the report says the work is not merged.
3. fake-claude: FAKE_CLAUDE_WORK commits in a worktree, FAKE_CLAUDE_MERGE merges it; run.test.mjs and quality.test.mjs cover both.
4. README: where the hidden tests run, and the report line.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-16 (pocket Q46, option a): fix the eval, then run --without verifier --runs 4 after the owner's go.

AC1: evals/lib/quality.mjs:55 (repoState picks the unmerged branch), :97 (copyWork), evals/run.mjs:219,248 (report line). Test evals/run.test.mjs:79 passes with the fix (hidden tests 4/4, line 'repo after the session: branch main, 0 new commit(s) on main. Work not merged: the hidden tests ran on branch work, whose 1 commit(s) main lacks'). With quality.mjs and run.mjs stashed to the code before the fix, the same test fails: 'pocket-retention-1 [arm installed]: valid, $0.42, 9 turns, hidden tests 0/4' and 'repo after the session: branch main, 0 new commit(s) on main' (node --test evals/run.test.mjs: pass 15, fail 2).

AC2: evals/lib/sandbox.mjs is unchanged, and SESSION_DENY still holds 'Bash(git -C *)', 'Bash(git --git-dir*)' and 'Bash(git --work-tree*)' (sandbox.mjs:161-163); evals/lib/sandbox.test.mjs:182 asserts them and passes. The harness itself runs git outside the session, so the fix needs no change to the deny rules.

AC3: evals/run.test.mjs:79 (a fake session commits the solution on branch work in .worktrees/work and does not merge: 4/4 and the not-merged line) and evals/run.test.mjs:90 (the same session merges with --no-ff: 4/4, 'branch main, 2 new commit(s) on main', no not-merged note). Fake claude: FAKE_CLAUDE_WORK and FAKE_CLAUDE_MERGE in evals/fixtures/fake-claude.mjs. Unit tests evals/lib/quality.test.mjs:118 (newest branch wins; a branch with no worktree is read from its last commit, and the repo's HEAD, index and status stay) and :143 (main gained a commit: the repo is tested).

AC4: evals/README.md:105-127, 'Where the tests run' and the report line with 'Work not merged', in The hidden tests section.

Checks on a clean tree at 112e89e: node --test "evals/**/*.test.mjs": tests 92, pass 92, fail 0 (88 before, plus 4). node scripts/check-repo.mjs: every rule passes.

Fix round after review (commit 3ced5c5). (1) When main gained no commit but the main checkout holds a change outside the folders of linked worktrees, the hidden tests run on the repo, and the report names the branch that main lacks: evals/lib/quality.mjs checkoutChanged and repoState; tests evals/lib/quality.test.mjs 'when the main checkout holds changes...' and 'a linked worktree in the main checkout is no change of it...' (.worktrees/work and .claude/worktrees/work). On the code before the fix (48f69b4) the first fails with 0 !== 4. (2) Branches are read by %(refname) and full refs, with a catch per branch: test 'a branch whose short name is ambiguous still counts...' (tag work, branch origin/main). On 48f69b4 the tag case fails with unmerged.branch undefined, and a script with the old quality.mjs gave {passed:0, unmerged:null} for a branch origin/main that holds the solution. (3) A branch whose tree differs from main's wins; the report counts the others. (4) A failure to set up the tests keeps branch, mainCommits and unmerged in the result. (5) Partly merged work: main is tested and the repo line names the branch (unmerged.tested false). (6) Code-unit comparison of refs. (7) Branch asserted before the folder. (8) README: detached HEAD commits do not count. README 'Where the tests run' covers 1, 3, 5 and 8. Report line test: evals/run.test.mjs 'the repo line names a branch that main lacks...'.

Checks on a clean tree at 3ced5c5: node --test "evals/**/*.test.mjs": tests 97, pass 97, fail 0. node scripts/check-repo.mjs: every rule passes.

Two more tests (commit 2931839) in evals/lib/quality.test.mjs: the tie rule ('of two branches alike in all but the name...': B wins over a; with localeCompare in place of byCode it fails, actual 'a') and a branch git cannot read ('a branch that git cannot read drops out alone...': a ref to a commit with a missing parent next to branch work; with one shared catch around the loop it fails, actual undefined). On a clean tree at 2931839: node --test "evals/**/*.test.mjs" tests 99, pass 99, fail 0; node scripts/check-repo.mjs every rule passes.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
A session that commits in a worktree and cannot merge (the sandbox denies git -C) no longer scores 0. When main gained no commit, the main checkout holds no change outside the folders of linked worktrees, and another branch holds commits that main lacks, the hidden tests run on that branch: on its worktree when one has it checked out, else on its last commit through a temporary index. Of several branches, one whose tree differs from main's, then the newest commit, then more commits, then by name. Branches are read by full ref, and one that git cannot read drops out alone. The report's repo line names the branch: 'Work not merged: the hidden tests ran on branch <b>, whose <n> commit(s) main lacks', or, when the tests ran on the repo (main gained commits, or the main checkout holds changes), 'The hidden tests ran on the repo, and branch <b> holds <n> commit(s) that main lacks', with the count of other such branches. run.json holds quality.unmerged with tested. A failure to set up the tests keeps the repo state. The git -C deny is unchanged. Tests: 97 pass. Risks and follow-up: such a run counts as valid with its full score, so the comparison does not separate merged from unmerged work beyond the per-run line; any untracked file in the main checkout, such as a build output, makes the tests run on the repo; work never committed in a worktree still does not count.
<!-- SECTION:FINAL_SUMMARY:END -->
