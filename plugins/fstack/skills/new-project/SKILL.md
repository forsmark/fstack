---
name: new-project
description: Set up a new project folder with git, AGENTS.md, CLAUDE.md, a glossary, Backlog.md, OpenSpec, the spec checks and affected tests, then make the first commit. No app code and no stack tooling. The first OpenSpec change adds those.
argument-hint: "<name> [folder]"
disable-model-invocation: true
---

# New project

This skill sets up the agent layer of a new project: git, the files agents read, the task backlog, OpenSpec and the checks. It writes no app code and installs no stack. The first OpenSpec change sets up the stack, so that work goes through the practice like any other change.

The result:

```
<project>/
  .git/                     branch main, one commit, and the merge hook
  .gitignore
  AGENTS.md                 what the project is, commands, the OpenSpec rule, merges, words,
                            and the design loop when the owner opts in
  CLAUDE.md                 @AGENTS.md
  GLOSSARY.md               the domain words, empty at the start
  backlog/config.yml        the Backlog.md config; the tasks come later
  openspec/                 config.yaml, specs/, changes/, checks.json, the baselines
  e2e/coverage/not-yet.txt  the coverage map's list, empty
  scripts/                  verify.mjs, verify/, heavy-lock.mjs, from affected-tests
  .claude/settings.json     asks the owner before an edit of the config approvals
  tools/spec-checks/        the vendored spec-checks CLI
  .agents/skills/, .claude/skills/   OpenSpec skills, only while no global skills exist
```

For a repo that already has files, use the skill `update-project` instead. It adopts the same practice in an existing repo. A change to this skill's templates or steps also changes `update-project`, so the two stay in step.

## Steps

Follow the steps in order. Stop at a failed step and report it.

### 1. Ask

Ask the owner for these in one message. Offer a default where one is shown:

- **Name.** Default: the argument.
- **Folder.** Default: `~/dev/<name>`.
- **Purpose.** One or two sentences: what the project does, and for whom.
- **Stack.** The languages, runtime and main libraries, as one line. The skill only records it. Default: "not chosen yet".
- **First domain words**, if the owner has some. Each one is a term and one sentence, and the synonyms to avoid when the owner knows them.
- **Design loop.** Whether the project has pages and uses the design loop of the skill `fstack:design-loop`. With a yes, also the MCP address of the OpenPencil server, which ends in `/mcp`. Default: no.

### 2. Check the start

- The folder does not exist, or it is empty. When it holds files, stop and ask. Never write into a folder that holds files.
- `openspec --version` prints `2.1.0` or later.
- `backlog --version` prints `1.57.4`, the version that fstack pins. When the command is missing, give the owner the install command, `npm i -g backlog.md@1.57.4`, and stop. When it prints another version, tell the owner that the backlog plugin is tested with 1.57.4, and go on.
- `command -v spec-checks` finds the CLI. It is on the PATH while the spec-checks plugin is on.
- `claude plugin list` lists `backlog@fstack`. `AGENTS.md` sends agents to its skill. When it is missing, give the owner the install command, `claude plugin install backlog@fstack --scope user`, and stop.

### 3. Make the repo

```bash
mkdir -p <folder> && cd <folder>
git init -b main
```

Copy `${CLAUDE_SKILL_DIR}/templates/gitignore` to `.gitignore`.

### 4. Set up OpenSpec

When `~/.agents/skills/openspec-propose` exists, the global OpenSpec skills are installed. Then run:

```bash
openspec init --scope global --tools claude --no-animation .
```

Otherwise the project keeps its own copy of the skills:

```bash
openspec init --scope project --tools claude --no-animation .
```

With the project scope, add `skillsScope: project` at the top level of `openspec/config.yaml`. `init` does not write it, and `openspec update` asks again at each run without it.

Then add a `context` block to `openspec/config.yaml`. Keep the comments that `init` wrote. Fill in the owner's answers:

```yaml
context: |
  <Purpose>
  Stack: <stack>
  Domain words live in GLOSSARY.md at the repo root and are binding. Use those terms in code, specs and change names.
  This repo follows the spec-checks practice: load the skill spec-checks:practice before you propose, apply or archive a change.
```

### 5. Write the agent files

Copy `AGENTS.md`, `CLAUDE.md` and `GLOSSARY.md` from `${CLAUDE_SKILL_DIR}/templates/` to the project root. In `AGENTS.md`, replace `{{NAME}}`, `{{PURPOSE}}` and `{{STACK}}` with the owner's answers.

When the owner gave domain words, add each one to `GLOSSARY.md` as a line `**Term**:` and its definition on the next line. When the owner named synonyms to avoid, add them on a third line, `_Avoid_:` and the synonyms. Leave the rest of the file as it is.

When the owner said yes to the design loop, add the text of `${CLAUDE_SKILL_DIR}/templates/design-loop.md` to `AGENTS.md`, before the section "Characters in code". Replace `{{OPENPENCIL_MCP}}` with the owner's address. Then make the project's document: call `mcp__openpencil__create_document` with the project's name, and put the `id` of the result in place of `{{OPENPENCIL_DOCUMENT}}`. It needs no open browser. When the session has no `openpencil` tools, or the call fails, take the line on the document out, and tell the owner: the skill `fstack:design-loop` makes the document at the first drawing and adds the line. Without a yes, add nothing: a project opts in later with `update-project`.

### 6. Set up Backlog.md

```bash
backlog init "<name>" --defaults --integration-mode none --include-remote false
```

`--integration-mode none` leaves `AGENTS.md` as it is. Its Issues section already sends agents to the skill `backlog:practice`. `--include-remote false` keeps every backlog command local, with no fetch.

Then add the Definition of Done at the end of `backlog/config.yml`. `backlog config set` refuses this key, so edit the file:

```yaml
definition_of_done:
  - "`node scripts/verify.mjs --affected` passes on a clean tree, after `node scripts/verify.mjs --affected --list`"
```

Git keeps no empty folders, so the commit holds only `backlog/config.yml`. Backlog.md makes the other folders again when it needs them.

### 7. Opt in to the spec checks

The spec-checks templates are in `$(dirname "$(dirname "$(command -v spec-checks)")")/templates`.

1. Copy `templates/openspec/.` into `openspec/`. This adds `checks.json`, the four baselines and the dismissed file. Each one starts with a header and no lines. Keep them empty: a new project has no gaps to list.
2. Copy `templates/e2e/coverage/not-yet.txt` to `e2e/coverage/not-yet.txt`.
3. In `openspec/checks.json`, set `coverage.adapters` to `[]`. The project has no test runner yet. The first change adds one.
4. In `openspec/checks.json`, set `baseRefs` to `["main"]`. Branches merge locally into `main`, as `AGENTS.md` says, so `origin/main` can lag behind.
5. Run `spec-checks vendor`. It copies the CLI to `tools/spec-checks/`, so verify and CI run it without the plugin.

### 8. Add affected tests

```bash
mkdir -p scripts
cp -r ${CLAUDE_PLUGIN_ROOT}/skills/affected-tests/templates/. scripts/
```

Then add the ask rules for the config approvals:

```bash
mkdir -p .claude
cp ${CLAUDE_SKILL_DIR}/templates/settings.json .claude/settings.json
```

Then install the merge hook, so each merge into `main` runs the protected-config check of `main` by itself:

```bash
sh scripts/verify/merge-hook.sh --install
```

It writes the hook into the repo's own hooks folder and sets `merge.ff=false`, so a merge that could fast-forward makes a merge commit, and the hook runs. It sets `pull.ff=only` too, so `git pull` still fast-forwards, unless the user's git config sets `pull.ff` or `pull.rebase`: with `pull.rebase=false` it sets `pull.ff=true`. A new repo has no `core.hooksPath` and no other hook, so the install prints what it did and exits 0. It exits 1 in five cases: when another tool's `prepare-commit-msg` hook is a symbolic link or reads its own path or name, when `prepare-commit-msg.project` exists, when `core.hooksPath` is set and no hook there calls the merge hook, when another install held its lock, or when a step failed and the install did not finish. Each needs the owner, except the lock and the install that did not finish: run it again. git keeps hooks and the repo's config out of a clone, so each verify runs the same install with the copy of `main`: a fresh clone gets the hook at its first verify. `AGENTS.md` says so.

verify now checks the protected configs: it fails when a branch changes a lint, format or compiler config, `.gitignore`, which Prettier reads, the vendored spec-checks CLI, the `checks`, `extra` and `baseRefs` keys of `openspec/checks.json`, or the guard itself with `scripts/heavy-lock.mjs`, `scripts/verify/record.mjs` and `scripts/verify/frozen-tests.mjs`, without the owner's approval. The CLI, `openspec/checks.json`, `.gitignore` and the guard's files count as no config, so they leave the first configs open. An edit of `.gitignore` still waits for the owner. Leave `scripts/verify/protected-configs.txt` as it is. The repo has no config yet, so the first stack change adds its configs as first configs. The `AGENTS.md` template already holds the rule on approvals, and the rule on the merge hook, which runs `node scripts/verify/protected-configs.mjs --branch <branch>` with the code of `main` before each merge commit.

verify also checks the frozen tests: it fails when a branch changes or removes a line that a red step froze, a commit with a `Red-step: <test file>` trailer, without the owner's approval. `scripts/verify/frozen-tests.mjs` runs that check, and the list of protected configs protects it. It counts among the guard's files, so it leaves the first configs open too. The `AGENTS.md` template holds the rule in its section "Frozen tests". The first change needs nothing for it: its red steps freeze their tests as the `spec-checks:practice` skill says.

Leave CONFIG in `scripts/verify.mjs` as it is. Its base is `main`, for local merges. Keep the spec checks out of `CONFIG.checks`: verify finds the CLI that step 7 vendored, and runs `node tools/spec-checks/bin/spec-checks verify` by itself, after `CONFIG.checks` and before the tests, in the full and the affected run. It fails when `openspec/checks.json` exists and the CLI does not. AGENTS.md also lists the spec checks as their own command. The first OpenSpec change fills in the lint, typecheck and test commands, because the stack does not exist yet. Until then the full `verify.mjs` runs the spec checks and stops at the test step.

### 9. Check

These must pass:

```bash
node tools/spec-checks/bin/spec-checks verify
node --test "scripts/**/*.test.mjs"
openspec validate --specs --strict
backlog doctor
cmp scripts/verify/merge-hook.sh "$(git rev-parse --git-common-dir)/hooks/prepare-commit-msg"
test "$(git config merge.ff)" = false
```

The spec checks say "no base" until `main` has a commit. Step 10 makes the first one, so that is expected.

### 10. Commit

```bash
git add -A
git commit -m "Set up the project"
git status --short --ignored
```

The last command shows each file that `.gitignore` hides, on a `!!` line. A file this skill wrote never shows there. When one does, fix the pattern in `.gitignore`, commit again, and report it to the owner, because the template needs the same fix. A file the skill did not write, such as `.DS_Store`, stays ignored.

Show `git show --stat HEAD`.

### 11. Offer a GitHub repository

Ask the owner whether to create a private GitHub repository. Only when the owner says yes:

```bash
gh repo create <name> --private --source . --push
```

The remote changes nothing in how branches merge. They still merge locally into `main`, and `main` goes to GitHub when the owner pushes it. When the project later gets a CI pipeline that must pass before a merge, `AGENTS.md` says how to move to pull requests.

### 12. Point to the first change

Tell the owner the next step: the first task, which sets up the stack. File it on `main` and claim it as the `backlog:practice` skill says. It carries the first OpenSpec change. That change:

- adds the package manager, the language tooling, the linter, the formatter and the test runner, each set to skip `.claude/worktrees/`;
- adds its lint, format and compiler configs, which pass as the repo's first configs, and a line for each other config of the stack in `scripts/verify/protected-configs.txt`;
- fills in CONFIG in `scripts/verify.mjs` and the layout in `scripts/verify/affected.mjs`, with TESTS_RUN_FROM set to where the test runner runs and PROJECTS set when the test projects have no `package.json` of their own, and changes the sample tests in `scripts/verify/affected.test.mjs` and the end-to-end test in `scripts/verify/record.test.mjs` to match, keeping the `fstack template` line of each of these four files, as the affected-tests skill says. The other scripts and tests keep the template's text, with their own `fstack template` line;
- adds the test runners to `coverage.adapters` in `openspec/checks.json`;
- lists the new commands in `AGENTS.md`, and puts the command that runs one test alone, one for each test runner, in place of `<one-test command>` there.

`scripts/verify.mjs` and `scripts/verify/protected-configs.txt` are protected configs, so the change needs two approvals of the owner, one for each file, and a third when it changes `.gitignore`: verify prints each line, and after the owner says yes, the session that talks with the owner adds them to `scripts/verify/config-approvals.txt`.

Done when the folder has one commit, every check in step 9 passes, and the owner knows the first change.
