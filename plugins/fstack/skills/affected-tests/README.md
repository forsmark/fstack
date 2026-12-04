# affected-tests

Each subagent runs only the tests its changes can reach, and the full suite
runs once per batch. The skill holds the rules and one reference per test
stack: Turborepo, Vitest, Playwright and `node --test`. Its templates go into
a project's scripts folder, and the project owns them:

- `verify.mjs`, with `--affected` and `--base <ref>`. `--list` prints each
  changed file, the rule it matched and the commands a run starts, and runs
  nothing. `--affected` refuses to run until `--list` printed the same list.
- The scope rules, and a guard test that fails when a test reads a file in
  another package with no entry that runs it.
- A machine-wide lock, so only one heavy job runs at a time.
- A record of a pass on a clean tree that holds the base, so a merge step skips a second run.

A project edits the end-to-end test in `templates/verify/record.test.mjs` for
its layout, so the update-project audit compares that file by its `fstack
template` line and its tests. A change to the template's code also changes
that line, and a change to a comment on a line of its own does not. A comment
after code on the same line counts as code. The test of the audit,
`update-project/scripts/audit.test.mjs`, fails until the line changes, and
names the new line.
