# fstack

The plugin that holds the fstack skills. Each skill runs as
`/fstack:<skill>`:

- [humanize](skills/humanize/README.md)
- [affected-tests](skills/affected-tests/README.md)
- [new-project](skills/new-project/README.md)
- [update-project](skills/update-project/README.md)
- [orchestrate](skills/orchestrate/README.md)
- [design-loop](skills/design-loop/README.md)
- [writing-for-agents](skills/writing-for-agents/README.md)
- [diagnose](skills/diagnose/README.md)
- [grill](skills/grill/README.md)
- [handoff](skills/handoff/README.md)
- [openspec-migrate](skills/openspec-migrate/README.md)

It also holds four agents, which the orchestrate skill hands work to. The
reader runs on Haiku 5.5. The worker, the verifier and the researcher run on
Opus, whatever model the session runs on. Each agent sets its own effort level:

- `fstack:reader`, low: reads and reports, and changes nothing.
- `fstack:worker`, medium: does one scoped task, such as a change with its tests.
- `fstack:verifier`, medium: checks finished work against criteria, and changes nothing in the work. To see a test go red, it breaks the code in a throwaway worktree.
- `fstack:researcher`, xhigh: answers one open question from many sources, and writes only its findings file.

It also holds a hook that copies the main checkout's `.env` files into each
worktree that Claude makes. The fstack deny list stops Claude from reading a
`.env` file, and Claude Code counts a `cp` of one as a read, so Claude cannot
copy it itself. The hook copies the files in its own process, and Claude gets
only their names:

- Before a Bash call that runs `git worktree add`, and before `EnterWorktree`,
  the hook records the repo's worktrees. After the call, it copies only into
  the worktrees that the call made. A worktree that was there before, such as
  one of another session, stays as it is.
- It copies the files that git ignores and that `.worktreeinclude` in the main
  checkout names, in `.gitignore` syntax. Claude Code reads the same file for
  the worktrees that it makes itself. Without the file, the patterns are
  `.env` and `.env.*`.
- Unlike Claude Code, it copies no file out of a folder that git ignores as a
  whole, such as `node_modules`, even when `.worktreeinclude` names the file.
  To have such a file copied, ignore the file in `.gitignore`, not its folder.
  In a project with the template list of protected configs, each `.gitignore`
  change on a branch waits for the owner's approval.
- It copies a regular file, or a link to one as a regular file. It skips a
  folder, a broken link, and a file that git does not ignore in the worktree.
- It never overwrites a file that the worktree has, and it keeps the file's
  mode.
- It copies only into worktrees inside the main checkout, such as
  `.claude/worktrees/<name>`. The deny list covers `.env` files only under the
  session's folder, so a copy elsewhere, such as in `/tmp`, would be readable.

It also holds a hook that adds the handoff of the handoff skill to the session
that `/clear` starts, so you do not ask Claude to read it. See
[After /clear](skills/handoff/README.md#after-clear).

Run the tests of both hooks with `node --test plugins/fstack/test/*.test.mjs`
from the repo root.

Install it alone with:

```
/plugin install fstack --marketplace forsmark/fstack
```

A skill's own files are under `${CLAUDE_SKILL_DIR}`. new-project copies the
affected-tests templates from `${CLAUDE_PLUGIN_ROOT}/skills/affected-tests/`.
update-project reads the templates of new-project and affected-tests.

The skills writing-for-agents, diagnose, grill and handoff are rewritten from Matt
Pocock's skills under the MIT license. [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)
holds the notice.
