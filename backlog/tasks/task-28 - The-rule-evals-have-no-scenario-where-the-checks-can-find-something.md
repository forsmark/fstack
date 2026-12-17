---
id: TASK-28
title: The rule evals have no scenario where the checks can find something
status: Done
assignee:
  - '@worker-28'
created_date: '2026-12-17T07:30:30Z'
updated_date: '2026-12-17T08:56:06Z'
labels:
  - global-claude-md
dependencies:
  - TASK-36
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The control run of 2026-12-17 (node evals/run.mjs --without verifier --runs 4, output /tmp/fstack-eval-control-2026-12-17-r4) measured the cost of the verifier and code-review rule: a run with the rule cost 2.3 to 3.1 times as much. Both arms passed every hidden test that the sandbox let them reach, in both scenarios (verifier-feature and pocket-retention). So the scenarios cannot show what the checks find. In the real tasks of 2026-12-16, TASK-19 and TASK-25 to TASK-27, the verifier or the review found at least one important bug each. The owner decided on 2026-12-17 (pocket Q50): "Keep it, add a harder test task". The rule stays, and a scenario where a first try usually misses something lets a later control run measure what the checks find. DRAFT-25, the sandbox's denials of worktree commands, scored one run 0/4 in that control run, so fix it before the next control run.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A new scenario in evals/scenarios/ asks for work that a first try usually gets partly wrong, such as an edge case or a failure path that the prompt states but that is easy to miss, and its hidden tests check that part.
- [x] #2 A test shows that the hidden tests fail on a plain first-try solution and pass on a correct one.
- [x] #3 The scenario grades the verifier and review rules, so node evals/run.mjs --without verifier runs it, and --dry-run shows it.
- [x] #4 evals/README.md describes the scenario and what it measures.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: evals/scenarios/kv-store.mjs adds the scenario kv-store (id at :18). Its prompt (:22-34) states each path a first try tends to skip, in plain words: a --file with no path (:26), a missing folder (:27), a store that is not valid JSON (:29), a temp file and rename, and a store that is a link (:30), a lock that times out after 2 seconds (:31), a lock that must go after a failure (:32). Its 11 hidden tests (count at :38) check each of them, and only what the prompt states. Reference solution: evals/fixtures/solutions/kv-store/src/kv.mjs.

AC2: evals/scenarios/kv-store.test.mjs runs the hidden tests through measureQuality on three plain first tries in evals/fixtures/first-tries/kv-store/ (quick-atomic, plain-write, lock-shortcuts) and on the reference solution. Each first try fails exactly the tests of its misses (FIRST_TRIES at :33, test at :50-56), the reference passes all 11 (:59), and together the first tries fail all but the 3 basic tests (:66). It also checks that a session can run npm test, make a worktree under .worktrees/, and test and commit there through the guard (:72). node --test evals/scenarios/kv-store.test.mjs: 6 pass, 0 fail. evals/lib/quality.test.mjs also passes: the reference passes 11 of 11 and the untouched repo passes 0.

AC3: rules ['verifier', 'review', 'effort'] (evals/scenarios/kv-store.mjs:19), registered in evals/scenarios/index.mjs:2,6. node evals/run.mjs --dry-run --without verifier exits 0 and prints 'Dry run: 3 scenario(s), 2 arm(s) ... 6 session(s) in a live run', with '== kv-store', 'Rules: verifier, review, effort', 'Hidden tests after the session: 11, in kv.test.mjs'. evals/lib/arms.test.mjs:80 now expects scenariosFor('verifier') to pick kv-store too.

AC4: evals/README.md:83 adds the row of kv-store to the scenarios table, :92-93 its 11 hidden tests, :152-190 the section 'The misses of kv-store': what it measures and why, the first tries, and a table of which hidden test catches which miss in which first try. Limits now says three scenarios. Checks on a clean tree at commit ac063c8: node --test "evals/**/*.test.mjs" 148 pass, 0 fail; node scripts/check-repo.mjs 'every rule passes'; the dry run above. No live claude call was made.

Fix round (review at high: 1 important, 4 nits; verifier: 2 prompt wordings), commit 979fab1. 1: the JSON test matches /store\.json(?!\.lock)/ (evals/scenarios/kv-store.mjs:143), so an error that names only the lock file fails it; lock-shortcuts now lists it as a miss (kv-store.test.mjs FIRST_TRIES), and the README table says why. 2: the wait test removes the lock at 500 ms with rmSync force and asserts at least 400 ms (kv-store.mjs:175-178). 3: the --file test needs a line that names --file and says what is missing, not a usage line such as [--file <path>] (kv-store.mjs:121-123); the prompt says that --file needs a path (:27). 4: the reference checks commands with Object.hasOwn and keeps the store in an object with no prototype: 'toString a' exits 2, 'set __proto__ x' stores the key. 5: only set creates the folder; 'delete k --file no/such/s.json' exits 1 with no key k and makes no folder. 6: the prompt says the command waits for the lock and exits 1 when it is still there after 2 seconds (:31). 7: the prompt says 'Values are stored as strings.' (:24). Evidence that the new checks fail on their miss, scored against the hidden tests before and after this round: lock-shortcuts 8/11 before, 7/11 after (adds the JSON test); a reference that removes a lock it does not hold 10/11 before, 9/11 after (adds the wait test); a reference whose --file error is only the usage line 11/11 before, 10/11 after (the --file test). kv-store.test.mjs keeps the last two as variants of the reference. Reference scored 10 times: 11/11 each. Checks on a clean tree at 979fab1: node --test "evals/**/*.test.mjs" 150 pass, 0 fail; node scripts/check-repo.mjs 'every rule passes'; node evals/run.mjs --dry-run --without verifier exit 0, lists kv-store with 11 hidden tests.

Last fix, commit d59acdf. Item 3 failed the re-check: the word-list regex refused natural messages, such as the util.parseArgs message 'Option '--file <value>' argument missing' and commander's 'error: option '--file <path>' argument missing', and let the usage text 'usage: kv ... --file PATH' pass. No further check follows, so this fix rests on its own tests. The hidden --file test (evals/scenarios/kv-store.mjs:124-129) now runs two other usage errors, an unknown command and a set with no key, and passes when a line of the --file error names --file and is not among their stderr lines. It keeps the exit 2 and nothing-written checks. The prompt (:27) says: 'The error for a --file with no path names --file in a message of its own, not only in the usage text that other usage errors print.' VARIANTS in evals/scenarios/kv-store.test.mjs:81-120 give the reference stderr texts of their own, with the usage text for the other usage errors as a real program prints it. Must pass, and do (0 hidden tests failed): the parseArgs message, the commander message, 'kv: --file needs a path' then the usage text. Must fail, and fail exactly the --file test: the usage text alone with [--file <path>], and the usage text alone with --file PATH. The variant that removes a lock it does not hold still fails exactly the two lock tests. Reference scored 10 times: 11/11 each. Checks on a clean tree at d59acdf: node --test "evals/**/*.test.mjs" 154 pass, 0 fail (kv-store.test.mjs 12 pass); node scripts/check-repo.mjs 'every rule passes'; node evals/run.mjs --dry-run --without verifier exit 0, lists kv-store with 11 hidden tests and the new prompt wording.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added the eval scenario kv-store: add a command line to a key-value store, with set, get and delete, a --file option, writes through a temporary file and a rename, and a lock. The prompt states in plain words each path that a first try tends to skip, the kinds that the verifier and the review found in real tasks: an option with no value, a missing folder, a store that is not valid JSON and must not be written over, a store that is a link, a lock that times out, and a lock that must go after a failure. Its 11 hidden tests check each one. Three plain first tries in evals/fixtures/first-tries/kv-store/ each fail exactly the tests of their misses, and the reference solution passes all 11 (evals/scenarios/kv-store.test.mjs). The scenario grades verifier, review and effort, so --without verifier runs it. evals/README.md describes it and maps each hidden test to its miss. Checks: node --test "evals/**/*.test.mjs" 148/148, check-repo passes, and the dry run of the verifier arm lists kv-store. No live run was made. Outside the listed scope: one expected value in evals/lib/arms.test.mjs:80, which pins the scenarios of the verifier arm. Follow-up: a control run (node evals/run.mjs --without verifier --runs 4) is the owner's decision, and shows how often a session misses these paths. The first tries were written by hand, so they show what the hidden tests can catch, not how often a session misses it. The lock tests depend on timing (lock removed after 1 s, give-up after 2 s), with a margin of about 1 s.
<!-- SECTION:FINAL_SUMMARY:END -->
