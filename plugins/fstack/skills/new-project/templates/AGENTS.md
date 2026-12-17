# {{NAME}}

{{PURPOSE}}

Stack: {{STACK}}

## Commands

- `node scripts/verify.mjs --affected --list` prints each file changed since `main`, the rule it matched, and the commands that the affected verify starts. It runs nothing. Run it at the end of your work, and put its list in your report. The affected verify refuses to run until this command printed the same list.
- `node scripts/verify.mjs --affected` runs the checks and the tests that the changes since `main` can reach. Run it once, at the end of your work, on a clean tree.
- `node scripts/verify.mjs` runs everything. It runs before a release.
- `<one-test command>` runs one test alone, one command for each test runner. The red step of the skill `spec-checks:practice` and a verifier's break list run one test at a time with it.
- `node tools/spec-checks/bin/spec-checks verify` runs the spec checks. Run it before you archive a change. Before a branch merges into `main`, merge `main` into the branch, and run it there when either side touched `openspec/`. On `main` itself it compares nothing, because `main` is its own base. `node scripts/verify.mjs` runs the spec checks too, in the full and the affected run.
- Heavy jobs wait for one machine-wide lock. Start other heavy commands with `node scripts/heavy-lock.mjs <command>`.

The first OpenSpec change sets up the stack. It adds the lint, typecheck and test commands to CONFIG in `scripts/verify.mjs`, the test runners to `coverage.adapters` in `openspec/checks.json`, and the commands to this list. It puts the command for one test of each runner in place of `<one-test command>`.

## Protected configs

verify fails when a branch changes a lint, format or compiler config, `.gitignore`, which Prettier reads, the vendored spec-checks CLI, the `checks`, `extra` and `baseRefs` keys of `openspec/checks.json`, or the guard itself with `scripts/heavy-lock.mjs`, `scripts/verify/record.mjs` and `scripts/verify/frozen-tests.mjs`, without the owner's approval. `scripts/verify/protected-configs.txt` lists the protected files, and verify reads it as it is at the merge base with `main`.

- When verify refuses a config change, fix the code instead. When the config must change, ask the owner, and name the file and the reason.
- Each merge of a branch into `main` runs the protected-config check of `main` by itself, through the merge hook: `scripts/verify/merge-hook.sh`, installed as the clone's `prepare-commit-msg` hook. The branch's own verify runs the branch's own code, so only this check, with the code and the list of `main`, decides. When it refuses the branch or cannot check it, git commits no merge, and the output names each refused file. Then run `git merge --abort`, and fix the branch or ask the owner.
- A fast-forward makes no merge commit, so it runs no check. Each verify installs the hook in the clone and sets `merge.ff=false`, so a merge makes a merge commit. Still merge with `--no-ff`, and never with `--ff-only`. When verify says that the merge hook is not in place, run `sh scripts/verify/merge-hook.sh --install` in the main checkout, and ask the owner about what it says.
- Only the session that talks with the owner approves a change. After the owner says yes to that file, it adds the line that verify prints to `scripts/verify/config-approvals.txt`, and names the line in its report. A worker never adds an approval.
- A `spec-checks vendor` upgrade changes many files of `tools/spec-checks/`. Commit the vendored files, then run `spec-checks vendor` again yourself on the branch: `git status --short tools/spec-checks` must then show no change, which proves the files are the installed plugin's. When it shows a change, tell the owner which files differ. Otherwise ask the owner one question that names that check, the old and the new version from `tools/spec-checks/VERSION` (for a first vendoring, the plugin's version), and the number of files under `tools/spec-checks/` that verify refuses. The yes covers only those files: add every line that verify prints for `tools/spec-checks/`, and no other. Any other refused file gets its own question.

## Frozen tests

The red step of the skill `spec-checks:practice` commits a scenario's test with its stub code, and names each test file in a `Red-step: <path>` trailer of that commit. The commit freezes the lines that it added or changed in that file. git reads trailers only from the last paragraph of a message, so the `Red-step:` lines go in one block with the other trailers, with no blank line between:

```
Red: a booked slot leaves the free list

Red-step: src/booking/slots.test.ts
Co-Authored-By: ...
```

`git log -1 --format='%(trailers:key=Red-step,valueonly)'` must then print each path. verify fails on a `Red-step:` line that git does not read as a trailer.

- verify fails when a later commit, or the working tree, changes or removes a frozen line. Its list names each frozen test with the commit that froze it. Fix the code, not the test. A later scenario adds its tests on lines of their own. An import on one line that grows to name more from the same module, as a lint fix that merges imports leaves it, counts as unchanged.
- When a frozen test is wrong, ask the owner, and name the test and the reason. Only the session that talks with the owner approves the change, after the owner says yes to that test, with the approval line that verify prints, as for a protected config. A worker never adds an approval. Once a commit holds the approved version, it is the file's new base: later tests added to the file pass, and a change of a frozen or approved line needs a new approval.

## A change to behavior goes through OpenSpec

The specs in `openspec/specs/` say what the system does. A change to what a spec says, or new behavior no spec describes, goes through an OpenSpec change: propose, apply, archive. Load the skill `spec-checks:practice` before each step.

- The owner answers both gates: the proposal gate after propose, and the sync question before archive.
- One change goes on one branch, from proposal to archive.
- A fix that makes the code do what a spec already says needs no change.

## Issues

The issues are Backlog.md tasks in `backlog/`. Load the skill `backlog:practice` before you file, take, hand out, finish or archive a task.

- The owner reviews a plan that holds a product, architecture or workflow decision.

## Branches and merges

- The base branch is `main`. Each piece of work gets its own branch, in its own worktree.
- Worktrees go in `.claude/worktrees/`, one for each branch. Git ignores that folder, and Claude Code makes its own worktrees there too.
- A tool that scans the tree from the project root, such as a test runner, a linter or a formatter, skips `.claude/worktrees/`. Then it does not run the worktrees' copies of the code.
- Branches merge locally into `main`, in the main checkout: `git merge --no-ff <branch>`. The merge hook checks the protected configs first, as "Protected configs" says. Then remove the worktree and delete the branch.
- Push `main` only when the owner asks. This project opens no pull requests.

A project opens pull requests only for a reason, such as a CI pipeline that must pass before a merge. When this project gets one, replace the two lines on the local merge and on push with the rule that branches merge through pull requests. Then set the base to `origin/main` in `CONFIG.base` of `scripts/verify.mjs` and in `baseRefs` of `openspec/checks.json`, and in the commands above. Both are protected configs, so the owner approves each change.

## Characters in code

Write an invisible or look-alike character in code as a braced escape, such as `'\u{2028}'`, and in a regex with the `u` flag. The tool call that writes a file can turn a four-digit escape such as `\u2028` into the raw character. After such an edit, `grep -nP '[^\x00-\x7F]' <file>` lists every line that holds a non-ASCII character. Check each one is meant.

## Words

`GLOSSARY.md` holds the domain words, and they are binding. Use its term, never a synonym. A change that brings a new concept adds its term to the glossary in the same change.

Sharpen the words as you work with the owner:

- When the owner uses a word in another sense than the glossary gives it, say so, and ask which sense holds.
- When a word is vague or names two things, propose one exact term.
- When the owner says how something works and the code does otherwise, say so.
- When the owner says how two concepts relate, test it with a concrete edge case.
- When a term is settled, add it to the glossary right away, on the branch you work on. Add an `_Avoid_:` line for the synonyms it replaces.

The glossary holds only the words of this domain, not general programming terms. Define each word in one or two sentences that say what it is. Put no implementation details, decisions or notes in the glossary.

Write specs, docs and commit messages in plain English: one idea per sentence, active voice, one name per thing.
