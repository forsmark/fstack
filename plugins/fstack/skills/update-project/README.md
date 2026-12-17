# update-project

Brings an existing repo up to the fstack practice, the one that
[new-project](../new-project/README.md) sets up in a new repo. Only you start
it:

```
/fstack:update-project status
/fstack:update-project
```

`status` runs the audit and changes nothing. The audit compares the repo with
the practice, part by part: the agent files, the ignored files, OpenSpec, the
spec checks, affected tests and Backlog.md. It also reports the stack, but
never changes it. A project opts in to the design loop of the
[design-loop](../design-loop/README.md) skill, so the audit checks that part
only in a repo whose `AGENTS.md` has the section "Design loop". The affected-tests part covers the protected configs, the
ask rules in `.claude/settings.json` that guard their approvals, and the merge
hook that each clone installs.

`/fstack:update-project` asks which parts to adopt. It adopts each one on the
branch `chore/fstack-update`, with one commit per part, and adds to the repo's
own text without rewriting it. Then it runs the checks, merges the branch as
the repo's own rule says, and reports. With pull requests, it pushes the branch
and opens the pull request itself.

The audit reads the templates of new-project and affected-tests, so it follows
them when they change. A repo with OpenSpec 1.x skills runs
[openspec-migrate](../openspec-migrate/README.md) first.

Run the tests of the audit with:

```
node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs
```

One test builds a repo from the new-project templates and expects no gaps. It
fails when the two skills disagree.
