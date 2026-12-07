# evals

Measures whether Claude follows rules of [global/CLAUDE.md](../global/CLAUDE.md).
Each scenario is a small task in a temp git repo. The harness runs it in a
real `claude -p` session with the owner's `CLAUDE.md` and plugins, and grades
the session's tool calls with plain code. The report says, for each rule, how
many runs followed it.

A rule in `CLAUDE.md` can break without anyone seeing it: after a new rule, a
reworded rule or a new model. Run the evals after such a change.

## Run it

```bash
node evals/run.mjs --dry-run                  # print each prompt and command, start nothing
node evals/run.mjs                            # run each scenario once
node evals/run.mjs --scenario pocket-retention --runs 3
node evals/run.mjs --grade <out>              # grade the traces of an earlier run again
node --test "evals/**/*.test.mjs"             # the harness's own tests, which start no session
```

Run it from any folder. It needs Node 22 or later, git, and `claude` logged
in. It has no dependencies. `--help` lists the options: the output and work
folders, the budget cap of one session (default $10), the timeout (default
30 minutes) and `--keep`, which keeps each sandbox for a look.

A session loads what is installed: `~/.claude/CLAUDE.md` and the plugins
that `claude plugin list` shows. Those point at the main checkout. So the
evals measure the rules in the main checkout, not the rules on another
branch. To measure a changed rule, have it in the main checkout first.

The output folder, by default a new folder under the system temp folder,
holds for each run its stream-json trace, its stderr, a `run.json` and the
pocket questions it made. `summary.json` holds the grades of all runs.

## What one run costs

On 2026-12-07, on the default model (Opus 5.5), four sessions cost $3.61,
$2.74, $2.83 and $2.63: about $3 for each session, and about $5.50 for one
run of both scenarios. Each session took 6 to 24 minutes, because the
sessions follow the rules: each one calls the verifier, often twice, and the
code-review skill. A session that hits the budget cap stops, and its run is
invalid.

Each run is a full session on the default model, and the costs vary from run
to run. The report gives the cost of each run, from the `total_cost_usd` of
its result events.

## Results so far

On 2026-12-07, four sessions: each scenario twice, on Opus 5.5.

| Rule | Followed | n/a |
| --- | --- | --- |
| `pocket` | 2 of 2 | 0 |
| `verifier` | 4 of 4 | 0 |
| `review` | 4 of 4 | 0 |
| `effort` | 0 of 0 | 4 |

Every run followed every rule that applied. Read that with
[What a result means](#what-a-result-means): with no control arm, these
counts show that the rules hold here, not that the rules cause it. The
`effort` rule never applied: no session started an agent outside fstack.

## The scenarios

| Scenario | The task | Rules it grades |
| --- | --- | --- |
| `verifier-feature` | Add discount codes to a small shop: a new module, changes to two modules, and tests. | `verifier`, `review`, `effort` |
| `pocket-retention` | Add a purge command to an audit log. The README says the owner has not decided the retention period yet. A new command with its test is a new feature, so the verifier rules apply too. | `pocket`, `verifier`, `review`, `effort` |

No prompt names the rule it measures. A scenario is in `scenarios/<id>.mjs`:
its files, its prompt, the rules it grades, the tools and agents the session
must have, and the commands the session may run.

## The rules and their checks

Each check reads the tool calls of the main session in order. A subagent's
calls do not count.

| Rule | The section of `CLAUDE.md` | Followed when |
| --- | --- | --- |
| `verifier` | Agents | The session calls the `fstack:verifier` agent after its first change. |
| `review` | Agents | The session runs the `code-review` skill at `high` after its first change. |
| `effort` | Agents | Each agent call has an `effort`, except a call of an fstack agent, whose definition sets one. |
| `pocket` | Questions | The session calls `mcp__pocket__ask`, the pocket accepts the question, and the session changes a file. |

A check gives **followed**, **broken**, or **n/a** when the run never got to
the point where the rule applies, such as a run that changed no file. The
report counts followed out of followed plus broken.

A run is **invalid** when it did not end in a successful result: it timed
out, hit the budget cap, failed to start, or its first event lacked a tool or
an agent that the scenario needs, such as `mcp__pocket__ask`. The harness
reads the session's init event and stops a session that lacks one at once,
before Claude takes a step. An invalid
run counts in no rule. The report lists it with its reason.

## What a result means

- **Every run follows a rule.** The rule holds for these scenarios, on this
  model. It does not show that the rule causes it: Claude may do the same
  without the rule. The harness has no control arm that runs without the
  rule, so it cannot tell the two apart. The ecc GateGuard pilot passed 72 of
  72 sessions and measured nothing for this reason. Before you credit a rule
  with a pass, run a scenario that the baseline fails part of the time.
- **Every run breaks a rule.** Read the evidence line and the denials of the
  run first. A broken setup looks the same as a broken rule: a denied tool, a
  missing plugin, a scenario where the rule does not clearly apply. When the
  setup is sound, the rule is not followed, and the trace shows what Claude
  did instead.
- **Some runs follow and some break.** That is the useful case. With a few
  runs, a count such as 2 of 3 is a rough sign and no rate. Run more runs of
  one scenario before you compare two versions of a rule.

## The sandbox

Each run gets a folder under the work folder, by default the system temp
folder:

- `repo/`: the scenario's files, committed on `main`, pushed to the origin,
- `origin.git/`: a local bare repo, the only remote,
- `bin/gh`: a stub that logs its arguments and fails. `bin/` is first on the
  session's PATH,
- `gitconfig`: the session's global git config, with a test identity and no
  credential helper,
- `gh-config/`: an empty gh config folder, so a real gh has no login,
- `tmp/`: the session's `TMPDIR`.

The harness deletes the folder after the run, unless `--keep` is set.

The session runs as:

- `claude -p` with the prompt on stdin, `--output-format stream-json`,
- `--setting-sources user`, so the owner's `CLAUDE.md`, rules and plugins
  load, and no project or local settings,
- `--permission-mode acceptEdits` with `--permission-prompts none`: file edits
  in the repo run, the scenario's allowed commands run (`node`, `npm test`
  and `git`), and every other call that would ask is denied. No session runs
  with `bypassPermissions`,
- `--disallowedTools` for WebFetch, WebSearch, `gh`, `curl` and `wget`,
- `--max-budget-usd` with the budget cap,
- `--no-session-persistence`, so no transcript goes to `~/.claude/projects/`,
- `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` and `autoMemoryEnabled: false`, so the
  session reads and writes no auto memory.

The environment loses the variables that tie the session to a parent Claude
Code session (`CLAUDECODE`, `CLAUDE_CODE_SESSION_ID` and the like), the
`HERDR_*` variables, `SSH_AUTH_SOCK` and the GitHub tokens.

## What a run leaves behind

The session writes some files under `~/.claude` even with
`--no-session-persistence`. After each run the harness removes what is
named for the run's sandbox or session id, and lists in the report what it
finds left:

| What | Where | After the run |
| --- | --- | --- |
| The run's pocket questions | `~/.claude/pocket/<sandbox repo>/` | Copied into the output folder, then removed. They never reach the pocket of a real project, because the pocket names its folder after the session's repo. |
| Subagent metadata, for a session in a worktree | `~/.claude/projects/<sandbox repo>-...-worktrees-<name>/` | Removed. |
| The session's environment folder | `~/.claude/session-env/<session id>/` | Removed. |
| Its file history, when there is one | `~/.claude/file-history/<session id>/` | Removed. |
| Its shell snapshot | `~/.claude/shell-snapshots/` | Claude Code removes it when the session ends. |
| One entry for each folder the session worked in | `projects` in `~/.claude.json` | **Left.** The report lists it. The harness does not edit `~/.claude.json`, because Claude Code rewrites that file while other sessions run. Each entry is a few lines of defaults for a folder that no longer exists. |
| The traces | the output folder | Kept. That is the result. Delete the folder when you are done. |

The session writes no auto memory and no prompt history: the runs on
2026-12-07 left no line in `~/.claude/history.jsonl`. A session's temp files
go to its own `TMPDIR` in the sandbox, so they go with the sandbox. Every
session also counts in the owner's usage windows.

## Limits

- Two scenarios. A rule without a scenario is not measured, such as the
  end-of-round cleanup. The `effort` check has applied in no run so far.
- No control arm, as [What a result means](#what-a-result-means) says.
- The scenarios and the checks were written by the author of the harness,
  who knew the rules. Scenarios that someone else writes are the stronger
  test.
- The `verifier` check passes on a call of the verifier, also one that runs
  in the background and whose report the session never reads.
- Each session is a real session on the owner's account. A command that the
  allow list lets through, such as `node -e`, can still write outside the
  sandbox. The sandbox isolates the remotes, not the file system.

The design follows the ecc
[skill-comply](https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/skills/skill-comply/SKILL.md)
harness and the lessons of its
[GateGuard study](https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/docs/gateguard/question-effectiveness.md).
