---
name: affected-tests
description: Affected tests for repos where agents work in parallel. Each subagent runs only the tests its changes can reach, and the full suite runs once per batch. Use when tests should run for a change in such a repo, and when setting up affected test selection in a project.
---

# Affected tests

Parallel agents that each run the full suite wait on each other and on the machine. So each subagent runs only the tests that its changes can reach. The full suite still runs once per batch, before a release, and it catches what the selection misses.

## Terms

- The **base** is the ref that work merges into: `main` when branches merge locally, or `origin/main` when they merge through pull requests.
- The **changes** are the files changed since the merge base with the base: committed, uncommitted and untracked.
- An **affected verify** is `node scripts/verify.mjs --affected`. It runs the checks and the tests that the changes can reach.
- The **affected list** is `node scripts/verify.mjs --affected --list`. It prints each changed file, the rule it matched, and the commands that the affected verify starts. It runs nothing and waits for no lock.
- The **gate**: the affected verify refuses to run until the affected list printed the same list, with the same base, changed files and commands. Every affected verify prints the list again before it starts a command. A full verify has no gate.
- A **full verify** is `node scripts/verify.mjs`. It runs the checks and every test.
- A **batch** is the set of branches that ship together in one release.
- A **heavy job** is a run that loads the machine, such as a verify, an e2e run or a build. Only one heavy job runs at a time for each user on a machine.
- A **protected config** is a file that `scripts/verify/protected-configs.txt` lists, such as an ESLint, Prettier or TypeScript config. verify fails when a branch changes one without the owner's approval. See [Protected configs](#protected-configs).
- A **frozen test** is a test that a red step committed: a commit with a `Red-step: <test file>` trailer. verify fails when a branch changes or removes a line that the red step added or changed, without the owner's approval. See [Frozen tests](#frozen-tests).

A project can name these scripts in another way. Its `AGENTS.md` or `CLAUDE.md` says how.

## Run the tests for a change

1. While you work, run only the test files that you changed or wrote, one at a time, with the runner's own command. Lint and typecheck only the packages that you touched.
2. At the end of your work, bring in a fresh base as the project's practice says, and commit, so the tree is clean. Run the affected list, and read each line. A changed test that no listed command starts needs a run of its own. An e2e spec is such a test, in `e2e/` or in a package, because a package's test command does not start Playwright. [references/playwright.md](references/playwright.md) says how to run e2e. Done when you have the list, and each such test had its run.
3. Run the affected verify once. Done when it exits 0.
4. When it fails, repair the cause, commit, and run the affected verify again. When the repair changed the list, the gate refuses the run. Run the affected list again, read it, then run the affected verify. When verify refuses a protected config, fix the code instead, or report the config change that you need, as [Protected configs](#protected-configs) says.
5. Report the affected list, each run of its own from step 2, and the last line of the affected verify. That line says whether verify recorded the pass.

When the affected list runs tests instead of printing a list, the project's `verify.mjs` is older than `--list`. Count that run as the affected verify of step 3, and do not run it again. Tell the owner that the templates hold newer copies. The project owns its copies, so the owner merges the new code by hand into each file that differs from its template, and keeps CONFIG and the layout. A copy without an `fstack template` line, or with an older one, can hold edits of the project, so show the owner each difference that the template does not explain before it goes. It also takes the template's `fstack template` line, so the update-project audit sees the new version. `verify.mjs`, `heavy-lock.mjs`, `verify/record.mjs`, `verify/frozen-tests.mjs`, `verify/protected-configs.mjs` and `verify/merge-hook.sh` are protected configs, so the owner approves the merge of each, as [Approve a change](#approve-a-change) says. `diff -r <the templates folder> scripts/` lists those files. Merge all of them together: the tests fail when only some change.

A pass on a clean tree leaves a record, when the branch holds the newest commit of the base. A branch behind its base gets no record, because the merge would hold code that the run did not test. A merge step that finds the record skips its own run on the same tree and base.

The full verify belongs to whoever builds the batch. It runs once, on the batch, before the release. A subagent runs the affected verify only.

verify waits for the heavy lock by itself. Start any other heavy command through the lock:

```sh
node scripts/heavy-lock.mjs <command> [arguments]
```

A job inside a job that holds the lock does not wait, so nesting cannot deadlock.

## Protected configs

An agent whose change fails lint or typecheck can loosen the config instead of fixing the code. So verify checks the protected configs first, in the full and the affected run, before any command. The list prints each protected file that the branch changed, and its approval. A refused change fails the run, and the run records no pass. It fails before the run waits for the heavy lock, and the list alone fails on it too.

The check refuses every edit, delete, rename or mode change of a protected file that exists at the merge base. It refuses a tightening too: telling a loosening from a tightening would need each tool's resolved config, and a tightening is cheap to approve. A new protected file passes only while the merge base holds no protected file apart from the guard's own files, the vendored spec-checks CLI and `openspec/checks.json`, which configure no other tool, and `.gitignore`, which a repo holds from its first commit. Those are the repo's first configs, so a new project that holds the spec checks and a `.gitignore` before its stack still adds its first configs without approval. An edit of `.gitignore` still waits for the owner, because the file exists at the merge base. A new file under `tools/spec-checks/` never passes as a first config. Once the repo has a config, a new one waits for the owner too, because a nearer config replaces or extends the one above it: a package's own `eslint.config.mjs` replaces the root config there, and a package's `tsconfig.json` can turn `strict` off.

### What the default list protects

- ESLint: `eslint.config.*`, shared configs such as `eslint.config.base.mjs`, `.eslintrc` and `.eslintrc.*`, and `.eslintignore`.
- Prettier: `.prettierrc` and `.prettierrc.*`, `prettier.config.*`, `.prettierignore`, and `.editorconfig` and `.gitignore`, which Prettier reads. Prettier 3 skips each file that `.gitignore` lists, a tracked file too, so a line in `.gitignore` turns the format check off for that file.
- TypeScript: `tsconfig*.json`, as whole files. `tsconfig.json` is in because typecheck is a check that verify runs: `"strict": false`, `skipLibCheck` or a wider `exclude` passes it without a fix to the code. The ecc hook that this follows leaves it out, because a tsconfig edit is ordinary work. Here that work costs one approval.
- The shared config packages of a pnpm and turbo repo: `packages/typescript-config/**` and `packages/eslint-config/**`.
- `package.json`, by key: `eslintConfig`, `prettier`, and the `lint`, `format` and `typecheck` scripts. The rest of the file changes with the dependencies, so it stays out.
- The vendored spec-checks CLI: `tools/spec-checks/**`. verify runs it, so a stub in its place would pass every spec check.
- `openspec/checks.json`, by key: `checks`, `extra` and `baseRefs`. An empty `checks` or `extra` makes the CLI check nothing, and a `baseRefs` of `HEAD` makes it compare the branch with itself. The rest of the file, such as `coverage.adapters`, changes with the stack, so it stays out.
- The guard itself: `scripts/verify.mjs`, whose CONFIG.checks runs lint and typecheck, `scripts/verify/protected-configs.mjs`, the list, and `scripts/verify/merge-hook.sh`, the source of the merge hook.
- The modules that `verify.mjs` imports and runs before any check: `scripts/heavy-lock.mjs`, `scripts/verify/record.mjs` and `scripts/verify/frozen-tests.mjs`, the check of the [frozen tests](#frozen-tests). An early exit in one of them passes verify with no check run. They count among the guard's own files, so they leave the first configs open.

The list leaves out `turbo.json` and the configs of Vite, Vitest, Jest and Playwright, as their edits are ordinary work. It also leaves out `scripts/verify/affected.mjs`, where agents add EXTRA_TESTS entries, though `verify.mjs` imports it too. A config can import another file, such as `./eslint/rules.js`. That file is open until the project lists it. A project adds a line for each file it wants held.

A glob without a `/` matches the file name at any depth. A glob with one matches from the root. Keys after a JSON file's glob protect only those keys. When several lines match a file, a line without keys protects the whole file. Otherwise the file's protected keys are those of every matching line.

A later change to CONFIG in `scripts/verify.mjs` or to `baseRefs` of `openspec/checks.json`, a merge of a newer template into `verify.mjs`, `heavy-lock.mjs`, `verify/record.mjs`, `verify/frozen-tests.mjs`, `verify/protected-configs.mjs` or `verify/merge-hook.sh`, and a `spec-checks vendor` upgrade of `tools/spec-checks/`, wait for the owner like any other protected change. The first stack change after new-project adds its configs as first configs, and needs two approvals: one for its CONFIG edit of `scripts/verify.mjs`, and one for its lines in `scripts/verify/protected-configs.txt`. It needs a third when it changes `.gitignore`.

verify reads the list as it is at the merge base, so a branch that shortens the list changes nothing for its own run. The list protects itself, so a change to it waits for the owner too. A merge base without the list checks nothing: that branch adopts the check, and the list says so. It adopts the check only while the base lacks the list too. A branch that forked before the base adopted the check also has a merge base without the list, and the check cannot see what it changes. So when the base holds the list and the merge base does not, the check before a merge exits 2 and says to merge the base into the branch first: the merge base then holds the list, and the check reads the branch's changes. The check before a merge also counts the list at the HEAD of the checkout that runs it, so a base such as `origin/main` that lags behind the adopting `main` does not pass the branch either. The branch's own verify fails the same way only once the branch carries the `verify.mjs` that checks the protected configs. A branch that forked before the adoption usually carries an older one, which checks no protected config, so its own verify passes, and the check before the merge is the only stop until the branch merges the base in.

### The check runs the base's code

verify runs the merge base's copy of `verify/protected-configs.mjs`, from a temporary copy, so a branch that changes the check does not change its own run. Only a merge base without the module at the running copy's path runs the branch's copy, as on the branch that adopts the check.

`verify.mjs` itself is the branch's own, and a branch can change it to pass. So each merge runs the check from the base, in the main checkout:

```sh
node scripts/verify/protected-configs.mjs --branch <branch>
```

It reads the branch's last commit, with the main checkout's copy of the code and the list at the merge base. It refuses to run when that copy differs from the base's, when the copy is not at the base, such as a worktree's copy, and when the branch is the checked-out HEAD or the base, as in the branch's own worktree. `--as <path>` runs a copy outside the checkout as the base's copy at that path, only when the two texts are equal. It exits 0 when the branch passes, 1 when the branch changes a protected config without approval, and 2 when it cannot check, such as when the check itself throws, or when the branch forked before the base adopted the check. Then it names the command to run, such as `git merge main` in the branch's checkout. It runs also when a pass record exists, because the record comes from the branch's own code. `--base <ref>` sets another base than HEAD.

### The merge hook

The merge hook runs the check by itself, so a merge does not rest on a session that remembers it. `scripts/verify/merge-hook.sh` is its source. It lives in the repo's own hooks folder as the `prepare-commit-msg` hook, once for each clone. Install it from any checkout of the clone:

```sh
sh scripts/verify/merge-hook.sh --install
```

Each verify runs the same install, with the committed copy of the file at CONFIG.base, so a fresh clone, or one with an older copy, gets the current hook at its first verify. A verify with another `--base`, such as a stacked task's, installs nothing: the hook guards the merges into CONFIG.base. The install:

- writes the hook into `$(git rev-parse --git-common-dir)/hooks`, which every worktree of the clone shares, and replaces an older copy of it. It holds the lock folder `prepare-commit-msg.lock` there while it works, so two verify runs at once do not collide, and it checks the end state before it says it failed.
- moves a `prepare-commit-msg` hook of another tool to `prepare-commit-msg.project` in the same folder. The merge hook runs that file after its check, on every commit. When the check refuses a merge, or that hook fails, git commits nothing.
- sets `merge.ff=false`, so a `git merge` that could fast-forward makes a merge commit, and git runs the hook. `git pull` merges with `merge.ff` unless `pull.ff` is set, so the install keeps git's own pull: with no `pull.ff` and no `pull.rebase` it sets `pull.ff=only`, and with `pull.rebase` false in any spelling it sets `pull.ff=true`, so a pull fast-forwards when it can and merges when it must. It reads each setting from every scope, as git does. It sets nothing when the project set `merge.ff`, and no `pull.ff` when the project set `pull.ff` or a rebase, such as `pull.rebase=true`.
- prints only what it changed.

The install exits 1, says why, and leaves the hooks as they were, when:

- the hook of another tool is a symbolic link, which a move would break, or reads its own path or name with `$0` or `basename`, as husky 4 and yorkie do, which a move would change. Ask the owner.
- the hook of another tool would move to `prepare-commit-msg.project`, and that file exists. Ask the owner.
- `core.hooksPath` sends git to another folder, and no `prepare-commit-msg` hook there calls the merge hook, as the next paragraph says. It writes the hook into the repo's own folder all the same.
- another install held the lock for ten seconds, or `MERGE_HOOK_LOCK_WAIT` seconds when set. When no install runs, remove `prepare-commit-msg.lock`, and install again.
- a step failed and the install did not finish. Install again.

When `core.hooksPath` sends git to another folder, as husky does with `.husky/_`, git reads no hook from the repo's own folder. Then the install still writes the hook there, and the project's own `prepare-commit-msg` calls it with this line, as the first line of husky's `.husky/prepare-commit-msg`, so a refused merge stops before the hook's own lines:

```sh
h="$(git rev-parse --git-common-dir)/hooks/prepare-commit-msg"; [ ! -f "$h" ] || sh "$h" "$@"
```

The install looks for that line in `prepare-commit-msg` of the folder of `core.hooksPath` and of its parent folder, and expands a `~` in that path, as git does. Until it finds it, it names the line and exits 1, and each verify says that the hook is not in place and names the install command. git runs the merged branch's copy of a hook in the repo, so a branch that drops the line merges unchecked. The install says so when it installs, and the audit says so too. The default list protects `.husky/prepare-commit-msg`, so the branch's verify refuses the change. Add a line for the hook of another folder in the repo.

verify prints what the install says before the list, and never fails a run on it: the branch's code is not wrong, and CI never merges. One process of a run installs: the one under the heavy lock, or the one that needs no lock. These lines are no part of the affected list, so the gate does not see them. verify installs the base's copy, not the branch's, so a branch that changes the hook does not change what guards its merge. A base without `verify/merge-hook.sh` installs nothing, as on the update branch that adopts it. A base whose copy is older than `--install` installs nothing either, and verify says so and names the install command.

Then each `git merge <branch>` in the main checkout runs the check before git makes the merge commit. When the check exits 1 or 2, git commits no merge, and the output names the branch and each refused file. Run `git merge --abort`, then fix the branch or ask the owner.

- git runs `prepare-commit-msg` before the merge commit of `git merge`, and before the `git commit` that ends a merge after a conflict or after `--no-commit`. `--no-verify` skips `pre-merge-commit` and `pre-commit`, but not this hook.
- The hook checks what the merge commits: a temporary commit of the index, on HEAD and each merged commit. So an edit made while resolving a conflict, or after `--no-commit`, counts too. The check reads that commit against HEAD: HEAD's list, the approval lines that the merge adds, and each protected file whose content the merge changes. So a branch that forked before the base adopted the check is checked in full. When both sides changed one protected file, the merged content differs from what the branch's approval names, and it waits for the owner: merge the base into the branch, and have the owner approve the result there.
- When the hook runs, the working tree already holds the merged files, and the branch can change them. So the hook runs HEAD's committed copy of `verify/protected-configs.mjs`, from a temporary folder, with `--as`. A copy of the check from before `--as` cannot run from there, so the hook says so and checks nothing. That is the case on the merge that brings the new check in, as in an update of an older project.
- The hook lives in the repo's own hooks folder, which no branch changes. A versioned folder that `core.hooksPath` names would not do: git looks the hook up after the merge wrote the branch's files, so it runs the branch's copy of the hook. For the same reason, a versioned hook such as husky's only calls the merge hook, and the merge hook keeps the check.
- A merge in a linked worktree runs no check, such as the merge that brings the base into a task branch. A HEAD without the check, as before the repo adopted it, runs none either.

A full or an affected verify fails when the base does not resolve or has no common commit with HEAD, because it cannot compare. In CI, fetch the whole history, such as with `fetch-depth: 0`.

A git command that the check needs and that fails, such as on a broken object or a diff larger than the buffer, fails verify and makes the command exit 2. Both name the command. verify fails the same way when git cannot give it the merge base or the changed files of an affected run, so a failed read never tests too little. It says that it found no common commit only when git finds none. Only a file that a commit lacks counts as missing: a merge base without the list still adopts the check while the base lacks the list too, and a new protected file still waits for the owner. The check runs the merge base's copy of `verify/protected-configs.mjs`, so the rule holds once the merge base holds a copy that has it.

### Approve a change

The owner approves one file at one content. The approval is a line that the branch adds to `scripts/verify/config-approvals.txt`:

```
<hash> <path> <date> <reason>
```

verify prints the line to fill in, with the hash as it is now. For a whole file it is `git hash-object <path>`. For a file that the list protects by key, such as `package.json`, it is a hash of the protected keys' values, so a later change to a dependency keeps the approval. For a deleted file it is `deleted`. An approved file whose protected content changes again waits again. Only the approvals that the branch adds count: a hash and path on more lines than the merge base holds. So an old approval cannot pass a return to an old config, and the owner approves such a return with the same line again.

Only the session that talks with the owner writes an approval, after the owner's own message says yes to that file, and it names the line in its report. A worker never writes one. It fixes the code, or reports the config change it needs.

A `spec-checks vendor` upgrade changes many files of `tools/spec-checks/` at once, and each needs its line. So does a first vendoring in a repo whose list already protects `tools/spec-checks/**`. Approve either with one question:

1. Commit the vendored files on the branch. Then run `spec-checks vendor` yourself, with the installed plugin. Then run `git status --short tools/spec-checks`. Done when it shows no change: that proves the branch's files are the plugin's own. When it shows a change, the branch's copy differs from the plugin. Ask no single question then: tell the owner which files differ.
2. Ask the owner one question. It names the check of step 1, the old and the new version from `tools/spec-checks/VERSION`, or only the plugin's version for a first vendoring, the number of files under `tools/spec-checks/` that verify refuses, and that the yes approves each of them, and only them.
3. After the yes, add every approval line that verify prints for `tools/spec-checks/`, and no other. A yes to that question is the owner's yes to each of those files. When verify refuses another file too, ask about that file on its own.

The project's `.claude/settings.json` holds ask rules for the approvals file, `Edit(scripts/verify/config-approvals.txt)` and `Edit(**/scripts/verify/config-approvals.txt)`, the second for worktrees below the session's folder. Then each Edit or Write of the file asks the owner, in every permission mode. Claude Code auto-approves no tool that an explicit ask rule matches, not in `bypassPermissions` mode either, and a `-p` run denies it.

### How far this holds

- A write through Bash or a script, such as `echo >>` or `node -e`, matches no ask rule, in any mode. Only the Claude Code sandbox with `sandbox.filesystem.denyWrite` on the file stops that. Without the sandbox, the rule and the prompt keep an honest agent from approving itself, and the approval line in the diff shows a dishonest one at the review before the merge.
- A session started in a subfolder of the repo does not load the project's `.claude/settings.json`, so the ask rules do not apply there.
- The branch's verify is the branch's own: the branch can change `verify.mjs` to pass, or replace it, such as by a copy of `scripts/` in `tools/` whose `tools/verify.mjs` finds no module at the base's path and runs the branch's copy. The check from the base refuses both. A merge that runs no check trusts the branch's own verify. The merge hook runs the check on each merge commit in the main checkout, but not on these merges:
  - a fast-forward that a flag asks for, such as `git merge --ff-only`, or that a `merge.ff` of the project allows. The update-project audit reports a `merge.ff` other than `false`.
  - a merge in a clone before its first verify or install, and a merge after someone removed the hook, or set `core.hooksPath` or `merge.ff` for one command. The audit reports a clone without the hook.
  - a merge with `core.hooksPath` set to a folder whose `prepare-commit-msg` does not call the merge hook. The audit reports it.
  - a merge with `core.hooksPath` set to a folder in the repo, such as husky's, by a branch that drops the line that calls the merge hook. git runs the merged branch's copy of that file. The list protects it, so the branch's verify refuses the change, but a branch can change its verify too.
  - a merge into the base in a linked worktree, a `git merge --squash`, a rebase or a cherry-pick onto the base.

  In these cases the session that merges runs the command itself.
- An early exit in `scripts/verify/affected.mjs`, which the list leaves open, passes verify with no check run, and the check before a merge does not see it. Only the review sees it.
- The check covers config files only. An inline `eslint-disable`, `@ts-ignore`, `@ts-expect-error` or `@ts-nocheck` in the code loosens a check too, and only the review sees it.
- A file that the list does not name can change unseen, such as a file that a config imports, or a test runner's config.
- A new workspace package with no `lint` script is never linted, and the check does not see it: no protected key changed.
- While the merge base holds no config, a new `package.json` passes as a first config, but a `scripts.lint` added to an existing `package.json` is refused as a change.
- The list matches paths as written, with case. On a file system that ignores case, `ESLINT.config.mjs` is the same file and is not matched.

## Frozen tests

The red step of the spec-checks apply practice commits a scenario's test with the stub code that lets it run to its assertion. An agent whose code then fails the test could change the test, such as its expected value, to match the code. The test would still go red on a break, so the verifier's break list does not catch it. So the red step freezes the test, and verify checks it, in the full and the affected run, after the protected configs and before any command. A refused test fails the list and the run, before the run waits for the heavy lock, and the run records no pass.

- **The red step.** A commit names each test file that it freezes in a trailer, one line for each file, with its path from the root: `Red-step: src/booking/slots.test.ts`. Nothing else freezes a test, so a freeze is never an accident. git reads trailers only from the last paragraph of the message, so the `Red-step:` lines go in one block with the other trailers, with no blank line between:

  ```
  Red: a booked slot leaves the free list

  Red-step: src/booking/slots.test.ts
  Co-Authored-By: ...
  ```

  `git log -1 --format='%(trailers:key=Red-step,valueonly)' <commit>` must print each path. A `Red-step:` line that git does not read as a trailer, such as one that a blank line parts from the other trailers, fails the check, and the list says how to reword the commit.
- **What is frozen.** The lines that the red step added or changed in that file. Lines from before the red step stay open, because a later red step may change an older test of the same file. A commit, or the working tree, may add lines anywhere in a frozen file, such as the tests of a later scenario, with no approval.
- **What counts as a change.** A frozen line that a later commit or the working tree changes or removes, whitespace too, as `git diff -U0 --no-renames <red step> -- <file>` shows it. A deleted or renamed file counts as removed at its path. A later red step that changes the lines of an earlier one counts too. Two removals count as none:
  - a last line that had no newline, when a line added below it brings it back with one;
  - an import on one line, when the diff adds an import from the same module that holds each of its bindings, a binding being the imported name with the local one, so a name that moves between the default export and a named one counts as a change, as a lint fix such as ESLint's `no-duplicate-imports` or `import/no-duplicates` leaves it when it merges a later import into a frozen one. It is the one change of a frozen line that a later scenario often needs, and it adds names only.

  A trailer that names a file the commit does not change, names no file of the commit, such as a folder, or names a file that the commit only removes lines from, freezes nothing, and fails the check, so a typo cannot leave a test open unseen.
- **Which red steps count.** The commits since the merge base with the base, and no merge commit. Once the branch merges, its tests are no longer frozen.
- **The list.** It names each frozen test with the red step that froze it, and each changed one with up to five of its frozen lines and the approval line to fill in. A verifier finds there the commit at which it runs each test of the break list, or with `git log --format='%h %s%n%(trailers:key=Red-step,valueonly)' <base>..<branch>`.

The owner approves a change of a frozen test as a change of a protected config: with the line `<hash> <path> <date> <reason>` that the branch adds to `scripts/verify/config-approvals.txt`, after the owner's own message says yes to that test. The hash is `git hash-object <path>` of the test file as it is now, or `deleted`. Once a commit on the branch holds the approved version, that version is the file's new base: its frozen lines are those of the red step that it kept, and the lines that replaced them. Later tests added to the file then pass, and a change of one of those lines needs a new approval. Until a commit holds it, any change of the file voids the approval. Only the approvals that the branch adds count. The ask rules of [Approve a change](#approve-a-change) guard the same file. A worker never writes an approval. It fixes the code, or reports the test that it thinks is wrong.

The check lives in verify only, not in the merge hook. The owner chose that on 2026-12-16. A branch cannot drop the check from its own verify without a change to `scripts/verify.mjs` or `scripts/verify/frozen-tests.mjs`, which are protected configs, so the merge hook refuses such a branch without the owner's approval. A check at the merge would read the same trailers from the same branch, so it would catch nothing that verify misses.

### How far the freeze holds

- An agent can rewrite the branch's history and drop a trailer, or never write one. Then no test is frozen, and verify cannot tell. The verifier catches it: a test on the break list with no commit that froze it fails its criterion.
- An agent can add lines that change a test, such as an early `return` or a `beforeEach` that changes the input. The rule lets every added line pass. Only the review sees it.
- A helper, a fixture or a config that the test reads, outside the lines of the red step, stays open.
- A move of frozen lines inside the file counts as a change, as git's diff shows a removal and an addition.

## Scope rules

`scopeOf` in `scripts/verify/affected.mjs` maps each changed file to tests:

- A file in a workspace package runs that package and every package that depends on it.
- With PROJECTS set, a file in a folder of PROJECTS runs the projects that its entry names. See [Test projects without a package.json](#test-projects-without-a-packagejson).
- A file in the scripts folder runs the script tests. That folder is no workspace package, so the workspace's runner never sees its tests.
- A file that NO_TESTS matches runs nothing. The defaults are `docs/`, `e2e/`, `.claude/`, `backlog/` and Markdown at the root. Each task branch of the backlog practice commits its task file under `backlog/`, so that file alone runs no test.
- Any other file, such as the lockfile or a shared config, runs everything.
- An entry in EXTRA_TESTS adds the tests that read a file outside their own package.

The **guard** is `scripts/verify/affected.test.mjs`. It reads the code of each package and each script test for paths that climb out of their folder. It fails when a read has no entry that runs the reader.

A bare call, such as `resolve('src/client/public/icon.png')`, `readFileSync('docs/a.md')` or `await readFile('docs/a.md')`, reads from the folder that the test runner runs in. TESTS_RUN_FROM in `verify/affected.mjs` tells the guard which folder that is:

- `'package'`, the default, when each package's tests run in the package's folder, as `turbo run test` and `pnpm -r test` run them. A bare path then stays inside the package, unless it climbs with `..`.
- `'root'` when one runner runs from the repository root, such as Vitest with `projects` in a root config. A bare path then starts at the root, and the guard reports a read of another package's file.

TESTS_RUN_FROM sets only the packages' runner. `node --test` runs the script tests from the root, so a bare call in a script test starts at the root in both settings.

Repair a guard failure with an EXTRA_TESTS entry, and give the entry a comment that names the test and what it reads.

A file that climbs to the repository root can read anything, and the guard cannot see what. A person reads that file, gives its reads entries, and lists it in READS_THE_WHOLE_REPO.

### Test projects without a package.json

In a workspace, each package has a `package.json`. The guard reads each package's name and dependencies from it, and the runner's filter, such as turbo's `...[<commit>]`, selects the changed packages and their dependents. Leave PROJECTS in `verify/affected.mjs` at `null` there.

A repo of one package can split its tests into projects with no `package.json` of their own, such as Vitest projects under `src/client` and `src/server` in one root config. Name those projects in PROJECTS. Each entry names a folder and the projects that a change in that folder runs. It may also name the projects that run the folder's tests:

```js
export const PROJECTS = [
  { folder: 'src/client', runs: ['client'] },
  { folder: 'src/server', runs: ['server'] },
  // Both projects load the shared code, and the server project holds its tests.
  { folder: 'src/shared', runs: ['client', 'server'], tests: ['server'] },
];
```

- `runs` holds the names that the runner selects projects by, such as Vitest's `--project <name>`. List the project whose tests sit in the folder, and each project whose tests load its code. The guard fails on an entry without a name in `runs`.
- A name that no project has selects no tests, and the runner may not say so. Check each name once by hand, such as with `vitest list --project=<name>` for Vitest, which fails on a name that no project has.
- `tests` holds the projects of `runs` that run the tests in the folder. Set it when fewer projects run the folder's tests than load its code, such as `src/shared` above: both projects load it, and only the server project's `include` holds `src/shared/**/*.test.ts`. Without `tests`, they are the projects of `runs`. The guard fails on a `tests` that is empty, is no list, or names a project that `runs` lacks.
- The deepest folder that holds a file decides.
- A file in no folder of PROJECTS, such as the root config, runs every project. NO_TESTS and SCRIPTS_DIR still apply.
- PROJECTS takes the place of PACKAGE, and EXTRA_TESTS names projects in place of packages.
- verify passes the names of the projects to run to `CONFIG.testFiltered`. Write `testFiltered` so that it selects projects by name. [references/vitest.md](references/vitest.md) shows it for Vitest.
- The guard asks that a change to what a test file reads runs each project of its folder's `tests`. A change to what any other file in the folder reads must run each project of `runs`, because each of them loads that code. A read of a deeper project folder inside the file's own, such as `src/client/legacy` from `src/client`, counts as a read across.
- TEST_FILE in `verify/affected.mjs` tells a test file from other code by its path. Its default matches Vitest's default names, `*.{test,spec}.?(c|m)[jt]s?(x)`. When the runner names its tests otherwise, such as with its own `include`, write a RegExp that matches those names. A test helper that TEST_FILE does not match, such as `test-utils.ts`, is held to `runs`.
- The guard also reads the code in no project folder, such as a setup file that every project loads. Its reads must run every project, so a change to what it reads in a project folder needs an EXTRA_TESTS entry that names every project. A file outside the scripts folder and NO_TESTS that no test loads, such as a build config, is held to the same rule. Give its read the entry, or move the file into NO_TESTS when a change to it can change no test.

## Set up a project

1. Find the stack: the workspace tool and each test runner. Read the reference for each:
   - [references/turborepo.md](references/turborepo.md) for turbo or pnpm workspaces.
   - [references/vitest.md](references/vitest.md) for Vitest.
   - [references/playwright.md](references/playwright.md) for Playwright e2e tests.
   - [references/node-test.md](references/node-test.md) for `node --test`.
2. Copy the templates into the project's scripts folder. The project owns the copies, and CI needs nothing from this skill.

   ```sh
   cp -r ${CLAUDE_SKILL_DIR}/templates/. scripts/
   ```

   | File | What it does |
   | --- | --- |
   | `verify.mjs` | Runs the checks, the spec checks when the project has them, and the tests. `--affected` and `--base <ref>` select. `--list` prints what a run starts, and runs nothing. `--affected` runs only after `--list`. |
   | `verify/affected.mjs` | The scope rules, EXTRA_TESTS and READS_THE_WHOLE_REPO. |
   | `verify/reads-across.mjs` | Finds the reads across folders for the guard. |
   | `verify/affected.test.mjs` | Tests the scope rules, and holds the guard. |
   | `verify/record.mjs` | Writes and finds the record of a pass. |
   | `verify/protected-configs.mjs` | Checks the protected configs. The project keeps it as it is. |
   | `verify/frozen-tests.mjs` | Checks the tests that a red step froze. The project keeps it as it is. |
   | `verify/protected-configs.txt` | The list of protected configs. The project's own. |
   | `verify/config-approvals.txt` | The owner's approvals of config changes, empty at the start. The project's own. |
   | `verify/merge-hook.sh` | The merge hook, which each clone installs as its `prepare-commit-msg` hook. The project keeps it as it is. |
   | `heavy-lock.mjs` | The machine-wide lock. |
   | `*.test.mjs` | The tests of the files above. |

   Each file carries an `fstack template` line, a hash of its code without its comments, other than `verify/protected-configs.txt` and `verify/config-approvals.txt`, which are the project's own. Keep the line: the update-project audit reads it to tell an older copy from an edited one.

3. Read `verify/protected-configs.txt`, and add a line for any other lint, format or compiler config that the project has. Change `scripts/` in its last lines when the scripts folder has another name. Add the ask rules of [Approve a change](#approve-a-change) to the project's `.claude/settings.json`, and keep the settings that are there.
4. Edit CONFIG at the top of `verify.mjs`: the base, the test commands, and the lint and typecheck steps at the lines marked `PROJECT:`. The template sets the base to `main`, for local merges. The spec checks compare with the first entry of `baseRefs` in `openspec/checks.json`, not with CONFIG.base, so that entry must name the same ref as CONFIG.base. Once the base holds the list, a change to either waits for the owner, as [Approve a change](#approve-a-change) says. Keep the rest of the file and its `fstack template` line. Keep the spec checks out of `CONFIG.checks`. When `tools/spec-checks/bin/spec-checks` exists, verify runs `node tools/spec-checks/bin/spec-checks verify` from the root by itself, in the full and the affected run, after `CONFIG.checks` and before the tests. The list names it, and when it fails, the run stops and records no pass. When a command in `CONFIG.checks` already runs that file, as in an older copy, verify adds no second run. When `openspec/checks.json` exists and the file does not, verify and the list fail before any command, and the list says to run `spec-checks vendor`. With neither file, verify starts nothing for the spec checks, so the end-to-end test, which runs verify in a copy without `tools/` and `openspec/`, passes.
5. Edit the layout at the top of `verify/affected.mjs`: PACKAGE, SCRIPTS_DIR, TESTS_RUN_FROM, PROJECTS and NO_TESTS. Set TESTS_RUN_FROM to `'root'` when the test command in CONFIG starts one runner at the root, as the reference for the runner says. Set PROJECTS when the test projects have no `package.json` of their own, as [Test projects without a package.json](#test-projects-without-a-packagejson) says. The sample tests in `affected.test.mjs` name PROJECTS in each call, so they pass whatever PROJECTS says. When you change PACKAGE or SCRIPTS_DIR, change the sample tests to match. The end-to-end test in `verify/record.test.mjs` changes a file in `packages/core` and checks turbo's `--filter`. Change it where the layout and `testFiltered` differ. Keep each test, each top-level name of `verify/affected.mjs`, and the `fstack template` line of `verify.mjs`, `verify/affected.mjs`, `verify/affected.test.mjs` and `verify/record.test.mjs`. The update-project audit reads that line to tell an edited copy from an older one, and checks that the copy still holds the template's tests or names. The project keeps every other template as it is, with its line.
6. Run the tests:

   ```sh
   node --test "scripts/**/*.test.mjs"
   ```

   The guard lists each read that lacks an entry. Read each test it names, and add the entry or the READS_THE_WHOLE_REPO line.
7. Add `"verify": "node scripts/verify.mjs"` to the root `package.json`. When the project has CI, make CI run the full verify. CI needs the history down to the merge base. When the project vendored the spec checks, the CI job also needs the `openspec` CLI on the PATH and the project's dependencies, for the `typescript` that the coverage check loads: copy the install steps of `templates/ci/spec-checks.yml` in the spec-checks plugin.
8. Tell the agents. Add lines like these to the project's `AGENTS.md`:

   ```markdown
   - `node scripts/verify.mjs --affected --list` prints each file changed since `main`, the rule it matched, and the commands that the affected verify starts. It runs nothing. Run it at the end of your work, and put its list in your report. The affected verify refuses to run until this command printed the same list.
   - `node scripts/verify.mjs --affected` runs the checks and the tests that the changes since `main` can reach. Run it once, at the end of your work, on a clean tree.
   - `node scripts/verify.mjs` runs everything. It runs once per batch, before a release.
   - Heavy jobs wait for one machine-wide lock. Start other heavy commands with `node scripts/heavy-lock.mjs <command>`.
   - verify fails when a branch changes a protected config without the owner's approval. `scripts/verify/protected-configs.txt` lists them. Fix the code instead. Only the session that talks with the owner adds an approval to `scripts/verify/config-approvals.txt`, after the owner says yes to that file.
   - verify fails when a branch changes or removes a line of a frozen test: a line that a red step, a commit with a `Red-step: <test file>` trailer, added or changed. Fix the code, not the test, and add later tests and imports on lines of their own. Only the session that talks with the owner approves the change of a frozen test, in the same file, after the owner says yes to that test.
   - Each `git merge --no-ff <branch>` in the main checkout runs the protected-config check of `main` through the merge hook, `scripts/verify/merge-hook.sh`. When it refuses, git commits no merge: run `git merge --abort`, and fix the branch or ask the owner. verify installs the hook in each clone, and sets `merge.ff=false`, so a merge makes a merge commit. A fast-forward that a flag asks for, such as `--ff-only`, runs no check. When verify says that the merge hook is not in place, run `sh scripts/verify/merge-hook.sh --install` in the main checkout, and do what it says.
   ```

   Name the base that CONFIG sets: write `origin/main` in place of `main` when branches merge through pull requests.

9. Install the merge hook in the main checkout with `sh scripts/verify/merge-hook.sh --install`, as [The merge hook](#the-merge-hook) shows. It moves a `prepare-commit-msg` hook of another tool to `prepare-commit-msg.project` and runs it after the check: name that in your report. It exits 1 in five cases, and says which: the other tool's hook is a symbolic link or reads its own path or name, `prepare-commit-msg.project` exists, `core.hooksPath` is set and no hook there calls the merge hook, another install held the lock, or a step failed and the install did not finish. In the first two, ask the owner. With `core.hooksPath`, ask the owner whether to add the line it names as the first line of the project's own hook, such as husky's, or to keep the check by hand before each merge. With the lock, or an install that did not finish, run it again. The tests of step 6 run the hook in scratch repos, in `verify/merge-hook.test.mjs`.
10. A merge script runs `node scripts/verify/protected-configs.mjs --branch <branch>` before each merge, also when it skips verify and when the merge hook is in place, because a merge script can pass `--ff-only` or run in a clone without the hook. A merge script can skip its own verify when `findRecord` from `verify/record.mjs` finds a record. The comment at the top of that file shows how. A merge script that runs the affected verify runs the affected list first, as the gate asks.

Done when the tests pass. An affected list for a change in one package names that package. It also names the command that tests the package and its dependents.

## Limits

- The guard reads paths from the text. A path that code builds from variables stays unseen. Review a new test that reads files.
- With nested folders in PROJECTS, such as `src/client/legacy` inside `src/client`, the guard sees a read into the inner folder only when its path names that folder from the root or climbs with `..`. A read that only descends from the file's own folder, such as `join(__dirname, 'legacy', 'fixture.json')` or `new URL('./legacy/x', import.meta.url)`, stays unseen. Give such a read its EXTRA_TESTS entry by hand.
- A promise's `resolve` looks the same as `path.resolve`. So a bare `resolve` counts only a path with a `/` in it or a file extension: `resolve('e2e')` and `resolve('.')` count as no read, and a promise's `resolve('a/b')` counts as one.
- A call reads from the working folder when it is bare, such as `readFile('docs/a.md')`, or made on fs or path. The guard knows fs and path by these names: `fs`, `fsp`, `path`, `promises`, a name that starts or ends with fs, such as `fsPromises`, `fse`, `nodeFs` or `this.fs`, and the result of a call, such as `require('fs')` or `(await import('fs'))`. A `default.`, `promises.`, `posix.` or `win32.` may follow the name, and the dot may be `?.` or start a new line. A bare `open('docs/a.md')` counts as a read, because `fs/promises` exports `open`.
- A call on any other object, such as `window.open('docs/help')`, counts only a path that climbs with `..`, and that path starts from the file's own folder. So `window.open('../../web/help')` in `apps/api/src/a.test.ts` reads `apps/web/help`. A read through a name the guard does not know, such as `nodePath.resolve('docs/a.md')` or `vol.readFileSync('docs/a.md')`, stays unseen unless it climbs.
- `heavy-lock.mjs` needs `flock` from util-linux and reads `/proc`. Without `flock` it warns and runs the job with no lock. That is the case on macOS.
- The gate keeps a hash of the last affected list in the file `verify-list` in the git folder of the checkout. Each worktree has its own git folder, so each has its own list, and the tree stays clean.
- The lock lives at `~/.cache/fstack-heavy-lock/heavy.lock`, one lock for every project of the user. heavy-lock refuses a folder or lock file there that another user owns or can write. The records live under `~/.cache/<name>/`, where `<name>` is the folder name of the main checkout. `HEAVY_LOCK_FILE` and `VERIFY_RECORDS` set other paths. `HEAVY_LOCK_WAIT_SECONDS` sets another limit than two hours for the wait.
- The protected configs have limits of their own. [How far this holds](#how-far-this-holds) lists them. So do the frozen tests: [How far the freeze holds](#how-far-the-freeze-holds).
- The templates need Node 22 or later and use no packages.
