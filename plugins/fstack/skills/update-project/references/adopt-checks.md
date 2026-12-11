# Adopt the spec checks

The spec-checks plugin holds the practice skill, the `spec-checks` CLI and a hook. All three do nothing in a repo without `openspec/checks.json`. This reference opts one repo in. Do it on the branch of the update or the migration, in a commit of its own.

The templates are in the plugin's `templates/` folder. Find it with:

```bash
dirname "$(dirname "$(command -v spec-checks)")"
```

## Steps

1. Copy `templates/openspec/checks.json` to the repo's `openspec/checks.json`. Then edit it with the owner:
   - `baseRefs`: the branch that work merges into. That is `main` when branches merge locally, the default, and `origin/main` when they merge through pull requests. List a second ref when a release branch comes first.
   - `coverage.adapters`: one entry per test runner the repo has, with the folders its tests are in. Remove the runners it lacks.
   - `glossary`: the file with the repo's `**Term**:` lines, or `null` when it has none. Only `claims` reads it.
   - `checks`: remove a check the owner does not want yet.
2. Copy the baseline files the config names from `templates/`. Each one starts with a header and no lines.
3. Write today's gaps into the baselines. This is the one branch where a baseline may start with lines:

   ```bash
   spec-checks validate --write
   spec-checks shall --write
   spec-checks repeated --write
   spec-checks coverage --write
   ```

4. Run `spec-checks verify`. It passes now, because every gap is on a baseline. Report the count of each baseline to the owner. From here on, each baseline only shrinks.
5. When the repo uses Playwright, copy `templates/e2e/support/covers.ts` into the repo's e2e support folder.
6. For CI, run `spec-checks vendor`. It copies the CLI to `tools/spec-checks/`. Once `scripts/verify/protected-configs.txt` holds the line `tools/spec-checks/**`, the copy is a protected config: each later change to it, and each file added to it, waits for the owner. A first vendoring in a repo whose list already holds the line waits too. Approve it, and each upgrade, with one question, as "Approve a change" in the `affected-tests` skill says: commit the vendored files, then run `spec-checks vendor` again on the branch and see no change in `git status --short tools/spec-checks`. Add the job from `templates/ci/spec-checks.yml` to the repo's workflow, or call `node tools/spec-checks/bin/spec-checks verify` from the repo's own verify command. Exclude `tools/spec-checks/` from the linter and the formatter. When the repo's verify command is `scripts/verify.mjs` from the affected-tests skill, keep the spec checks out of its `CONFIG.checks`: the current template runs the vendored CLI by itself, and a copy that the audit calls `old` gets this with the merge of the newer template. List the spec checks in AGENTS.md as their own command too, as new-project does.
7. Add this line under `context` in `openspec/config.yaml`, so every OpenSpec step knows the practice:

   ```yaml
   context: |
     This repo follows the spec-checks practice: load the skill spec-checks:practice before you propose, apply or archive a change. Run spec-checks verify before you archive.
   ```

   Keep any context lines that are already there.
8. Name the gate reviewers and the base branch in AGENTS.md, if it does not say yet. The practice skill reads them there.
