# new-project

Sets up the agent layer of a new project. Only you start it:

```
/fstack:new-project lendly
```

It asks for the folder, the purpose, the stack and the first domain words,
and whether the project uses the design loop of the
[design-loop](../design-loop/README.md) skill. With a yes, `AGENTS.md` gets
the section "Design loop" with the address of your OpenPencil server.
Then it makes a git repo on `main` with these parts:

- `AGENTS.md`, and a `CLAUDE.md` that imports it;
- an empty `GLOSSARY.md`;
- Backlog.md for the issues, with the `backlog:practice` skill named in
  `AGENTS.md`;
- OpenSpec, with project skills until the global skills exist;
- the spec checks, opted in with empty baselines and a vendored CLI, which
  verify also runs;
- the affected-tests scripts, with the protected configs: verify fails when a
  branch changes a lint, format or compiler config without your approval, a
  merge hook checks each branch with the code of `main` before its merge
  commit, and
  `.claude/settings.json` asks you before an edit of the approvals.

It runs the checks, makes the first commit and offers to create a private
GitHub repository. App code and the stack are left to the first OpenSpec
change, which also fills in the test commands.

For a repo that already has code, use
[update-project](../update-project/README.md). It audits the repo against the
same practice and adopts the parts you pick.
