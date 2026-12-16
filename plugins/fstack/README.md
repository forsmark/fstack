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

### Handoff before compaction

Automatic compaction sums up a long session in place. A handoff and `/clear`
start a fresh session from a summary that Claude wrote for that purpose, so
the hooks of `hooks/handoff-ask.mjs` ask for one first:

- **Stop**: when Claude ends a turn and the session's context holds more than
  the threshold, the hook keeps Claude going once, with a reason that asks for
  a handoff with the handoff skill. Claude writes it, then ends the turn by
  telling you to type `/clear`, which only you can do. The hook asks once per
  session, and never while a Stop hook already keeps Claude going.
- **PreCompact**, `auto` only: while the handoff is due, the hook blocks
  automatic compaction, and Claude Code tries again before the next request.
  The handoff is due from the ask until a new handoff of the project folder
  is saved. Once the context reaches the ceiling, compaction runs as the
  fallback, and later compactions of the session run too. The fallback also
  runs when no answer came since the last block, because the block then made
  a request fail, as when Claude Code compacts to recover from the context
  limit.

A manual `/compact` is never blocked. A session under the threshold sees no
change. Neither hook blocks anything when it cannot read the context size
from the transcript, or after an error of its own.

The context size is the input tokens of the last answer in the transcript,
cache reads and writes included. The context window comes from the model of
that answer: 1M for Opus 4.7 and later, Sonnet 5 and later, Haiku 5.5 and the
Fable models, and 200K for older models without `[1m]`. With
`CLAUDE_CODE_DISABLE_1M_CONTEXT=1` each model counts as 200K. For a model the
hook does not know, the ceiling is the threshold, so compaction is never
blocked.

Change the defaults with these environment variables, in your shell or in the
`env` of a settings file. A count takes a `k` or `M` suffix:

| Variable                         | Default | Meaning                                                        |
| -------------------------------- | ------- | -------------------------------------------------------------- |
| `FSTACK_HANDOFF_ASK_TOKENS`      | `300k`  | The threshold of the ask. `0` turns both hooks off.            |
| `FSTACK_HANDOFF_CEILING_PERCENT` | `80`    | The ceiling, as a percentage of the model's context window.    |
| `FSTACK_HANDOFF_CEILING_TOKENS`  | none    | The ceiling as a count. It wins over the percentage when set.  |

With the defaults, a session on a 1M model is asked at 300K. Claude Code
compacts such a session near 400K by default, so compaction then waits for
the handoff up to 800K. On a 200K window the session compacts before it
reaches 300K, so set a lower threshold there, such as `120k`.

Run the tests of the hooks with `node --test plugins/fstack/test/*.test.mjs`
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
