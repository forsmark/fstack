# fstack

Forsmark's Claude Code setup: plugins, skills, an output style, global
instructions and a status line. The repository is also a plugin marketplace
named `fstack`.

- [Layout](#layout)
- [Install](#install)
- [Plugins](#plugins)
- [Skills](#skills)
- [Output styles](#output-styles)
- [Global instructions](#global-instructions)
- [Deny list](#deny-list)
- [Status line](#status-line)
- [Context7](#context7)
- [Evals](#evals)
- [Add to the stack](#add-to-the-stack)
- [For agents](#for-agents)

## Layout

```
plugins/        plugins, installed from the fstack marketplace
plugins/fstack/ the fstack plugin, which holds the skills and agents
output-styles/  output styles, linked into ~/.claude/output-styles/
global/         CLAUDE.md, linked to ~/.claude/CLAUDE.md, and the deny list
statusline/     the status line script, which you link by hand
install.sh      links and installs all of the above, except the status line
scripts/        the check that holds this repo to its own rules, and the tests
evals/          scenarios that measure whether Claude follows global/CLAUDE.md
```

Each plugin, and each skill of the fstack plugin, has a README in its own folder.

## Install

```
git clone https://github.com/forsmark/fstack.git ~/dev/fstack
~/dev/fstack/install.sh
```

The script links each output style and the global `CLAUDE.md` into
`~/.claude/`. A file in the way moves to `<name>.bak.<time>`. It adds the
[deny list](#deny-list) to `~/.claude/settings.json` and keeps every other
setting there. The script then
adds the folder as the `fstack` marketplace and installs every plugin at user
scope, the `fstack` plugin with the skills included. It also checks the
`openspec` and `backlog` CLI versions. Run it again after you add a plugin. What is in place
stays as it is.

Output styles and `CLAUDE.md` are links, so an edit to them applies at once.
A plugin or a skill picks up an edit after `/reload-plugins`.

To install one plugin from GitHub, without a checkout:

```
/plugin install cache-warmer --marketplace forsmark/fstack
```

## Plugins

| Plugin | What it does |
| --- | --- |
| [cache-warmer](plugins/cache-warmer/README.md) | Keeps an idle session's 1-hour prompt cache warm with a cheap ping before it expires. Before it lets the cache lapse, it asks Claude for a handoff. |
| [email-guard](plugins/email-guard/README.md) | Blocks a tool call that would put a personal email address into a request header. |
| [usage-limits](plugins/usage-limits/README.md) | Reads the 5-hour and weekly usage windows, and stops the work at 90%. When only the 5-hour window is at 90%, the work resumes after its reset. Otherwise Claude writes a handoff. |
| [pocket](plugins/pocket/README.md) | Holds Claude's questions while you are away, so it can keep working. You answer when you are ready. In Herdr, the sidebar shows the count of open questions beside each session. |
| [image-preview](plugins/image-preview/README.md) | Shows a preview of an image in the transcript. |
| [ketch-first](plugins/ketch-first/README.md) | Answers WebSearch and WebFetch with the `ketch` CLI when it is installed. The built-in tool runs when ketch fails. |
| [spec-checks](plugins/spec-checks/README.md) | An OpenSpec working practice and the checks that hold specs to it, for projects that opt in. A local viewer shows the specs, the open changes and the Markdown files as web pages, also on your tailnet. |
| [backlog](plugins/backlog/README.md) | The Backlog.md practice: a task branch claims a task across worktrees, and a hook copies an OpenSpec change's `tasks.md` into the plan of its task. |

## Skills

The skills ship in the `fstack` plugin, so each one runs as
`/fstack:<skill>`, such as `/fstack:humanize`.

| Skill | What it does |
| --- | --- |
| [humanize](plugins/fstack/skills/humanize/README.md) | Audits or rewrites copy that people read, for writing that sounds machine-made. |
| [affected-tests](plugins/fstack/skills/affected-tests/README.md) | Each subagent runs only the tests its changes can reach. The full suite runs once per batch. |
| [new-project](plugins/fstack/skills/new-project/README.md) | Sets up a new project: git, AGENTS.md, a glossary, Backlog.md, OpenSpec, the spec checks and affected tests. |
| [update-project](plugins/fstack/skills/update-project/README.md) | Audits an existing repo against the practice that new-project sets up, and adopts the parts the owner picks. |
| [orchestrate](plugins/fstack/skills/orchestrate/README.md) | Plans work across subagents, forks and workflows: whether to split, how to split by context, and each agent's effort. |
| [design-loop](plugins/fstack/skills/design-loop/README.md) | Draws and revises wireframes with you in OpenPencil through MCP: Claude draws, you pin comments, Claude applies and answers them. For projects that opt in. |
| [writing-for-agents](plugins/fstack/skills/writing-for-agents/README.md) | A reference for documents that agents read: skills, agent files, `AGENTS.md` and `CLAUDE.md`. Ported from Matt Pocock's skills. |
| [diagnose](plugins/fstack/skills/diagnose/README.md) | A diagnosis loop for hard bugs: build a command that goes red on the bug before you guess at a cause. Ported from Matt Pocock's skills. |
| [grill](plugins/fstack/skills/grill/README.md) | Interviews you about a plan in rounds of questions until no decision is left open. Ported from Matt Pocock's skills. |
| [handoff](plugins/fstack/skills/handoff/README.md) | Writes a handoff document that lets a fresh session continue the work. usage-limits asks for one at 90% when the work cannot resume after the 5-hour reset, and cache-warmer before an idle session's cache lapses. A hook adds it to the session that `/clear` starts. A hook asks for one past 300K tokens and holds back automatic compaction until it is written. Ported from Matt Pocock's skills. |
| [openspec-migrate](plugins/fstack/skills/openspec-migrate/README.md) | Temporary. Moves one repo to OpenSpec 2.1 skills. |

The plugin also ships four agents for orchestrate. `fstack:reader` reads on
Haiku 5.5 at low effort. `fstack:worker` does one scoped task at medium
effort, and `fstack:verifier` checks finished work at medium effort.
`fstack:researcher` answers one open question from many sources at xhigh
effort, and writes the answer to a findings file. The worker, the verifier and
the researcher run on Opus, whatever model the session runs on.

## Output styles

[simple-technical](output-styles/simple-technical.md) makes Claude write
plain prose with one meaning. It follows the sentence rules of ASD-STE100
Simplified Technical English. Pick it with `/output-style`.

## Global instructions

[global/CLAUDE.md](global/CLAUDE.md) is linked to `~/.claude/CLAUDE.md`, which
every session loads. It tells Claude to put questions in the pocket, to change
the setup in this checkout, and to commit with the owner's GitHub noreply
address. It says that a change to the practice that projects follow also
changes the new-project and update-project skills. It sets the effort level of
each agent Claude starts, and sends Claude to the orchestrate skill before it
splits work. Before Claude reports work done, `fstack:verifier` checks it,
unless the change is small. A larger change also gets the built-in
`/code-review` at high. After a fix, the verifier checks once more, and only
the criteria that failed. At the end of an implementation round, Claude
removes the scratch files, worktrees and merged local branches that the round
made. Work goes on a branch in a worktree, and the branch merges locally
into the base. A pull request opens only for a reason, such as CI. The file
also holds the owner's stack for new projects: pnpm with turbo,
TypeScript 6, ESLint and Prettier. Projects stay on TypeScript 6 until
tooling such as ESLint supports TypeScript 7. A web front end adds React,
TanStack Router, TanStack Query, Tailwind CSS and Motion. The ketch rules moved to the
ketch-first plugin.

## Deny list

[global/deny-rules.json](global/deny-rules.json) holds permission deny rules
for every session. Sessions read untrusted pages and repositories, and text in
them can ask Claude to read a key or to run a script from the web. A deny rule
refuses that tool call, and no allow rule in another settings file undoes it.
The list starts from the baseline in the
[ecc security guide](https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/the-security-guide.md).

The list blocks:

- Reads of key and credential files in the home folder: everything in
  `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.azure`, `~/.config/gcloud` and
  `~/.kube`, and the token files `~/.docker/config.json`,
  `~/.config/gh/hosts.yml`, `~/.claude/.credentials.json`, `~/.netrc`,
  `~/.git-credentials`, `~/.npmrc` and `~/.pypirc`. With
  `CLAUDE_CONFIG_DIR` set to another folder, Claude Code keeps its
  `.credentials.json` there, and the list does not cover it. Add a rule for
  it, such as `Read(~/<that folder>/.credentials.json)`.
- Reads of each file whose name starts with `.env`, at any depth under the
  session's folder, such as `.env`, `.env.local` and `.envrc`. The templates
  `.env.example`, `.env.sample` and `.env.template` stay readable.
- A shell that reads its commands from a pipe: `sh`, `bash` or `zsh` with no
  argument, with `-s` or with `-`, and each of these after `sudo` or
  `sudo -E`. So `curl <url> | bash`, `curl <url> | sudo bash -s -- --yes`
  and `wget -qO- <url> | sh` stop, and so does `printf 'ls\n' | sh`.

The `.env` rule also stops Claude from copying a `.env` file into a worktree:
Claude Code counts `cp .env <folder>` as a read, and a Read rule also stops
Write. A hook of the [fstack plugin](plugins/fstack/README.md) copies the
files instead. After a `git worktree add` or an `EnterWorktree`, it copies them
into each worktree that the call made inside the checkout. Claude gets only
the names of the files.

Where the rules apply, as the
[Claude Code permission docs](https://code.claude.com/docs/en/permissions)
say and as test sessions on Claude Code 2.1.337, in default and auto mode,
showed:

- The Read tool. A Read deny rule also stops the Edit and Write tools on the
  same path. It does not stop NotebookEdit, which only an `Edit(...)` rule
  stops. The paths in the list hold no notebooks, so the list has no Edit
  rules. A `Write(...)` rule, as in the ecc guide, matches nothing.
- Grep, Glob and `@` mentions, as far as Claude Code can tell the path.
- Bash commands that Claude Code knows as file commands, such as `cat .env`,
  `head .env` and `cat ~/.ssh/config`, and input redirects such as `< .env`.

What the rules do not stop:

- A command that reads a file without naming it, such as `grep -r TOKEN .`,
  or a program that opens the file itself, such as
  `node -e "...readFileSync('.env')..."`. Both printed a `.env` file in a
  test session.
- A `.env` file outside the session's folder.
- A shell that the rule text does not match:
  - a shell by its path, such as `/bin/bash`, or through `env bash`
  - a shell with other flags or flags joined together, such as `bash -x`,
    `bash -es` or `sh -e -s`
  - `sudo` with other options, such as `sudo -u root bash` or `sudo -i`
  - another shell or interpreter, such as `dash`, `ksh`, `fish`, `python3` or
    `node`
  - `bash <(curl <url>)`, `bash -c "$(curl <url>)"`, or a script that is
    downloaded to a file and run after
- Data that goes out. `curl`, `ssh`, `scp` and `nc` stay allowed. The ecc
  guide also denies `ssh`, `scp` and `nc`. fstack leaves them out, because
  they are normal work and other commands can send data out too.

A Bash rule matches the text of the command, so it is not a boundary. For
limits that hold whatever the command, turn on the
[sandbox](https://code.claude.com/docs/en/sandboxing).

The list leaves alone git over SSH, because git starts `ssh` itself and not
through a tool call. It also leaves alone `bash <script>`, `bash -c '...'`,
`bash -n <script>`, `sudo bash <script>`, and the commands that the fstack
plugins run.

To install the list, or to take it out again:

```bash
~/dev/fstack/global/deny-rules.sh install
~/dev/fstack/global/deny-rules.sh remove
```

`install` puts the rules as one block at the start of `permissions.deny` in
`~/.claude/settings.json`, or in `$CLAUDE_CONFIG_DIR/settings.json` when that
is set. Every other key and rule stays. A second run changes nothing.
`remove` takes out each rule that is the same as a rule in the current list.
A rule of your own with the same text goes too. Both need `jq`, and both
leave a file they cannot read or parse as it is. Give a settings file as the
second argument to change that file instead. A session started after the
change applies the rules.

A `Read(!...)` rule carves its paths out of every path rule before it in the
same settings file. The list's own exceptions, such as `Read(!.env.example)`,
come first, so they reach only the list's rules. Put an exception of your own
after the list's rules.

To change the list, run `remove` first, then edit
`global/deny-rules.json`, then run `install`. A rule that you take out of the
list after an install stays in `settings.json`, because `remove` only knows
the current list.

To try the list in one session without an install:

```bash
claude --settings ~/dev/fstack/global/deny-rules.json
```

## Status line

[statusline/statusline.sh](statusline/statusline.sh) draws two lines under
the prompt:

```
Opus 5.5 med | Ctx: 51k/1M (5%) | 5h: 12% (11:00) | Week: 40% (Mon 09:00)
🔌 ON | 📁 fstack | 🌿 main
```

- Line 1 shows the model, the effort level and the context use. Then it shows
  the 5-hour and weekly usage with their reset times. A usage figure turns
  yellow at 50% and red at 75%.
- Line 2 starts with the Remote Control state: `🔌 ON` in green or `🚫 OFF`
  in red. Then it shows the folder and the git branch.

The status line input has no Remote Control field. The script reads the
session file that Claude Code keeps in `~/.claude/sessions/` instead. The
script also writes the usage figures to `~/.claude/usage/limits.json`, and the
usage-limits plugin reads that file.

The script needs bash, `jq` and git. The reset times need GNU `date`, so on
macOS the script leaves them out.

`install.sh` does not install the status line. To install it on a machine:

1. Link the script. Move any file at `~/.claude/statusline.sh` aside first.

   ```bash
   ln -s ~/dev/fstack/statusline/statusline.sh ~/.claude/statusline.sh
   ```

2. Add this block to `~/.claude/settings.json`:

   ```json
   "statusLine": {
     "type": "command",
     "command": "~/.claude/statusline.sh"
   }
   ```

3. Start a new session.

The script is a link, so an edit in the checkout applies at once.

## Context7

[Context7](https://context7.com) gives Claude current library docs through an
MCP server. The owner's machine has it at user scope. `install.sh` does not
set it up. To set it up on a machine:

1. Run the setup. It needs Node.js 22.13 or later.

   ```bash
   npx ctx7@latest setup --claude --mcp --oauth --yes
   ```

   The setup adds three things at user scope:

   - the `context7` MCP server in `~/.claude.json`
   - a rule at `~/.claude/rules/context7.md`, which tells Claude to fetch
     library docs through Context7
   - a skill at `~/.claude/skills/context7-mcp/`

2. Restart Claude Code. Run `/mcp`, select `context7`, then select
   **Authenticate**, and sign in in the browser.
3. Run `claude mcp get context7`. The status must no longer say
   `Needs authentication`.

To remove Context7, run `npx ctx7 remove --claude --mcp`.

## Evals

[evals/](evals/README.md) measures whether Claude follows the rules of
`global/CLAUDE.md`. It runs scenarios in real `claude -p` sessions, each in a
temp git repo with a local bare origin and a stub `gh`, and grades the tool
calls of each session with plain code. The report says, for each rule, how
many runs followed it, and how many hidden tests the finished work passed.
Two scenarios cover the verifier rule and the pocket rule. `--without <rule>`
runs each scenario that grades the rule with the whole CLAUDE.md and without
that rule, each arm with its own copy of the fstack plugin, and compares the
two arms on the rule, the cost and the hidden tests. Each run is a paid session, so start with the dry run:

```bash
node evals/run.mjs --dry-run
node evals/run.mjs
node evals/run.mjs --dry-run --without verifier
```

## Add to the stack

- A plugin goes in `plugins/<name>/`, with a README and an entry in
  `.claude-plugin/marketplace.json`.
- A skill goes in `plugins/fstack/skills/<name>/`, with a `SKILL.md` and a
  README.
- An agent goes in `plugins/fstack/agents/<name>.md`. Name it in the fstack
  plugin README.
- An output style goes in `output-styles/<name>.md`.
- A change to the practice that projects follow, such as a new template
  file or a new rule in the `AGENTS.md` template, also changes
  `new-project` and `update-project`. The update-project audit must find
  the new part, and its steps must say how an existing repo adopts it.

Run `node scripts/check-repo.mjs` from the repo root. It checks each rule
above except the last, and the frontmatter of each agent and skill. It also
checks each file that git tracks or would add for a home path of a real user
and for an invisible or bidirectional character. Each failure names the file
and the rule. Then run `install.sh`.

## For agents

This section is for a Claude Code session that a user points at this
repository with a request such as "I want this". Read it before you install
anything.

### Do not run install.sh as is

`install.sh` installs everything, and it is personal to the owner:

- It replaces the user's `~/.claude/CLAUDE.md` with a link to
  `global/CLAUDE.md`. The old file moves to `CLAUDE.md.bak.<time>`.
- It adds the deny list to the user's `~/.claude/settings.json`. The other
  settings stay.
- It installs every plugin, including the mods, which need a Claude Code build that loads mods.
- It warns when the `openspec` CLI is not version 2.1.0, and when the
  `backlog` CLI is not version 1.57.4.

Ask the user which parts they want. Then install those parts one by one, as
the steps below show.

### What each part needs

| Part | Needs | Change before you install |
| --- | --- | --- |
| Mods: cache-warmer, email-guard, usage-limits, pocket, image-preview, ketch-first | A Claude Code build that loads mods. A mod is a plugin whose `hooks/hooks.json` names TypeScript modules under `"modules"`. | email-guard: put the user's addresses in `~/.config/email-guard/emails`, one per line. Without the file it guards the global git `user.email`. ketch-first: nothing. It does nothing without `ketch`. usage-limits and cache-warmer: install the fstack plugin too, for the handoff skill that their notes name. pocket: to see the count in Herdr's sidebar, add `$pocket` to Herdr's agent rows, as its README shows. |
| spec-checks | Node 22 or later, the `openspec` CLI 2.1.0, git. The coverage check loads `typescript` from the project. | None |
| humanize | Nothing | None |
| affected-tests | Node 22 or later. The heavy lock needs `flock`, so it is Linux only. | None |
| backlog | Node 22 or later, git, the `backlog` CLI (Backlog.md) 1.57.4: `npm i -g backlog.md@1.57.4`. | None |
| new-project | The spec-checks and backlog plugins, the `openspec` CLI, the `backlog` CLI. `gh` only to create a GitHub repository. | None |
| update-project | Node 22 or later, git. The same plugins and CLIs as new-project for the parts it adopts. | None |
| orchestrate | Nothing. With the usage-limits plugin, it reads the usage before a large split. | None |
| design-loop | An OpenPencil Cloud server that the user's browser and the session both reach, added to Claude Code as the MCP server `openpencil`. | None. Without a server the skill does nothing. |
| writing-for-agents, diagnose, grill | Nothing | None |
| handoff, and its hook in the fstack plugin | Node 22 or later | None |
| The worktree hook of the fstack plugin | Node 22 or later, git | None. A project that needs other local files in its worktrees names them in `.worktreeinclude`. |
| openspec-migrate | The `openspec` CLI 2.1.0. | Temporary and personal. It ships with the other skills, and only the user can start it. Leave it unused. |
| simple-technical | Nothing | None |
| global/CLAUDE.md | The pocket plugin, for its Questions section. The fstack plugin, for its Agents section. | It holds the owner's GitHub noreply address and stack. Write the user's own in their place, or skip it. |
| Deny list | bash, `jq`. | Show the user the list in [Deny list](#deny-list). Take out of `global/deny-rules.json` each rule that blocks the user's work, such as `Read(~/.kube/**)` for a user who has Claude read a kubeconfig. `install.sh` adds the whole file again on each run. After an install, run `global/deny-rules.sh remove` before you edit the list, then install again. |
| statusline | bash, `jq`, git. GNU `date` for the reset times. | It replaces the user's own status line. Ask first. |
| Context7 | Node.js 22.13 or later. The user signs in to Context7 in the browser. | Not in this repository. Its rule sends library questions to Context7. Ask first. |

### Install one part

Clone the repository first. Use a path the user chooses, such as `~/dev/fstack`.

An output style:

```bash
ln -s ~/dev/fstack/output-styles/<name>.md ~/.claude/output-styles/<name>.md
```

A plugin, or all the skills and agents through the `fstack` plugin:

```bash
claude plugin marketplace add ~/dev/fstack
claude plugin install <name>@fstack --scope user
```

After a plugin install, the user runs `/reload-plugins` or starts a new
session.

The deny list:

```bash
~/dev/fstack/global/deny-rules.sh install
```

To install the status line, follow the steps in [Status line](#status-line).
To set up Context7, follow the steps in [Context7](#context7).

### Check the result

- A skill shows in `/skills`, and the user can start it as `/fstack:<name>`.
- An agent shows in `/agents` as `fstack:<name>`.
- A plugin shows in `claude plugin list` as `<name>@fstack`.
- The deny list: `/permissions` in a new session lists its rules under Deny.
- For spec-checks: `spec-checks --help` prints its commands in a new session.
  The plugin's `bin/` folder is on the Bash PATH only inside Claude Code.
- For spec-checks development: `cd plugins/spec-checks && pnpm install && pnpm test`.
- For backlog development: `cd plugins/backlog && pnpm test`. The end-to-end
  tests skip without the `backlog` CLI.
- For a change to this repository: `node scripts/check-repo.mjs` from the
  repo root, and for a change to the check or to the deny list script,
  `node --test "scripts/**/*.test.mjs"`.
- For a change to the evals: `node --test "evals/**/*.test.mjs"`. The tests
  start no session.
- For a change to the worktree hook or the handoff hook of the fstack plugin:
  `node --test plugins/fstack/test/*.test.mjs`.
- For update-project development:
  `node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs`.
- For affected-tests development: copy `plugins/fstack/skills/affected-tests/templates/`
  into the `scripts/` folder of a scratch git repository, commit, and run
  `node --test "scripts/**/*.test.mjs"` there. The tests find their files from
  the project root, so they fail in the templates folder.
