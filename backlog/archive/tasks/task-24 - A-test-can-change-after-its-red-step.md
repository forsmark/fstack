---
id: TASK-24
title: A test can change after its red step
status: Done
assignee:
  - '@worker-24'
created_date: '2026-12-16T10:03:05Z'
updated_date: '2026-12-17T08:56:38Z'
labels:
  - practice
dependencies: []
references:
  - plugins/spec-checks/skills/practice/references/apply.md
  - plugins/fstack/skills/affected-tests/SKILL.md
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The spec-checks apply practice builds each scenario in three steps: its test, the test going red, then the code (plugins/spec-checks/skills/practice/references/apply.md). The verifier's break list breaks the code and sees each test go red. Nothing stops an agent from changing a test after its red step, such as its expected value, so that the test matches wrong code. Such a test still goes red on a break, so the break list does not catch it. The owner asked on 2026-12-16: "can we make so that the implementation process freezes the upfront tests, such that an ai agent doesn't make tests pass by changing the test rather than fixing the code?" The protected-configs check of affected-tests already refuses a changed lint or TypeScript config, with a hash that the owner approves as the override.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The apply practice has the agent commit each scenario's test with its stub code at the red step, and that commit freezes the test
- [x] #2 The affected verify fails when a branch changes a frozen test, unless the owner approved the change, and its output names the test
- [x] #3 The verifier sees each test on the break list go red at the commit that froze it
- [x] #4 new-project sets the check up, and the update-project audit reports a repo that lacks it
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Design, decided before the build:

1. The red commit marks itself with a git trailer, one for each test file it froze: `Red-step: <path from the root>`, in the trailer block at the end of the message. The commit holds the test and the stub code that lets it run to its assertion. Nothing else freezes a test, so a freeze is never an accident. A trailer that names a file the commit does not change fails verify, so a typo cannot leave a test open unseen.
2. What is frozen: the lines that the red commit added or changed in the named file, against its parent. Not the whole file: the practice lets a later red step change an older test of the same file ("change the test that its entry names"), and lines from before the red step are not that scenario's. A later scenario that only adds lines, anywhere in the file, needs no approval.
3. What counts as a change: a frozen line that a later commit or the working tree changes or removes, whitespace too, read from `git diff -U0 --no-renames <red commit> -- <file>`: a removed line of the red commit's version that the red commit added. A deleted or renamed file counts as removed at its path, because the runner may no longer find it. A later red step that changes an earlier one's lines counts too. A mode change does not.
4. The owner approves with the line `<hash> <path> <date> <reason>` in scripts/verify/config-approvals.txt, the hash being `git hash-object` of the test file as it is now, or `deleted`. Same file and rules as the config approvals: the ask rules already guard it, the owner knows the line, only lines the branch adds count, and a later change of the file voids the approval.
5. Where: verify only, in the full and the affected run, before any command, and the list prints each frozen test with its red commit. A refused change fails the list and the run, which records no pass. Not in the merge hook: the owner decided on 2026-12-16 that the check lives in verify; and a branch cannot drop the check from its own verify without changing scripts/verify.mjs or scripts/verify/frozen-tests.mjs, which are protected configs that the merge hook refuses without approval. A branch that rewrites its history to drop a trailer leaves the base nothing to check either way; the verifier of criterion 3 catches that, as a test on the break list without a red commit fails.
6. The verifier finds the freezing commit with `git log --format='%h %s%n%(trailers:key=Red-step,valueonly)' <base>..<branch>`, or in the verify list, then runs each break-list test at that commit in a throwaway worktree and sees it go red on its assertion.

Not chosen: freezing whole files (blocks a later red step that changes an older test); freezing test blocks by title (needs a parser for each runner, and leaves helpers and top-level values open); a PreToolUse hook (the owner chose verify).

Build:
- [x] apply.md: commit the red step with its trailers; the verifier runs each break-list test at its red commit
- [x] templates/verify/frozen-tests.mjs and its test; verify.mjs runs it; record.test.mjs end-to-end tests; protected-configs.txt and guardPaths protect it
- [x] affected-tests SKILL.md and README.md
- [x] new-project SKILL.md and templates/AGENTS.md; update-project SKILL.md, audit.mjs and audit.test.mjs; fstack template lines

Fix round after the verifier and the review (2026-12-17):

- [x] A Red-step line that a blank line parts from the other trailers is no trailer. redSteps() also reads each commit's message for such lines, and verify fails on them (unmarked, not-a-trailer) with how to reword the commit. The docs show the trailer block and `git log -1 --format='%(trailers:key=Red-step,valueonly)'`.
- [x] A last line without a newline that a later line brings back with one counts as unchanged.
- [x] Approvals, choice: a committed approved version is the new base of the file. Its frozen lines are the red step's lines that it kept, mapped through the diff, and the lines that replaced them. Later additions pass; a change of those lines needs a new approval. An approved version that no commit since the red step holds stays an exact-hash approval. Why: it fixes the common case (the next scenario adds a test to an approved file) with a diff that git already gives, and the owner still sees every change of a frozen line.
- [x] A trailer that names a folder or no file of its commit is unmarked (no-file); hunks() starts anew at each `diff --git` line.
- [x] Imports, choice: code, not docs. A frozen one-line import that the diff replaces with an import from the same module naming each of its names counts as unchanged. Why: ESLint's no-duplicate-imports and import/no-duplicates --fix merge imports into the frozen line, and an agent cannot avoid that by hand; adding names to an import changes no assertion. A multi-line import, or any other module, still counts.
- [x] verifier.md runs each break-list test at the commit that froze it; briefs.md names that commit in the break list.
- [x] apply.md step 1 covers a change of a test frozen earlier on the branch, and a red step that only deletes lines.
- [x] A committed whitespace-only change is refused, in the test.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16: make this a task, with the check in the affected verify only. Not chosen: a PreToolUse hook that denies an Edit or Write of a frozen test at once; a draft; nothing. Related: DRAFT-7 (test configs can loosen a test run) and TASK-16 (the config guard before a merge).

AC1: plugins/spec-checks/skills/practice/references/apply.md:23-38: step 3 commits the test with its stub code and a 'Red-step: <path>' trailer for each test file; that commit freezes the lines it added or changed; later commits only add lines; a change needs the owner's approval.

AC2: templates/verify/frozen-tests.mjs, run by verify.mjs before any command in the full and the affected run. End-to-end tests in templates/verify/record.test.mjs:707 (edited frozen line: list and run exit 1, the output names the test, the commit and the line, and the run passes after the approval line), :741 (removed test file: exit 1, 'removed, not approved', approval hash 'deleted'), :756 (a later red step that only adds an import line and a test: passes with no approval, 'unchanged'). With main's verify.mjs in the scratch repo, all three fail (status 0 for the first two, no frozen-test line for the third); with the branch's they pass. Unit tests: templates/verify/frozen-tests.test.mjs, 18 pass. Template suite in a scratch repo: 271 pass, 0 fail (250 on main).

AC3: apply.md:89 puts on the break list each test with the commit that froze it and gives the git log command that lists red steps; apply.md:93 has the verifier check out that commit in a throwaway worktree and see the test go red on its assertion, and fails a test with no such commit; apply.md:101 'Done when the verifier saw each test on the break list go red at the commit that froze it, and on the break.' The verify list also names each frozen test with its red commit.

AC4: new-project copies the templates, so verify runs the check; templates/verify/protected-configs.txt:65 and guardPaths protect scripts/verify/frozen-tests.mjs; new-project/templates/AGENTS.md:28 has the section 'Frozen tests'; new-project/SKILL.md:155 says so. audit.mjs:681 adds the 'frozen-tests' check, :48 the rule 'rule-frozen-tests', :732 adds the file to VERIFY_RUNS, and templateCheck reports the missing files. audit.test.mjs 'a repo without the frozen-test check misses it' and 'a verify.mjs that names the frozen-test check only in a comment does not run it' fail on main's audit.mjs and pass now; the audit suite has 68 pass.

Fix round evidence (2026-12-17), after `git merge main` (e7b101b), code in 25b232f:
- Item 1: frozen-tests.test.mjs 'fails a Red-step line that git does not read as a trailer, and says how to fix the commit' and 'freezes a Red-step line in one block with the other trailers'; apply.md step 3, new-project/templates/AGENTS.md 'Frozen tests' and affected-tests/SKILL.md 'The red step' show the block and the check command.
- Item 2: 'passes a test added below a frozen last line that had no newline at the end'; 'marks a removed last line without a newline, and starts each file anew'.
- Item 3: 'takes a committed approved version as the new base, so later tests added to the file pass' and 'refuses a change of another frozen line after the approved version'.
- Item 4: 'fails a trailer that names a folder, or a path that is no file of the red step, with a clear message' and 'fails a trailer with a typo, as it names no file of the commit'.
- Item 5: 'passes a frozen import that a later import from the same module widens, as a lint fix merges them' (also refuses a dropped name and another module).
- Items 7, 8: apply.md step 1; 'fails a trailer that names a file the commit does not change, or only removes lines from'; the whitespace test now also commits the change.
- With 0ac698b's frozen-tests.mjs, 11 of the 27 unit tests fail, including every test of items 1 to 5; with the fix, 27 pass.
- Checks on the clean tree at 25b232f: template suite in a scratch repo 280 pass, 0 fail; audit.test.mjs 68 pass; plugins/spec-checks/test 304 pass with the main checkout's node_modules linked in for the run and removed after; scripts/*.test.mjs 67 pass; check-repo passes; `node evals/run.mjs --dry-run --without verifier` exits 0 and prints every cut, the verifier.md cut included, as before.

Last fix round (2026-12-17), code in be14c2c. Item 5 of the fix round (imports) failed the re-check: importOf mixed default, namespace and braced names in one list of local names, so a name could move between the default export and a named one and pass. This fix rests on its own tests; no further check follows.
- Imports: importOf now returns bindings, each the imported name paired with the local one (`default as foo`, `foo as foo`, `a as foo`, `* as ns`), with its type mark. Test 'refuses an import that switches a name between the default export and a named export' covers the four cases of the re-check plus `{ a as foo }` to `{ foo }`, `* as foo` to `foo`, and `type { Foo }` to `{ Foo }`. Test 'passes an import that keeps each binding and adds more, as a lint fix merges imports' keeps `{ foo }` to `{ foo, bar }` and four more merges passing. On 25b232f's code the refusal test fails (first case: `import foo from './x';` -> `import { foo } from './x';` passed); after the fix it passes.
- No base without a commit: test 'takes no approved version as a base that only the object store holds, as no commit holds it alone' writes the approved version with `git add`, checks the blob is in the store, commits that version plus a line, and asserts a refusal. It passes on the code; with the break that also accepts any blob that `git cat-file -e` finds, it fails (1 of 31).
- Indented trailer line: the stray-line regex allows leading whitespace. Test 'fails an indented Red-step line that git does not read as a trailer' fails on 25b232f's code and passes now.
- Checks on the clean tree at be14c2c: template suite in a scratch repo 284 pass, 0 fail; audit.test.mjs 68 pass; scripts/*.test.mjs 67 pass; check-repo passes; `node evals/run.mjs --dry-run --without verifier` exits 0 with every cut as before.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The red step of the apply practice now commits the test with its stub code and a `Red-step: <test file>` trailer, and that commit freezes the lines it added or changed. The affected verify (and the full one) runs templates/verify/frozen-tests.mjs before any command: it fails when a later commit or the working tree changes or removes a frozen line, or a trailer names a file its commit does not change, unless the owner approved the file with a `<hash> <path> <date> <reason>` line in config-approvals.txt. The list names each frozen test with its red commit, and each changed line. Adding tests to a frozen file needs no approval. The verifier runs each break-list test at the commit that froze it. The check lives in verify only, as the owner decided; frozen-tests.mjs is a protected config and a guard file, so the merge hook refuses a branch that changes it. new-project sets it up (templates, protected list, AGENTS.md section), and the update-project audit reports a repo without it (frozen-tests, file-verify/frozen-tests.*, verify-protected, rule-frozen-tests).

Checks on the clean tree: the template suite in a scratch repo, 271 pass; audit.test.mjs, 68 pass; plugins/spec-checks/test, 304 pass with the main checkout's node_modules (the worktree has none, and 16 TypeScript tests fail there for that reason only); scripts/*.test.mjs, 67 pass; check-repo passes; the eval dry run prints every cut, and none cuts apply.md.

Fix round: a Red-step line that is no trailer and a trailer that names no file now fail verify; a last line without a newline and a one-line import that only gains names count as unchanged; a committed approved version is the file's new base; verifier.md and briefs.md name the commit that froze each break-list test. Follow-up: the freeze does not see added lines that change a test, such as an early return, nor a helper outside the red step's lines; only the review sees them.
<!-- SECTION:FINAL_SUMMARY:END -->
