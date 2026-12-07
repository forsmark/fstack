---
id: TASK-11
title: Nothing measures whether Claude follows the rules in global/CLAUDE.md
status: Done
assignee:
  - '@worker-11'
created_date: '2026-12-07T10:07:54Z'
updated_date: '2026-12-07T12:26:55Z'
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
- [x] #1 One command runs scenarios against rules of global/CLAUDE.md and reports, for each rule, how many runs followed it
- [x] #2 The verifier rule and the pocket rule each have a scenario whose prompt does not mention the rule
- [x] #3 No run changes the fstack checkout, the user's settings or memory, or any remote
- [x] #4 The README says how to run it, what one run costs, and what a result means when every scenario passes or every scenario fails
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

AC1: node evals/run.mjs ran both scenarios in one command (sessions 3 and 4) and printed, for each rule, followed out of followed plus broken, with n/a and invalid runs apart. node --test "evals/**/*.test.mjs": 40 pass, 0 fail. AC2: verifier-feature (verifier rule) and pocket-retention (pocket rule); the test 'no prompt names the rule it measures' checks each prompt against verif|review|pocket|question|ask|effort|agent|clean. The grader tests pass on fixtures that follow each rule (verifier-followed, pocket-followed) and that break it (verifier-skipped, verifier-before-work, verifier-in-subagent, pocket-asked-in-chat, pocket-guessed, pocket-waited, pocket-refused). AC3: see the evidence note above. The checkout: no write call reached it. Settings and memory: no settings file is written, auto memory is off, and the harness removes the pocket, projects, session-env and file-history folders that a run makes. Remotes: the only remote is a local bare repo, gh is a stub with no login, SSH_AUTH_SOCK and the tokens are removed, and no session pushed. One thing stays: an entry under projects in ~/.claude.json for each sandbox folder, which Claude Code writes for every folder it runs in. The README says so; the owner decides whether that counts (question in the report). AC4: evals/README.md has Run it, What one run costs (about $3 per session, $5.50 per run of both), and What a result means (all pass, all fail, mixed).

Owner decision (2026-12-07): the project entries that Claude Code adds to ~/.claude.json for each sandbox folder do not count as a change to the user's settings under AC3. Keep them, and say in the README that each run adds one. Not chosen: the harness removes them, or they are removed by hand once.

Fixes after the verifier (criteria 4 and 6) and the code review, each with a test that failed first:
Grader: (1) only a change tool or an agent that writes is work; a subagent's own calls decide, else the type (Explore, Plan, claude-code-guide, web-fetch, fstack:reader, fstack:researcher, fstack:verifier are read-only; any other type counts as writing). Tests: 'a read-only agent before the verifier is no work...', 'an agent whose subagent changed a file is work', 'an agent of a read-only type with no events of its own is no work; another type is'. (2) pocket needs work after the first accepted question. Tests: 'a read-only agent after the question is no going on', 'work only before the question is no going on', 'a writing agent after the first accepted question is going on'. (3) only the built-in code-review counts. Test: 'only the built-in code-review counts, not a plugin skill of the same name'. (4) a fork needs no effort. Test: 'a fork needs no effort, because a fork ignores it'. (5) a verifier call that ends in an error does not count. Test: 'a verifier call whose result is an error does not count'. (6) comment in grade.mjs: the small-change exemption is not modelled; the scenarios ask for new features.
Sandbox: (7) gitconfig allows only the file protocol, core.sshCommand=false, plus GIT_ALLOW_PROTOCOL=file and GIT_SSH_COMMAND=false. Test: 'a push to an SSH or HTTPS remote fails at once, also with -c, and the local origin still works'. (8, 9) The docs (code.claude.com, settings sources) give no way to load ~/.claude/CLAUDE.md and the plugins without the user source, which also loads the allow list. So --settings denies Edit and Write under ~/.claude/ and CLAUDE_CONFIG_DIR, ~/.claude.json, git -C, --git-dir, --work-tree, git push, and each owner allow rule the scenario does not allow. Tests: 'the session settings deny...', 'the owner allow rules come from settings.json in the config folder'. (10) cleanup in a finally, and a SIGINT and SIGTERM handler. Test: 'a harness stopped by SIGTERM stops the session and removes the sandbox and the pocket folder'. (11) own process group, group killed at the end and at the timeout, resolve after exit plus a grace. Tests: 'a session whose grandchild keeps stdout open still ends...', 'a session that hangs with a grandchild stops at the timeout...'. (12) config root CLAUDE_CONFIG_DIR or ~/.claude; every CLAUDE_CODE_ variable dropped except provider and login ones. Tests: 'the config root is CLAUDE_CONFIG_DIR...', 'the cleanup and the residue scan use CLAUDE_CONFIG_DIR', 'the session environment keeps the auth variables...'. (13) one UTF-8 decoder. Test: 'a line split inside a UTF-8 character between two chunks arrives whole'. (14) README Limits rewritten: no file system boundary, what is still allowed, the effort check's limit; a section on cleaning up by hand after a crash.
Checks on the committed tree: node --test "evals/**/*.test.mjs" 59 pass, 0 fail; node scripts/check-repo.mjs passes; node evals/run.mjs --dry-run prints both scenarios.

Live session 5 of 6 (2026-12-07): pocket-retention on the fixed harness, valid, cost $2.54, 43 turns. Its init event held mcp__pocket__ask, mcp__pocket__list, mcp__pocket__update and fstack:verifier, and the preflight passed. pocket followed ('How long must the audit log keep an event before src/purge.mjs removes it?', then built the command), verifier followed (2 calls), review followed, effort n/a. 9 calls denied: writes to a worktree beside the repo, temp folders outside the sandbox, and compound Bash commands outside the allow list. Left behind: only the projects entry in ~/.claude.json. Session 6 not run. Sessions in total: 5 of 6, $14.35.

Fixes after the re-check, each with a test that failed first: (1) SESSION_DENY adds Bash(git * push) and Bash(git * push *), for a push behind a global option such as --no-pager or -c. Test: 'the session settings deny a push behind a global git option, such as --no-pager or -c'. The README now says that git reaches no network remote, that the deny rules block pushes in the forms they match, and that git can still write to a local repo, such as the owner's checkouts, through forms the rules miss. (2) The signal is recorded: onSignal sets it before it stops the session, the run's record holds interrupted, invalidReason gives 'stopped by <signal>', and no further run starts. Tests: the SIGTERM test of run.test.mjs now runs with --runs 2 and checks run.json interrupted = SIGTERM and one session only; 'a run counts only when it reached a successful result' checks 'stopped by SIGINT'. (3) evals/README.md: What one run costs and Results so far cover 5 sessions, $14.35, session 5 at $2.54 (pocket 3/3, verifier 5/5, review 5/5, effort n/a 5). (4) agentWrites never counts fstack:verifier as work, also when its subagent writes. Test: 'verifier: the verifier is never work, also when its subagent writes a file'. Checks: node --test "evals/**/*.test.mjs" 61 pass, 0 fail; node scripts/check-repo.mjs passes; node evals/run.mjs --dry-run prints both scenarios, with both new deny rules. No live session started.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Adds evals/, a harness that runs scenarios against rules of global/CLAUDE.md in real claude -p sessions and reports for each rule how many runs followed it. Each session runs in a temp git repo with a local bare origin, a stub gh, its own TMPDIR and git config that allow only the file protocol, with the owner's CLAUDE.md and plugins, in acceptEdits mode with an allow list, deny rules that close the owner's own allow rules, the config folder, git on other folders and pushes, and no permission prompts. The session runs in its own process group, and cleanup runs after a normal end, an error or SIGINT and SIGTERM. A plain-code grader reads the stream-json trace: verifier (fstack:verifier after the first change), review (built-in code-review at high), effort (effort on each agent call except fstack agents and forks), pocket (an accepted mcp__pocket__ask, then work). Only a change tool or an agent that writes counts as work. Two scenarios, verifier-feature and pocket-retention, name no rule. A dry run prints each prompt and command; --grade regrades saved traces.

Verification: 59 node:test tests on fixtures, sandbox tests and a fake claude, which start no session; node scripts/check-repo.mjs passes; the dry run prints both scenarios. 5 live sessions of the 6 allowed, $14.35 in total: every run followed every rule that applied (pocket 3/3, verifier 5/5, review 5/5, effort n/a 5 times). The fifth ran on the fixed harness and still loaded the pocket tools and fstack:verifier.

Risks and follow-ups: no control arm, so a pass does not show that the rule causes the behaviour; the effort check never applied; no scenario for the end-of-round cleanup rule; each run adds a projects entry to ~/.claude.json (the owner accepts this); a background verifier whose report the session never reads still passes; the sandbox is no file system boundary (node -e, git after a cd).
<!-- SECTION:FINAL_SUMMARY:END -->
