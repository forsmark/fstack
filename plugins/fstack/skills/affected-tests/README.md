# affected-tests

Each subagent runs only the tests its changes can reach, and the full suite
runs once per batch. The skill holds the rules and one reference per test
stack: Turborepo, Vitest, Playwright and `node --test`. Its templates go into
a project's scripts folder, and the project owns them:

- `verify.mjs`, with `--affected` and `--base <ref>`. `--list` prints each
  changed file, the rule it matched and the commands a run starts, and runs
  nothing. `--affected` refuses to run until `--list` printed the same list.
  When the project has the vendored spec checks at
  `tools/spec-checks/bin/spec-checks`, verify runs them too, before the tests.
  It fails when `openspec/checks.json` exists and the CLI does not. A CI job
  that runs verify then needs the install steps of the spec-checks plugin's
  `templates/ci/spec-checks.yml`: the `openspec` CLI, and the project's
  dependencies for `typescript`.
- The scope rules, and a guard test that fails when a test reads a file in
  another package with no entry that runs it.
- A machine-wide lock, so only one heavy job runs at a time.
- A record of a pass on a clean tree that holds the base, so a merge step skips a second run.
- The protected configs: verify fails when a branch changes a lint, format or
  compiler config, such as `eslint.config.mjs`, `.prettierrc` or
  `tsconfig.json`, the vendored spec-checks CLI, the `checks`, `extra` and
  `baseRefs` keys of `openspec/checks.json`, or the guard itself with the
  modules that verify runs before any check, without the owner's approval. A `spec-checks vendor` upgrade needs one line for each changed
  file. The session commits the vendored files, runs `spec-checks vendor`
  again itself and sees no change, then the owner approves the upgrade with one answer. verify
  runs the base's copy of the check. Since the branch's own `verify.mjs` can
  be changed to pass, each merge also runs
  `node scripts/verify/protected-configs.mjs --branch <branch>` from the base:
  the merge hook, `verify/merge-hook.sh`, which each clone installs as its
  `prepare-commit-msg` hook, runs it before each merge commit in the main
  checkout, with HEAD's copy of the check. verify installs the base's copy
  of the hook by itself, and sets `merge.ff=false`, so a merge that could
  fast-forward makes a merge commit too. The hook runs a project's own
  `prepare-commit-msg` after its check, and a husky hook calls it with one
  line. The owner approves one file at one content, or one set
  of protected keys, with a line in `config-approvals.txt`. The project's
  `.claude/settings.json` asks the owner before an Edit or Write of that file
  in every permission mode. A write through Bash or a script stays open
  without the sandbox. A repo that adopts the check passes on the branch that
  adds the list.

- The frozen tests: verify fails when a branch changes or removes a line
  that a red step froze, without the owner's approval. A red step is a
  commit with a `Red-step: <test file>` trailer, and it freezes the lines it
  added or changed in that file. Tests added below them need no approval.
  The owner approves a change with a line in `config-approvals.txt`, as for
  a config. The check lives in verify, and `verify/frozen-tests.mjs` is a
  protected config, so the merge hook refuses a branch that changes it.

A project also edits two files of its own, the list of protected configs and
the approvals. The audit checks only that they exist. Every other template
carries an `fstack template` line, a hash of its code without its comments.
The project keeps most of them as they are, such as `heavy-lock.mjs`,
`verify/protected-configs.mjs` and `verify/merge-hook.sh`, and the audit
compares such a copy with the template, apart from formatting. When a copy
differs, the line tells how: an older copy names another line or none, and an
edited copy names the template's line. An older copy can hold edits too: a
copy made before its template had a line names none, and a line that names an
older version cannot show that the copy stayed as it was. So an update merges
the template's code into an older copy, and shows the owner each difference
that the template does not explain before it goes. A copy with the template's
code and other comments is old too, and the audit says so. Taking the
template's copy changes no code, and brings the line.

A project edits four templates for its layout: CONFIG in `verify.mjs`, the
layout in `verify/affected.mjs`, and the tests that follow them in
`verify/affected.test.mjs` and `verify/record.test.mjs`. So the
update-project audit compares those files by their `fstack template` line,
and checks that a copy holds the template's test titles, or for a module the
names it declares at the top level and imports from its own modules. For
`verify.mjs` and `verify/affected.mjs` it reads only the line and the names,
not the bodies of the functions, so a merge that takes a new line takes the
whole code of the new template. A change to a template's code also changes its
line, and a change to a comment on a line of its own does not. A comment with
code before or after it on the same line counts as code. In
`verify/merge-hook.sh` the line is a `#` comment, and the shebang counts as
code. The indent and the blank lines of a shell script do not count. The test of the
audit, `update-project/scripts/audit.test.mjs`, fails until the line changes,
and names the new line.
