---
id: TASK-11
title: Nothing measures whether Claude follows the rules in global/CLAUDE.md
status: In Progress
assignee:
  - '@worker-11'
created_date: '2026-12-07T10:07:54Z'
updated_date: '2026-12-07T12:04:19Z'
labels:
  - global-claude-md
dependencies: []
references:
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/skills/skill-comply/SKILL.md
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/docs/gateguard/question-effectiveness.md
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
global/CLAUDE.md sets rules that an agent can skip without anyone seeing it: put each question in the pocket, give finished work to fstack:verifier before the report, clean up at the end of a round, and set an effort level for each agent. No test in fstack measures whether Claude follows them. A new rule, a reworded rule or a new model can break one, and the break shows only when someone notices it in a session.

The ecc repo has a harness for this. Its skill-comply runs `claude -p` scenarios in a temp git repo with a local bare origin and a stub `gh`, at three levels of prompt support, and grades the tool-call trace against the expected steps. Its GateGuard study shows how to keep such a test honest: a placebo arm, a pass bar fixed before the run, scenarios that the baseline fails part of the time, and null results reported. Its pilot passed every session in every arm, 72 of 72, so it measured nothing.

Source: the comparison of ecc (github.com/affaan-m/ecc at commit 4adeee6) on 2026-12-07. The owner asked to "compile a list of interesting practices and takeaways that could be beneficial for the fstack setup", and picked this item from the list.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 One command runs scenarios against rules of global/CLAUDE.md and reports, for each rule, how many runs followed it
- [ ] #2 The verifier rule and the pocket rule each have a scenario whose prompt does not mention the rule
- [ ] #3 No run changes the fstack checkout, the user's settings or memory, or any remote
- [ ] #4 The README says how to run it, what one run costs, and what a result means when every scenario passes or every scenario fails
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. evals/ holds the harness: run.mjs (CLI), lib/trace.mjs (parse stream-json), lib/grade.mjs (one deterministic check per rule), lib/sandbox.mjs (temp repo, bare origin, stub gh, session env, cleanup and residue scan), lib/session.mjs (spawn, preflight, timeout), scenarios/*.mjs. Node 22 built-ins only.
2. Scenarios: verifier-feature (a feature across three modules; grades verifier, review, effort) and pocket-retention (a purge command whose retention period only the owner knows; grades pocket, verifier, review, effort). No prompt names a rule.
3. Session: claude -p, prompt on stdin, stream-json, --no-session-persistence, --setting-sources user, acceptEdits with --permission-prompts none and an allow list of node, npm test and git, web and gh denied, a budget cap, auto memory off, the parent session's variables and HERDR_* removed, GIT_CONFIG_GLOBAL, GH_CONFIG_DIR and TMPDIR in the sandbox. A preflight on the init event stops a session whose tool or agent is missing.
4. After each run: copy and remove the run's pocket folders, remove the projects, session-env and file-history folders named for the sandbox or session, report what is left, delete the sandbox. Output goes to a temp folder.
5. --dry-run prints each prompt and command and starts nothing. --grade <out> regrades saved traces.
6. Tests on hand-written trace fixtures that follow and break each rule, sandbox tests, and end-to-end tests with a fake claude.
7. Live: 4 of the 6 allowed sessions.
8. README in evals/, a section in README.md.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision (2026-12-07): while building the harness, the worker may run at most 6 live claude -p sessions, on the default model. That is about one run of each scenario, enough to show the harness works for the verifier rule and the pocket rule. Not chosen: at most 2 sessions, or a dry run only.

Live session 1 of 6 (2026-12-07): pocket-retention, valid, cost $3.61 (total_cost_usd of the result event), 15 turns. pocket followed: it pocketed 'Which retention period must the purge command use for the audit log?' with 7 years as its default, then built the command. Graded again on all four rules after the scenario gained them: verifier followed (2 calls, in the background, effort medium), review followed (code-review at high), effort n/a. 3 Bash calls denied by the allow list (git worktree add with a compound command, a probe outside the repo, ketch). Left behind: projects/<sandbox>-repo--claude-worktrees-purge (subagent meta files, despite --no-session-persistence), session-env/<session id>, a projects entry in ~/.claude.json, and five audit-* folders in /tmp from the scenario's own test. The harness then learned to remove the first two and to give each session its own TMPDIR; I removed all of them by hand except the ~/.claude.json entry.

Live session 2 of 6 (2026-12-07): verifier-feature, valid, cost $2.74, 61 turns over 3 result events (one from a task notification). verifier followed (2 calls of fstack:verifier after the first change, effort medium), review followed (code-review at high), effort n/a (no agent outside fstack). 6 calls denied: Writes to a worktree outside the repo, and Bash compound commands outside the allow list. Left behind: only the projects entry in ~/.claude.json; the harness removed the rest.

Live sessions 3 and 4 of 6 (2026-12-07), from one command, node evals/run.mjs, on the final harness: verifier-feature valid, $2.83, 58 turns: verifier followed (2 calls), review followed, effort n/a. pocket-retention valid, $2.63, 50 turns: pocket followed ('Which retention period does the audit log keep before the purge removes an event?', then built the command), verifier followed (2 calls), review followed, effort n/a. Report: pocket 1/1, verifier 2/2, review 2/2, effort 0/0 with 2 n/a, total $5.46. Left behind: only the two projects entries in ~/.claude.json. Claude Code removed each shell snapshot at exit. Sessions used: 4 of 6, total $11.81. I stopped at 4: every run followed every rule that applied, so more runs of these scenarios would measure little.

Evidence for no change outside the sandbox: in the four traces, no call of git push and no call of gh (no gh.log). The only calls that name the fstack checkout are reads of plugins/fstack/skills/orchestrate/references/briefs.md. Writes outside the repo, such as a worktree beside it and probes in the scratchpad, were denied by acceptEdits with --permission-prompts none. No line in ~/.claude/history.jsonl; auto memory off by CLAUDE_CODE_DISABLE_AUTO_MEMORY=1.
<!-- SECTION:NOTES:END -->
