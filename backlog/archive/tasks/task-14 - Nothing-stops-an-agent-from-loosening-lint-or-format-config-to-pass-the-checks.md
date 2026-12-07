---
id: TASK-14
title: Nothing stops an agent from loosening lint or format config to pass the checks
status: Done
assignee:
  - '@worker-14'
created_date: '2026-12-07T10:08:06Z'
updated_date: '2026-12-07T12:54:11Z'
labels:
  - practice
dependencies: []
references:
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/scripts/hooks/config-protection.js
  - plugins/spec-checks/lib/checks/common.mjs
ordinal: 4000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In a project with the fstack practice, the verify runs the lint and typecheck commands. An agent whose change fails them can edit eslint.config.*, the Prettier config or tsconfig.json instead of the code, and nothing in the practice notices. spec-checks already holds its own baselines to the base branch (plugins/spec-checks/lib/checks/common.mjs:47-59), but no such rule covers lint, format or compiler config.

The ecc repo's config-protection.js hook blocks edits to existing ESLint, Prettier, Biome, Stylelint, Ruff, ShellCheck and markdownlint configs, and lets an agent create a new one. Its stated reason: "Agents frequently modify these to make checks pass instead of fixing the actual code." It leaves tsconfig.json out on purpose.

Source: the comparison of ecc (github.com/affaan-m/ecc at commit 4adeee6) on 2026-12-07. The owner asked to "compile a list of interesting practices and takeaways that could be beneficial for the fstack setup", and picked this item from the list.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 In a project with the practice, a change that loosens an existing lint, format or compiler config is refused or held for the owner before it merges
- [x] #2 A first config, and a change that the owner approves, still go through
- [x] #3 When the guard is part of the project practice, new-project sets it up and the update-project audit reports a repo that lacks it
- [x] #4 The docs say which files the guard covers, and why tsconfig.json is in or out
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
The owner answers questions Q1 to Q5 before the build. Each question names the recommended option. The build steps after them assume the recommendations.

Q1. How the owner approves a config change.
- A (recommended): a hash-bound approvals file, scripts/verify/config-approvals.txt. Each line holds the git blob hash of the approved content, the path, the date and the reason. A changed protected file passes when a line names its path and its current hash. An approved file that changes again waits again. A deleted file is approved with "deleted" in place of the hash.
- B: a commit trailer on the branch, "Config-Approved: <path> <hash>", as Spec-Gate does for a proposal. It binds the same way and adds no file. Nothing can keep an agent from writing a commit message, so B cannot get the permission prompt of A.
- C: an approval that the owner signs: a signed commit or tag, checked with git verify-commit against an allowed-signers file at the base. It holds only when the key needs the owner's touch or passphrase each time, because an agent runs as the same user. Heavy to set up.
- D: a verify flag or variable, such as --approve-config. Any agent can pass it.
How an agent is kept from approving its own change:
1. A rule in AGENTS.md: a worker never writes an approval. The session that talks with the owner writes it only after the owner's own message says yes to that file, and names it in its report. The global CLAUDE.md already says that no agent message is the owner's consent.
2. Visibility: --list and verify print each protected change and its approval line. The approval is a line in the branch's diff, so the review before the merge sees it beside the config change.
3. A permission prompt, in the project's .claude/settings.json: permissions.ask holds Edit(scripts/verify/config-approvals.txt). An Edit or Write of the file then asks the owner, also in auto mode (Claude Code docs: an explicit ask rule still forces a prompt in auto mode).
How far it goes: a Bash write such as echo >> matches no Edit rule. Only the Claude Code sandbox, with sandbox.filesystem.denyWrite on the file, stops that. fstack sets up no sandbox (DRAFT-4). Without it, 1 to 3 keep an honest agent from approving itself and show a dishonest one at the merge review. With the sandbox, only the owner's answer to a prompt writes an approval. The ask rule prompts in every mode, bypassPermissions too, and a -p run denies the call (corrected after review: the permission-modes docs list tools matched by an explicit ask rule under "Actions no mode auto-approves"). The gap open in every mode is a write through Bash or a script.
Recommendation: A with 1 and 2. new-project writes the ask rule of 3 into the project's .claude/settings.json, and update-project adds it when the owner says yes. The sandbox stays with DRAFT-4.

Q2. Which files the check protects, and how a project changes the list.
Default list, at any depth, tracked files only:
- ESLint: eslint.config.* (also shared files such as eslint.config.base.mjs), .eslintrc*, .eslintignore.
- Prettier: .prettierrc*, prettier.config.*, .prettierignore, .editorconfig (Prettier reads it).
- TypeScript: tsconfig*.json, such as tsconfig.base.json and tsconfig.build.json.
- The guard itself: scripts/verify.mjs (its CONFIG.checks runs lint and typecheck, so dropping a step is the same loosening), the check's module and the list file. scripts/verify/affected.mjs stays out: workers add EXTRA_TESTS entries there as routine work, and the full verify runs every test anyway.
- package.json, by key only: eslintConfig, prettier, and the scripts lint, typecheck and format. Options: (a) these keys (recommended), because "lint": "eslint . || true" is the cheapest loosening; (b) leave package.json out, as ecc leaves out pyproject.toml, and name the gap in the docs. The whole file stays out, because dependencies change in most branches.
- Out by default: turbo.json, Vite, Vitest, Jest and Playwright configs. Editing them is ordinary work. A project can add them.
tsconfig.json: (a) in, the whole file (recommended). The typecheck is one of the checks verify runs, and strict: false, noImplicitAny: false, skipLibCheck or a wider exclude passes it without fixing the code. ecc leaves tsconfig out because its edits are ordinary work. The cost here: each edit of an existing tsconfig waits for the owner. (b) in, by key: compilerOptions, extends, include, exclude, files. Needs a JSONC parser in a template that uses no packages, for little gain. (c) out, as ecc.
How a project changes the list: scripts/verify/protected-configs.txt, one glob per line, with # comments, and "<glob> <key> <key>" for a key-level entry. The check reads the list as it is at the merge base, not on the branch, so a branch that shortens the list changes nothing for its own run. The list protects itself, so a change to it waits for the owner too.

Q3. Any change, or only a loosening one.
- A (recommended): refuse every change to a protected file that exists at the merge base: an edit, a delete, a rename, a mode change. ESLint and Prettier configs are code. Telling a loosening from a tightening needs the resolved config of each file, from eslint --print-config or tsc --showConfig, with the tools installed, and still misses an ignore list or a plugin version. A tightening is rare and cheap for the owner to approve, and an agent cannot argue past a rule that does not classify.
- B: tightening passes and loosening waits. Only tsconfig flags can be read with any confidence.
- C: refuse known loosening text only, such as "off" or strict: false. Easy to miss.
New protected files:
- a (recommended): a new protected file passes when the merge base holds no file that the list protects. That covers the repo's first configs, such as the first change after new-project. Once the repo has one, a new protected file waits too: a nearer config replaces or extends the one above it. A new eslint.config.mjs in a package replaces the root config there under turbo, and a new package tsconfig.json can set strict: false. This reads criterion 2's "a first config" as the repo's first. Its cost: a new workspace package's configs wait for the owner.
- b: every new file passes, as in ecc. A nearer config can then loosen one package unseen.

Q4. Where the check lives.
- A: inside verify.mjs. One file, but verify.mjs carries CONFIG and the template hash line, and grows hard to test alone.
- B (recommended): its own template files in affected-tests: scripts/verify/protected-configs.mjs (the check), scripts/verify/protected-configs.test.mjs, the list scripts/verify/protected-configs.txt and the empty scripts/verify/config-approvals.txt. verify.mjs runs it first, before CONFIG.checks, in the full and the affected run. --list prints its result, so the list's hash, and with it the gate, covers it. Projects do not edit the module, so the audit compares it byte for byte, as it does heavy-lock.mjs. The list and the approvals are the project's own files: the audit checks only that they exist. A pass record is written only after the check passed, so a merge step that skips verify by the record stays covered.
- C: spec-checks. It has baselineAtBase and baseRefs and vendors to tools/, but it is about OpenSpec and opts in through openspec/checks.json. A repo with verify and no OpenSpec would lack the guard, and the owner's decision says the affected verify fails.

Q5. How a repo that adopts the practice starts.
- A (recommended): when the merge base has no protected-configs.txt, the check passes and says so: "the base has no protected-config list: this branch adopts the check, so it checks no config change". This is the rule of baselineAtBase in spec-checks. Configs already in the repo are no change, so they never fail. Only edits after the adoption merges count. The adoption branch may itself change a config, such as adding .claude/worktrees/ to the ESLint ignores, and the update-project report names each such change for the owner. In new-project, the first commit holds the list and no config. The first stack change adds the configs as new files, which pass by Q3 rule a. A branch made before the adoption is checked once it merges the base in: verify records a pass only on a branch that holds the newest base commit.
- B: the adoption branch writes an approval line for every existing config. Noise, and no gain: existing files are no change.
- C: a one-off flag for the first run. Any later branch can pass it too.

Build steps, after the answers:
1. affected-tests templates: verify/protected-configs.mjs (parse the list at the merge base, find the protected files changed since it, match approvals by blob hash, the no-list and first-config rules, the package.json keys), the default protected-configs.txt, an empty config-approvals.txt with a header, and protected-configs.test.mjs: unit tests and runs in a temp git repo for an edit refused, an approved hash passing, an edit after the approval refused, a delete and a rename refused, a first config passing, a later new config waiting, a base without the list passing with its note, a branch's own list change not changing its run, and a package.json key change.
2. verify.mjs runs the check first and prints it in the list. New fstack template line. record.test.mjs gets an end-to-end test of an unapproved config change failing verify and showing in --list, and its new line.
3. affected-tests SKILL.md and README: a section on protected configs that says which files, why tsconfig.json is in, how the owner approves, how a project changes the list, and the limits: inline eslint-disable, @ts-ignore and @ts-nocheck in code, configs off the list, and a Bash write to the approvals file without the sandbox.
4. new-project: SKILL.md step 8 and step 12, templates/AGENTS.md rule lines (a worker never writes an approval; when verify refuses a config change, fix the code or ask the owner), and the ask rule of Q1 in a project .claude/settings.json.
5. update-project: audit.mjs reads the new templates (the module byte for byte, the list and the approvals present or missing) and an AGENTS.md rule line; audit.test.mjs covers each; SKILL.md says how an existing repo adopts the check, as in Q5.
6. Checks: node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs; the templates copied into a scratch git repo with node --test "scripts/**/*.test.mjs" there; node scripts/check-repo.mjs; node --test "scripts/**/*.test.mjs".

Follow-up, outside this task: inline disables in code (eslint-disable, @ts-expect-error, @ts-nocheck) could get a count baseline; test configs that loosen a run (passWithNoTests, coverage thresholds); the sandbox of DRAFT-4.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision (2026-12-07): a verify check. The affected verify fails when a branch changes a protected lint, format or compiler config without the owner's approval. The practice changes with it: new-project, update-project and the affected-tests templates. How the owner approves a change is for the plan. Not chosen: a mod that asks before an Edit or Write, which misses edits through Bash, and both together.

Owner decision (2026-12-07): accept the plan's five recommendations as written. Q1: an approvals file, scripts/verify/config-approvals.txt, with the blob hash; the AGENTS.md rule; the printed approvals; and an ask rule in the project's .claude/settings.json. Q2: the default list as planned, tsconfig*.json in full, the lint keys of package.json, the guard's own files, read at the merge base. Q3: refuse every change to an existing protected file; a new protected file passes only while the merge base has none. Q4: its own affected-tests template module, run first by verify.mjs. Q5: a merge base without the list passes, and the branch adopts it. Not chosen: tsconfig left out, and every new config passing.

AC1 (commit 6cc10a7): verify/protected-configs.mjs, run by verify.mjs before any command in the full and the affected run, refuses every edit, delete, rename or mode change of a protected file that exists at the merge base, and fails the run with no record. protected-configs.test.mjs (24 tests) shows in scratch git repos: a loosened tsconfig.json refused; a tightened eslint.config.mjs refused; an approval for an older blob refused; an approval the merge base already held does not count; a delete refused; a rename refused at both paths; a mode change refused; a new tsconfig.json and eslint.config.mjs in a package refused once the base has a config; a branch that drops tsconfig*.json from the list still refused, as the list is read at the merge base; package.json scripts.lint 'eslint . || true' refused while a dependency change passes; uncommitted and untracked changes count. record.test.mjs end-to-end: an unapproved tsconfig change shows 'changed, not approved' in --list, and the affected and the full verify exit 1 with no command run and no record. Mutations (ignore the hash, count base approvals, read the list from the tree, pass every new file, drop --no-renames) each made 1 to 3 of these tests fail. A manual run of the real verify in a scratch copy printed the approval line to fill in and exited 1.

AC2: a change whose current blob hash an approval line added on the branch names passes (unit test, and the end-to-end test then passes listThenVerify and prints 'approved on this branch on 2026-12-07: the owner said yes'); a deleted file with a 'deleted' approval passes; new protected files pass as first configs while the merge base holds none apart from the guard's own files (eslint.config.mjs, tsconfig.json and package.json at once); a merge base without the list passes and the list says that the branch adopts the check (unit and end-to-end).

AC3: new-project step 8 copies the templates, with the list and the empty approvals, and templates/settings.json to .claude/settings.json (ask rules Edit(scripts/verify/config-approvals.txt) and Edit(**/scripts/verify/config-approvals.txt), the second for worktrees below the session's folder, as Claude Code anchors a relative path at the current folder); templates/AGENTS.md has a Protected configs section; step 12 says the first stack change adds its configs as first configs and needs one approval for its CONFIG edit of scripts/verify.mjs. The audit: protected-configs line (missing without the module or the import in verify.mjs), file-verify/protected-configs.mjs compared with the template (old when changed), the list and approvals project-owned (present or missing), ask-rule (missing, ok, warn on bad JSON), rule-config-approvals in AGENTS.md. audit.test.mjs: 3 new tests (repo without the check, changed module with edited list and approvals, settings with and without the ask rules); the new-project layout still has no gaps. update-project SKILL.md says how a repo adopts it and approves later template merges. node --test audit.test.mjs: 40 pass.

AC4: affected-tests SKILL.md section Protected configs: what the default list protects, why tsconfig.json is in (typecheck is a verify check; strict false, skipLibCheck or a wider exclude passes it; ecc leaves it out as ordinary work), what it leaves out and why, how a project changes the list, how the owner approves, and how far the guard holds. Limits list inline disables, configs off the list and case. README of affected-tests, new-project and update-project say the same in short. Checks on the clean tree at 6cc10a7: node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs 40 pass; node --test 'scripts/*.test.mjs' 67 pass; node scripts/check-repo.mjs every rule passes; the templates copied into a scratch git repo, node --test 'scripts/**/*.test.mjs' 159 pass; protected-configs.test.mjs in place 24 pass. In place, the other template tests fail their end-to-end setup, as the README says, and do so on main too.

Details settled during the build: (1) The first-config rule ignores the guard's own files (scripts/verify.mjs, the module, the list), because new-project commits them before any config; without that, no repo would ever have a first config. (2) Only approval lines that the branch adds count, so an approval kept from an earlier branch cannot pass a return to old content. (3) The settings template holds two ask rules: the owner's Edit(scripts/verify/config-approvals.txt), and Edit(**/scripts/verify/config-approvals.txt), because Claude Code reads a relative path from the session's current folder, and a worktree under .claude/worktrees/ sits below it. Not tried in a live session, as that would write to ~/.claude. (4) A full verify with no common commit with the base, as in a shallow clone, checks no config and says so.

Review fixes, commit 867ec8a. Each code fix has a test that failed first: the new protected-configs.test.mjs failed 13 of 34 tests against the module of 6cc10a7 (with stubs for the two new exports), the new record.test.mjs tests failed 2 against the old verify.mjs, and the new audit tests failed 3 before the audit change.
1. verify.mjs loads the merge base's copy of verify/protected-configs.mjs through git show into a temp module, and the branch's copy only when the base has none. Test 'runs the base's copy of the check, so a branch that changes it to pass everything still fails' (record.test.mjs).
2. protected-configs.mjs --branch <branch> [--base <ref>] checks the branch's commit with the checkout's code and the list at the merge base, refuses (exit 2) when its own copy differs from the base's, exits 1 on a refused change. Tests: 5 in 'the command' (a branch that edits verify.mjs to pass, a branch that edits the check to pass, an approved branch, a changed copy in the checkout, no branch), 1 in 'a branch read from its commit', and record.test.mjs 'passes a branch that changes verify.mjs to pass its own run, and the base's command fails it'. Named in the SKILL, README, AGENTS.md template, new-project and update-project, and the audit rule rule-config-merge (test 'AGENTS.md without the check before a merge misses that rule').
3. bypassPermissions claim corrected in the SKILL, README and plan, from the permission-modes docs (Actions no mode auto-approves).
4. protectionOf merges every matching line: tests 'merges every entry...', 'protects a key that a second line for the same file names', 'protects the whole file when a later line names it without keys'.
5. Keyed approvals use keysHash of the protected keys' values: test 'binds an approval of keys to their values, so a change to another key keeps it'.
6. The tests use their own list (protected-configs.test.mjs LIST, record.test.mjs onGuardedBranch); the default list is tested in audit.test.mjs.
7. A full verify without a merge base fails with a fetch message: test 'fails a full verify against a base that does not resolve, and says to fetch it'.
8. packages/typescript-config/** and packages/eslint-config/** added; test 'the default list protects the configs of a pnpm and turbo repo, and the guard'.
9. Permissions docs: a leading / in project settings anchors at the session's primary working directory, not the repo root, and project .claude/settings.json loads from the current folder's .claude/ with no parent fallback, so no rule covers a session started in a subfolder. No / rule added; the limit is named in How far this holds.
10. Approvals compare by hash and path: test 'counts an approval of the base that the branch adds again with other spacing as old'.
11. Wording: two approvals for the first stack change; the AGENTS.md template says the merge base.
12. The audit reads the import from code without comments (loadsGuard): test 'a verify.mjs that names the check only in a comment does not run it'.
13. Both limits named in How far this holds.
Checks at 867ec8a: node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs 43 pass; node --test 'scripts/*.test.mjs' 67 pass; node scripts/check-repo.mjs every rule passes; templates in a scratch git repo, node --test 'scripts/**/*.test.mjs' 172 pass; fstack template lines verify.mjs 041dc1aba146 and verify/record.test.mjs 8ad32ba7bacf match the audit's fingerprint test. Real verify in a scratch repo: a branch with ok: true in the module and a loosened tsconfig fails its own affected verify (exit 1, no command run), and the command from main fails it (exit 1); a branch with let status = 0 in verify.mjs is refused by the command from main (exit 1).

Second review fixes, commit bab5527. 1. protected-configs.mjs main() exits 2 when the branch's commit is the base commit or the checked-out HEAD (message: run it in the main checkout), and when the running module is not at the base while the base holds a protected-configs.mjs (message names the base's copy). Tests that failed first against 867ec8a and pass now: 'refuses to run in the branch's own checkout, where the branch is HEAD' (--branch work from work, with and without --base main, and --branch main from main), and 'refuses to run a copy that is not at the base, such as the copy in a worktree' (a rewritten guard run from the main checkout by its worktree path, and an untracked tools/ copy). The test of a changed copy in the checkout now commits a change on the branch first. 2. SKILL: 'without the module at the running copy's path', the command's refusals, and How far this holds says the branch's verify can be changed or replaced (a scripts/ copy in tools/), and that the command from the base refuses both. 3. config-approvals.txt header: <hash>, and the hash of a keyed file; the audit only checks that this project-owned file exists. Checks: audit.test.mjs 43 pass; node --test 'scripts/*.test.mjs' 67 pass; check-repo every rule passes; templates in a scratch git repo 174 pass.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
verify now fails when a branch changes a protected lint, format or compiler config without the owner's approval. The new template verify/protected-configs.mjs reads the list protected-configs.txt at the merge base. It refuses every edit, delete, rename or mode change of a protected file, and every new one once the repo has a config. A change passes when the branch adds a line to config-approvals.txt that names the file's current blob hash. The default list covers ESLint, Prettier and .editorconfig, tsconfig*.json, the lint, format and typecheck keys of package.json, and the guard's own files. verify.mjs runs the check first and prints each change and its approval in the list. new-project copies the files and writes the ask rules for the approvals into .claude/settings.json, and its AGENTS.md says that only the session that talks with the owner approves. The update-project audit reports a missing check, a changed module, missing ask rules and the missing AGENTS.md rule, and its steps say how a repo adopts the check: a merge base without the list passes. Tests: 24 unit and scenario tests, 2 end-to-end verify tests, 3 audit tests; all suites pass. Limits: an ask rule does not stop a Bash write to the approvals file without the Claude Code sandbox; inline eslint-disable and @ts-ignore stay unseen; configs off the list change freely. Follow-up: a count baseline for inline disables; test runner configs (passWithNoTests, coverage thresholds); the sandbox of DRAFT-4; a live check of the two ask rules in a worktree session.
<!-- SECTION:FINAL_SUMMARY:END -->
