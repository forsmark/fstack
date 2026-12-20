---
name: update-project
description: Bring an existing repo up to the fstack practice that new-project sets up in a new one. Audits the repo, asks the owner which parts to adopt, then adopts each on a branch without overwriting the repo's own text. `status` only shows the audit.
argument-hint: "[status]"
disable-model-invocation: true
---

# Update project

The fstack practice is what `new-project` sets up in a new repo: the agent files, the ignored files, OpenSpec, the spec checks, affected tests and Backlog.md, and the design loop for a project that opts in. This skill brings a repo that already has code up to that practice. The repo keeps its own text, its own commands and its stack. The skill adopts a part only when the owner says yes.

There are two modes:

- `/fstack:update-project status` shows the audit. It changes nothing.
- `/fstack:update-project` audits the repo, then adopts the parts the owner picks. It commits on a branch, and merges the branch as the repo's own rule says.

## The audit

```bash
node ${CLAUDE_SKILL_DIR}/scripts/audit.mjs [<repo>]
```

The default repo is the current folder. `--json` prints the same result as JSON. The audit reads the templates of `new-project` and `affected-tests`, so it follows them when they change.

Each line has a state:

| State | Means |
| --- | --- |
| `ok` | The repo has it as the practice says. |
| `missing` | The repo lacks it. |
| `old` | The repo has an older version. |
| `differs` | The repo has it in another form. The owner decides. |
| `warn` | Fix it before an update, such as a dirty tree. |
| `info` | A fact, never a gap. |

The stack part is report only. A move to another stack is a project decision, and it goes through an OpenSpec change like any other change.

## Status

Run the audit and show its output as it prints it. Change nothing.

## Update one repo

Follow the steps in order. Stop at a failed step and report it.

### 1. Check the start

Run the audit. These must hold:

- The folder is a git repo, and the tree is clean. When it is not clean, stop. The owner commits or stashes first.
- The OpenSpec skills are not `old`. When they are, stop: the owner runs `/fstack:openspec-migrate` first, because it moves the repo's own edits to the skills.

### 2. Ask

Show the audit. Then ask the owner in one message which parts to adopt. List only the parts with a gap, in this order, because each part needs the ones above it:

1. `agent-files`
2. `gitignore`
3. `openspec`
4. `spec-checks`, which needs OpenSpec
5. `affected-tests`
6. `backlog`, whose Definition of Done names the affected verify
7. `design-loop`, only when the repo opted in

A project opts in to the design loop. The audit shows one `info` line for a repo without the section "Design loop" in its agent files, and that is no gap. Offer the design loop only when the repo has pages, such as a web front end in the stack part, or when the owner asks for it. With a yes, ask for the MCP address of the OpenPencil server, which ends in `/mcp`.

For each `differs` line, ask what the owner wants: keep the repo's form, or move to the practice's form. Also ask for the purpose and the stack when `AGENTS.md` is missing and the README does not say them.

When the `rule-merges` line is `missing`, ask how branches merge. The default is a local merge into `main`. Pull requests fit a repo that has a reason for them, such as a CI pipeline that must pass before a merge. Name the repo's CI, if it has one. The answer sets the rule and the base ref of each `base-ref` line.

When the `ask-rule` line is `missing`, ask whether to add the ask rules for the config approvals to `.claude/settings.json`. They make each Edit or Write of `scripts/verify/config-approvals.txt` ask the owner. The default is yes.

When the `merge-hook` line is `differs`, ask the owner. Either another tool's `prepare-commit-msg` hook cannot move, as the line says, or `core.hooksPath` is set, so git reads no hook from the repo's own hooks folder, and no `prepare-commit-msg` hook in the folder it names calls the merge hook. For a hook that cannot move, the owner moves it by hand, or keeps the check by hand. For `core.hooksPath`, the owner chooses: add the line that `sh scripts/verify/merge-hook.sh --install` names as the first line of that hook, such as husky's `.husky/prepare-commit-msg`, or keep the repo's form, and then the session that merges runs `node scripts/verify/protected-configs.mjs --branch <branch>` before each merge. Tell the owner that git runs the merged branch's copy of a hook in the repo, so a branch that drops the line merges unchecked.

When the `merge-ff` line is `differs`, ask the owner. The repo sets `merge.ff` to another value than `false`, so a merge that could fast-forward makes no merge commit, and the merge hook does not run. The owner sets `merge.ff=false`, or keeps the value, and then every merge into the base passes `--no-ff`.

Then check the tools part for the parts the owner picked. OpenSpec and the spec checks need `openspec`, `spec-checks` and the spec-checks plugin. Backlog.md needs `backlog` and the backlog plugin. A `missing` or `old` line for one of them stops the update: give the owner the command from the audit line.

### 3. Make a branch

Note the current branch as the start branch. Make the update branch from it:

```bash
git branch --show-current
git switch -c chore/fstack-update
```

### 4. Adopt each part

Adopt the parts the owner picked, in the order of step 2. Commit each part on its own, with a message that names the part and what changed. Each rule below holds for every part:

- Never delete or rewrite the repo's own text. Add to it.
- When a file of the repo and a template both hold the same rule in different words, keep the repo's words. Add only what the repo lacks.
- The templates are in `${CLAUDE_PLUGIN_ROOT}/skills/new-project/templates/`. Their text is the practice.

#### agent-files

- **No `AGENTS.md`, and `CLAUDE.md` holds the instructions.** Ask the owner before you move them. When the owner says yes, move the text of `CLAUDE.md` into `AGENTS.md`, and make `CLAUDE.md` the one line `@AGENTS.md`. Other tools read `AGENTS.md`, and Claude Code reads it through the import.
- **No `AGENTS.md` and no `CLAUDE.md`.** Copy the template. Fill in `{{NAME}}`, `{{PURPOSE}}` and `{{STACK}}` from the owner's answers.
- **`CLAUDE.md` without the import.** Add `@AGENTS.md` as its first line.
- **A missing `rule-merges` line.** Copy the section "Branches and merges" from the template. For pull requests, replace its two lines on the local merge with the rule that branches merge through pull requests. When `AGENTS.md` already has a section on branches, add the rule there instead.
- **A `missing` line that starts with `rule:`.** When `AGENTS.md` has a section on the same subject, add the missing words to that section. For example, add the name `spec-checks:practice` to the repo's own OpenSpec rule. Otherwise copy the rule's section from the template into `AGENTS.md`. The rules about the affected verify, the config approvals and the spec-checks command wait for their parts, because the commands must exist first. The rules on config approvals and on the check before a merge are the section "Protected configs" of the template. The rule on frozen tests is its section "Frozen tests", and it waits for the `frozen-tests` line.
- **A missing `rule-one-test` line.** The audit wants a list item that names the command in backticks, followed by the words "runs one test alone". Find the repo's command that runs one test alone, one for each test runner, in the runner's config or `package.json`, and run it on one test before you write it.
  - When the list still holds `<one-test command>`, put the repo's command in its place.
  - When the repo's list already names such a command in other words, keep its item. Put the command in backticks when it is not, and add the words "runs one test alone" after it. A command that only a paragraph names gets an item in the list.
  - Otherwise copy the item on one test from the section "Commands" of the template into the repo's list of commands, with the repo's command in place of `<one-test command>`.
  - A repo with no test runner keeps `<one-test command>`. The audit reports it `ok` until the repo has a test runner, then `missing`. The change that adds the runner puts its command in.
- **No glossary.** Copy `GLOSSARY.md`.
- **A `glossary-pointer` line that is `old`.** The glossary still holds the comment that an older template wrote, which points to the domain-modeling skill. That comment is the template's text, not the repo's own, so replace it with the comment at the end of the template `GLOSSARY.md`. When the glossary lacks the template's sentence on the `_Avoid_:` line, add it to the paragraph on the `**Term**:` lines. The rules on words in `AGENTS.md` come with the `rule-word-checks` and `rule-glossary-content` lines.
- **`CONTEXT.md` holds the words.** The owner chose in step 2. To move to the practice, rename the file to `GLOSSARY.md` with `git mv`, and change each mention of `CONTEXT.md` in the agent files and `openspec/config.yaml`. To keep `CONTEXT.md`, leave the `differs` line: the audit reads the rules against `CONTEXT.md`. With the spec checks, also set the `glossary` field of `openspec/checks.json` to `CONTEXT.md`. The `claims` check reads `**Term**:` lines, so tell the owner when the file has another form.

#### gitignore

Add each line that the audit names to `.gitignore`. Copy the line from the template `gitignore`, with its comment.

For `e2e/coverage/`, run `git check-ignore -v --no-index e2e/coverage/not-yet.txt` to find the line that ignores it. Git cannot track a file under a folder that a pattern excludes. So when the line excludes a parent folder, such as `e2e/`, change it to `e2e/*` first. Then add `!/e2e/coverage/` after it.

Then run `git status --short --ignored`. A tracked file must not turn up as ignored.

When the repo's base has a list of protected configs that protects `.gitignore`, this edit waits for the owner, as "Approvals for this update" says.

#### openspec

- **No `openspec/`.** Follow step 4 of new-project, with the scope rule there. The repo has no specs yet. They grow with each change.
- **Context lines missing.** Add the line about the glossary and the line about `spec-checks:practice` to the `context` block of `openspec/config.yaml`. Keep the lines already there. The text is in new-project step 4 and in [references/adopt-checks.md](references/adopt-checks.md).
- **2.x project skills without `skillsScope`.** Add `skillsScope: project` at the top level of `openspec/config.yaml`.
- **No OpenSpec skills, in the project or global.** Run `openspec init` with the scope rule of new-project step 4. It keeps `openspec/config.yaml` and adds the skills.

#### spec-checks

- **No `openspec/checks.json`.** Follow [references/adopt-checks.md](references/adopt-checks.md). A repo with code has gaps, so the baselines start with today's gaps.
- **A missing baseline.** Copy it from the spec-checks templates, then run that check with `--write`.
- **An old vendored CLI.** Run `spec-checks vendor`. When the repo's list protects `tools/spec-checks/`, verify then refuses each changed file. Approve the upgrade as "Approve a change" in the `affected-tests` skill says: commit the vendored files, run `spec-checks vendor` again on the branch and see no change in `git status --short tools/spec-checks`, then ask the owner one question with that check, the two versions and the file count, and after the yes add each line that verify prints for `tools/spec-checks/`.
- **A `base-ref` line that differs.** In `baseRefs` of `openspec/checks.json`, replace `main` or `origin/main` with the ref the line names: `main` for local merges, `origin/main` for pull requests. Keep the other refs, such as a release branch. When the repo's list protects `baseRefs`, this edit waits for the owner, as "Approvals for this update" says.

#### affected-tests

- **No `scripts/verify.mjs`.** Follow "Set up a project" in the `affected-tests` skill. The repo's stack decides CONFIG and the layout. Then add the affected-tests commands to `AGENTS.md`, as that skill's step 7 shows.
- **An `old` file.** Follow the affected-tests skill: merge the new code of each template into the repo's copy, keep CONFIG and the layout, and show the owner each other difference that the template does not explain before it goes. Each template has an `fstack template` line, a hash of its code without its comments, other than `verify/protected-configs.txt` and `verify/config-approvals.txt`, which are the project's own. The templates that a project edits for its layout are `verify.mjs`, `verify/affected.mjs`, `verify/affected.test.mjs` and `verify/record.test.mjs`. Such a copy is `old` when it names another line or none. It is also `old` when it lacks one of the template's tests, or, for a module, one of the names that the template declares at the top level or imports from its own modules. Take the template's line with the merge. A copy that names the template's line, holds each of its tests or names and differs only in the settings and the layout is `ok`. For `verify.mjs` and `verify/affected.mjs` the audit reads only the line and the names, not the bodies of the functions, so merge the whole code of the new template when you take its line. Any other template is `ok` only when the copy matches it, apart from formatting, and the audit line says how a copy that differs is `old`. An older copy names another line or none. It can hold edits too: a copy made before its template had a line names none, and a line that names an older version cannot show that nothing changed after. So merge the template's code into the copy, and show the owner each difference that the template does not explain before it goes. An edited copy names the template's line and has other code: show the owner the edit before the template's copy replaces it. A copy with the template's code and other comments: take the template's copy. That merge changes no code, and the template's line lets later audits name the version. When the file is a protected config, the owner still approves it, as the affected-tests skill says. `diff -r ${CLAUDE_PLUGIN_ROOT}/skills/affected-tests/templates/ scripts/` shows each file. Merge all of them together, because the tests fail when only some change. The new `verify.mjs` runs the vendored spec checks by itself when `tools/spec-checks/bin/spec-checks` exists, and fails when `openspec/checks.json` exists without it. Remove a spec-checks step that the repo added to `CONFIG.checks`: verify runs them only once, but the template keeps them out. When the repo has CI that runs verify, its job needs the install steps of the spec-checks plugin's `templates/ci/spec-checks.yml`.
- **No `--list`.** It comes with the merge above.
- **A `protected-configs` line that is `missing`.** verify does not check the protected configs. Copy `verify/protected-configs.mjs`, `verify/protected-configs.test.mjs`, `verify/protected-configs.txt` and `verify/config-approvals.txt` from the templates into `scripts/verify/`. The new `verify.mjs` runs the check, so it comes with the merge above. Read the list against the repo's configs, and add a line for each other lint, format or compiler config that the repo has. The base has no list yet, so verify passes this branch and says that it adopts the check. The configs already in the repo are no change, and never fail. A config that this branch changes, such as an ignore for `.claude/worktrees/`, passes too: name each one in the report of step 7. After the merge, each change to a protected config waits for the owner, and the merge hook runs `node scripts/verify/protected-configs.mjs --branch <branch>` with the base's code before each merge commit, as the `merge-hook` item below says. A branch that forked before this merge has a merge base without the list, so that check exits 2 on it until it merges the base in. Its own verify still passes, because it carries the old `verify.mjs`, which checks no protected config, so that check is the only stop. Name the open branches in the report of step 7, and tell the owner to merge the base into each before it merges. Add the section "Protected configs" of the `AGENTS.md` template to `AGENTS.md`, install the merge hook as the `merge-hook` item says, and add that command to the repo's merge script, if it has one.
- **A `frozen-tests` line that is `missing`.** verify does not check the tests that a red step froze, so an agent can change a test after its red step to match wrong code. Copy `verify/frozen-tests.mjs` and `verify/frozen-tests.test.mjs` from the templates into `scripts/verify/`. The new `verify.mjs` runs the check, so it comes with the merge above. Add the line `scripts/verify/frozen-tests.mjs` with its comment from the template's `verify/protected-configs.txt` to `scripts/verify/protected-configs.txt`, and merge the template's code of `verify/protected-configs.mjs` into the repo's copy, which then counts the file among the guard's own. Merge it as the item on an `old` file says, and show the owner each difference that the template does not explain. Add the section "Frozen tests" of the `AGENTS.md` template to `AGENTS.md`. No commit of the repo has a `Red-step` trailer yet, so the check freezes nothing until the next red step, and open branches pass it.
- **A `file-verify/protected-configs.mjs` line that is `old`.** The repo's copy differs from the template. A project keeps this file as it is, so merge the template's code into it as the item on an `old` file says, and show the owner each difference that the template does not explain. When the repo's base already has the list, the change waits for the owner, as the next item says.
- **Approvals for this update.** Once the repo's base has the list, a merge of a newer template into `verify.mjs`, `heavy-lock.mjs`, `verify/record.mjs`, `verify/frozen-tests.mjs`, `verify/protected-configs.mjs` or `verify/merge-hook.sh`, a change to CONFIG in `verify.mjs`, a change to `baseRefs` of `openspec/checks.json`, and a change to `.gitignore` change a protected config, and verify refuses each, when the list protects that file or key. Show the owner the change. After the owner says yes to each file, add the line that verify prints to `scripts/verify/config-approvals.txt`, and commit it with the part.
- **A `spec-checks-protected` line that is `missing`.** The repo vendored the spec-checks CLI, and its list leaves part of it open, so a branch can swap the spec checks that verify runs for a stub, or turn them off. The line names what is open: files under `tools/spec-checks/`, or the `checks`, `extra` and `baseRefs` keys of `openspec/checks.json`. A `baseRefs` of `HEAD` makes the spec checks compare the branch with itself. Add the lines `tools/spec-checks/**` and `openspec/checks.json checks extra baseRefs` with their comments from the template's `verify/protected-configs.txt` to `scripts/verify/protected-configs.txt`, or add the missing keys to the repo's line. The list protects itself, so once the repo's base has the list, this change waits for the owner's approval of the list.
- **A `verify-protected` line that is `missing`.** The list leaves open a file that verify runs before any check, such as `scripts/heavy-lock.mjs`, `scripts/verify/record.mjs` or `scripts/verify/frozen-tests.mjs`, or the source of the merge hook, `scripts/verify/merge-hook.sh`. An early exit in such a file passes verify, or the hook that a clone installs, with no check run, and the check before a merge does not see it. The update never rewrites the repo's list, so add the lines that the audit line names, with their comments from the template's `verify/protected-configs.txt`. In the same change, merge the template's code of `verify/protected-configs.mjs` into the repo's copy, as the item on an `old` file says, and show the owner each difference that the template does not explain. The template's code counts these modules among the guard's own files, so they leave the first configs open. With an older copy, a base that holds them counts as a base with a config, and the repo's first lint, format or compiler config waits for the owner. The list and the module protect themselves, so once the repo's base has the list, this change waits for the owner's approval of both files.
- **A `gitignore-protected` line that is `missing`.** The list leaves `.gitignore` open. Prettier 3 skips each file that `.gitignore` lists, a tracked file too, so a branch can turn the format check off for a file with one line in `.gitignore`. Add the line `.gitignore` with its comment from the template's `verify/protected-configs.txt` to `scripts/verify/protected-configs.txt`. A line `/.gitignore` protects only the root file, and a package's format script reads the package's own `.gitignore`, so the audit wants the line without the `/`. In the same change, merge the template's code of `verify/protected-configs.mjs` into the repo's copy, as the item on an `old` file says, and show the owner each difference that the template does not explain. The template's code counts `.gitignore` as no config, so a repo with no lint, format or compiler config yet still adds its first ones without approval. The list and the module protect themselves, so once the repo's base has the list, this change waits for the owner's approval of both files. After the merge, each change to `.gitignore` waits for the owner too.
- **A `merge-hook` line that is `missing` or `old`, or a `merge-ff` line that is `missing`.** The clone has no merge hook, an older one, one that git skips because it is not executable, another tool's `prepare-commit-msg` hook, or no `merge.ff`. When `scripts/verify/merge-hook.sh` is older than the template, or missing, copy `verify/merge-hook.sh` and `verify/merge-hook.test.mjs` from the templates into `scripts/verify/` with the merge above, and add the lines `scripts/verify/merge-hook.sh` and `.husky/prepare-commit-msg`, with their comments, to `scripts/verify/protected-configs.txt`. Install the hook only after step 6 merged the update branch, from the root of the main checkout:

  ```bash
  sh scripts/verify/merge-hook.sh --install
  ```

  It replaces an older copy, moves another tool's `prepare-commit-msg` hook to `prepare-commit-msg.project` and runs it after the check, and sets `merge.ff=false`. When `pull.ff` is not set, it keeps git's own `git pull`: `pull.ff=only` with no `pull.rebase`, `pull.ff=true` with `pull.rebase` false, and nothing with a rebase. It refuses, with exit 1, to move another tool's hook that is a symbolic link or reads its own path or name, or whose place `prepare-commit-msg.project` is taken: the `merge-hook` line is then `differs`, so ask the owner. Each verify on a later branch runs the same install with the base's copy, so this step only makes it sooner. The hook runs HEAD's committed copy of the check. On the merge of the update branch, HEAD holds no check, or one from before `--as`, so the hook would check nothing there and say so. The hook lives in the clone's git folder, so it changes no file of the branch, and the audit reads it on any branch. Name the install, and each line it printed, in the report of step 7. When it exits 1 because `core.hooksPath` is set, the `merge-hook` line is `differs`: ask the owner as step 2 says. Add the bullets on the merge hook from the section "Protected configs" of the `AGENTS.md` template, in place of a rule that the session that merges runs the check by hand.
- **A `merge-hook` line that is `missing` because the list does not protect the hook that calls it.** `core.hooksPath` names a folder in the repo, and its `prepare-commit-msg` calls the merge hook. git runs the merged branch's copy of that file, so add a line for it to `scripts/verify/protected-configs.txt`, such as `.husky/prepare-commit-msg`. Once the repo's base has the list, this change waits for the owner's approval of the list.
- **A `merge-hook` or `merge-ff` line that `differs`, and the owner chose.** To keep the repo's form, leave the line, and keep a rule in `AGENTS.md` that the session that merges runs `node scripts/verify/protected-configs.mjs --branch <branch>` in the main checkout before each merge, with `--no-ff`. To move, add the line to the project's own hook, or set `merge.ff=false`, as the owner says. Then run the install as the item above says.
- **An `ask-rule` line that is `missing`, and the owner said yes.** Add the rules of `${CLAUDE_PLUGIN_ROOT}/skills/new-project/templates/settings.json` to `permissions.ask` in `.claude/settings.json`. Keep every other setting and rule. Make the file when it is missing.
- **No TESTS_RUN_FROM.** It comes with the merge above, because the new `verify/reads-across.mjs` imports it from `verify/affected.mjs`. Set it as the affected-tests skill says: `'package'` when each package's tests run in its own folder, as under turbo, or `'root'` when one runner runs from the repository root, as Vitest with `projects` does. Then run the guard, and give each read it reports an entry.
- **A `projects` line that is `old`.** The line names what `verify/affected.mjs` lacks: PROJECTS, `packageOf`, `runsOf` or TEST_FILE. The new `verify/reads-across.mjs` imports all four, and the new `verify.mjs` imports PROJECTS and `packageOf`, so a PROJECTS line added by hand is not enough. They come with the merge above: take the template's code of `verify/affected.mjs` and keep the repo's layout. Leave it at `null` in a workspace with a `package.json` in each package. Set it as the affected-tests skill says when the repo's test projects have no `package.json` of their own, such as Vitest projects of one package under `src/client` and `src/server`. Such a repo then drops the changes it made by hand to the templates' code for its projects.
- **A `base-ref` line that differs.** Set `base` in CONFIG of `scripts/verify.mjs` to the ref the line names. Change the base in the affected-tests commands of `AGENTS.md` to match. Once the repo's base has the list, the CONFIG edit waits for the owner, as "Approvals for this update" says.

#### backlog

- **No `backlog/config.yml`.** Follow step 6 of new-project. The repo's open issues stay where they are. Move them only when the owner asks, as Backlog.md tasks under the `backlog:practice` skill.
- **No Definition of Done that names the affected verify.** Take the item from new-project step 6, with the repo's command for the affected verify. When `backlog/config.yml` has a `definition_of_done` list, add the item to that list. Otherwise add the block at the end of the file. YAML allows the key only once.
- **`remote_operations` is not false.** Run `backlog config set remoteOperations false`.

#### design-loop

- **The owner opts in, and the repo has no section.** Add the text of `${CLAUDE_PLUGIN_ROOT}/skills/new-project/templates/design-loop.md` to `AGENTS.md`, with the owner's address in place of `{{OPENPENCIL_MCP}}`, and the id of the project's document in place of `{{OPENPENCIL_DOCUMENT}}`, as the next item says. Put it after the section on OpenSpec when the repo has one. When the repo's rule on wireframes differs from the template's, such as other changes that carry them, write the repo's rule.
- **A `missing` line that starts with `rule:`.** The repo has the section, and it lacks that rule. Add the missing words to the section, from the template. For `design-server`, ask the owner for the address: a section that still holds `{{OPENPENCIL_MCP}}` has none.
- **A missing `design-document` line.** The section names no document. Call `mcp__openpencil__list_documents`. When it shows a document named after the project, ask the owner whether that is the one. Otherwise make one with `mcp__openpencil__create_document` and the project's name. Add the line on the document from the template, with the id. When the session has no `openpencil` tools, leave the line `missing` and tell the owner: the skill `fstack:design-loop` says how to connect.
- The audit reads only the section. It does not check that the server answers or that Claude Code has the MCP server `openpencil`. The skill `fstack:design-loop` says how a session connects.

### 5. Check

Run the audit again. Each part the owner picked has no gap left, except the `differs` lines the owner chose to keep.

Then run what applies:

```bash
node tools/spec-checks/bin/spec-checks verify
node --test "scripts/**/*.test.mjs"
openspec validate --specs --strict
backlog doctor
```

Also run the repo's own verify command, from `AGENTS.md` or `package.json`.

### 6. Merge

Merge the branch as the repo's `AGENTS.md` says. The owner does not push or merge by hand.

- **Local merges.** In the main checkout, on the start branch, run `git merge --no-ff chore/fstack-update`. When the start branch already holds the check, the merge hook checks the update branch first: each protected config that it changes needs the owner's approval, as "Approvals for this update" says. Then remove the branch and its worktree, if it has one. Push the start branch only when the repo's rule says so, or the owner asks.
- **Pull requests.** Push the branch and open the pull request against the base. Follow each rule the repo sets for a pull request, such as a task named in the body, a review comment, and checks that must pass. Merge it with the repo's own merge command, such as a merge script, when the repo lets the session merge. Otherwise give the owner the link.

Stop and ask the owner only when a rule of the repo keeps the merge for the owner, or when a check fails that you cannot repair.

### 7. Report

Show `git log --oneline <start branch>..HEAD` as it was before the merge, and the audit from step 5. Name each part the owner skipped, and each `differs` line the owner kept. Name each protected config that the branch changed, and each approval line it added. Say where the change is now: merged, or in a pull request with its link.

Done when the branch holds one commit for each adopted part, every check of step 5 passes, the branch is merged or its pull request is open, and the owner has the report.
