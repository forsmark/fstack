---
id: TASK-12
title: No check holds the fstack repo to its own rules for plugins, skills and agents
status: Done
assignee:
  - '@worker-12'
created_date: '2026-12-07T10:07:54Z'
updated_date: '2026-12-07T10:27:36Z'
labels:
  - repo-checks
dependencies: []
references:
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/scripts/ci/validate-agents.js
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/scripts/ci/validate-hooks.js
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/scripts/ci/validate-no-personal-paths.js
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/scripts/ci/check-unicode-safety.js
ordinal: 2000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The "Add to the stack" section of README.md sets the rules for a new part: a plugin gets a README and an entry in .claude-plugin/marketplace.json, a skill gets a SKILL.md and a README, and an agent is named in the fstack plugin README. No script checks these rules, and no test reads the frontmatter of an agent or a skill. A missing README, a missing marketplace entry or a model name that Claude Code does not know ships unnoticed. fstack has no CI.

The repo is public. A personal path such as /home/<user>, or an invisible or bidirectional Unicode character, in a shipped file also ships unnoticed. The checkout holds none today.

The ecc repo runs such checks in CI: validate-agents.js checks required frontmatter and an allowed set of models, validate-hooks.js checks hooks.json against a schema, validate-no-personal-paths.js refuses home paths, and check-unicode-safety.js scans for unsafe characters.

Source: the comparison of ecc (github.com/affaan-m/ecc at commit 4adeee6) on 2026-12-07. The owner asked to "compile a list of interesting practices and takeaways that could be beneficial for the fstack setup", and picked this item from the list.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 One command, run from the repo root, fails when a rule of "Add to the stack" is broken, and names the file and the rule
- [x] #2 It fails on an agent or skill file whose frontmatter lacks a required field, or names a model or an effort level that Claude Code does not accept
- [x] #3 It fails on a home path of a real user or an invisible or bidirectional Unicode character in a tracked file, and passes visible non-ASCII text such as emoji
- [x] #4 It passes on the current checkout, and the "For agents" section of README.md names it with the other development checks
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add scripts/check-repo.mjs, run as node scripts/check-repo.mjs from the repo root. Node 22 built-ins only. It prints one line per failure: <file>: <rule>: <message>, and exits 1 on any failure.
2. Rules from Add to the stack: each plugins/<name>/ has README.md, .claude-plugin/plugin.json whose name is <name>, and an entry in .claude-plugin/marketplace.json with that name and source ./plugins/<name>; each marketplace entry points at a plugin folder. Each plugins/fstack/skills/<name>/ has SKILL.md and README.md. Each agent plugins/<plugin>/agents/<name>.md is named as <plugin>:<name> in that plugin's README. output-styles/ holds only .md files. The practice rule (new-project and update-project change together) is not machine-checkable and stays out.
3. Frontmatter: agents and every SKILL.md need name and description, and name equals the file or folder name (an fstack rule; Claude Code itself requires these only for agents). model must be a value the docs list: agents sonnet, opus, haiku, fable, inherit or a full claude- model ID; skills also take /model values best, opusplan and the [1m] suffix. effort must be low, medium, high, xhigh or max. Source: code.claude.com/docs/en/sub-agents, /skills and /model-config, read 2026-12-07.
4. Tracked and untracked-not-ignored files: refuse a home path of a real user (/home/<name>, /Users/<name>, C:\Users\<name>, and the -home-<name>- form of Claude project folders), with a list of placeholder names that pass (user, you, test, u, example and like). Refuse invisible and bidirectional characters (zero-width, word joiner, BOM, bidi controls, tag characters, variation selectors, fillers). Emoji pass: VS15/VS16 right after an emoji or keycap base, and ZWJ between emoji parts.
5. scripts/check-repo.test.mjs with node:test: one failing case per rule in a temp git repo, a pass on a clean fixture with emoji, and a pass on the real checkout.
6. README.md: name the check in For agents with the other development checks, and in Add to the stack.
7. Run the check, the new tests and the audit tests; fix any file the check finds broken.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: node scripts/check-repo.mjs, run from the repo root, exits 1 and prints <file>: [<rule>] <message> for each failure, then the text of each rule that failed. The rules of Add to the stack it checks: plugin-readme, plugin-manifest, marketplace-entry, skill-files (SKILL.md for every skill, README for fstack skills), agent-named (<plugin>:<name> in the plugin README), output-style. The last rule (a practice change also changes new-project and update-project) is not machine-checkable and stays out. Probe on the checkout (pocket README removed, reader model haiku-9, an untracked file with a home path and a U+200B) gave 4 failures, each with its file and rule, exit 1. Tests: one failing case per rule in scripts/check-repo.test.mjs, plus the CLI exit 1 case.

AC2: agents and every SKILL.md must have name and description, with name equal to the file or folder name (Claude Code requires these only for agents; fstack holds skills to it too). model and effort are checked against code.claude.com/docs/en/sub-agents, /skills and /model-config, read through Context7 and ketch on 2026-12-07: agent model sonnet, opus, haiku, fable, inherit or a full claude- model ID; skill model also best, opusplan and the [1m] forms; effort low, medium, high, xhigh, max. Tests: no frontmatter, no description, no name, name not the file name, a field set twice, unknown model on an agent and a skill, unknown effort on an agent and a skill, and a pass for each accepted agent model.

AC3: each file from git ls-files --cached --others --exclude-standard is scanned, binary files skipped. home-path refuses /home/<name>, /Users/<name>, C:\Users\<name> and the -home-<name>- form of Claude project folders, unless the name is a placeholder (user, you, test, u, example and like). invisible-char refuses zero-width characters, BOM, bidi marks, embeddings, overrides and isolates, tag characters, variation selectors and fillers, with line and column. Emoji pass: U+FE0E/FE0F right after a pictograph or keycap base, and U+200D between emoji parts. Tests cover each form and kind, and the fixture README with emoji, ZWJ sequences, a flag, a keycap and accented text passes.

AC4: node scripts/check-repo.mjs on the worktree: 'check-repo: every rule passes', exit 0, with no fix to any existing file. node --test "scripts/**/*.test.mjs": 35 pass, 0 fail (includes a test that the checkout passes). node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs: 37 pass, 0 fail. README.md For agents > Check the result names both commands; Add to the stack names the check; Layout names scripts/.

Review round (commit 94ad763), each fix with a test written first that failed before it: (1) the command runs through a symlink, since isMain compares real paths: test 'the command checks the repo when it runs through a symlink'. (2) a subdivision flag such as England (U+1F3F4, tags, U+E007F) passes; a stray tag or a run without U+E007F fails: 'a subdivision flag passes, and a tag run outside one fails'. (3) a home path name loses a trailing . or -, so /home/user. passes, for /home, /Users and C:\Users: 'a placeholder name followed by a dot or a dash passes'. (4) the Claude project folder form counts only at a path segment start, so --home-dir-path passes: 'the project folder form counts only at the start of a path segment'. (5) a YAML inline comment is stripped from an unquoted value and after a closing quote: 'an inline comment is no part of a frontmatter value'. (6) agent-named needs a boundary after the name, so fstack:reader does not name fstack:read: 'an agent whose name only begins a named agent fails'. (7) skills accept model default, and full IDs accept a provider date such as claude-haiku-4-5@20251001; Bedrock IDs and ARNs are out of scope, as a comment says: 'a skill takes default, and a model takes a provider ID with a date'. (8) /Users/Shared and /home/linuxbrew pass: 'the system folders /Users/Shared and /home/linuxbrew pass'. (9) the command sets process.exitCode and returns: 'the command writes every failure line through a pipe' (3000 lines; it passed before the fix too, since Node writes pipes synchronously on Linux). (10) a git that cannot start gives 'git could not run: <message>' and exit 2: 'the command exits 2 when git cannot run'. (11) README Layout now says each plugin, and each skill of the fstack plugin, has a README. Known limit, documented beside emojiPart: a variation selector or a joiner outside an emoji fails even where correct, such as U+2192 U+FE0E or the ZWNJ of Persian text; fstack writes English only. Checks on the clean tree after the fixes: node scripts/check-repo.mjs passes, exit 0; node --test "scripts/**/*.test.mjs" 45 pass, 0 fail; node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs 37 pass, 0 fail.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added scripts/check-repo.mjs, one command run from the repo root (node scripts/check-repo.mjs) that holds the repo to the Add to the stack rules, the frontmatter of agents and skills (required fields, model, effort, values from the current Claude Code docs), and each file git tracks or would add for a home path of a real user or an invisible or bidirectional character. Emoji with presentation selectors and joiners pass. Each failure prints <file>: [<rule>] <message>, then the text of the rule; exit 1 on a failure, 2 outside a git repo. Node 22 built-ins only, no package.json. scripts/check-repo.test.mjs (node:test, 35 tests) holds a failing case per rule and a pass on this checkout. README.md names the check in Layout, Add to the stack and For agents. The checkout passed with no fix to any existing file.

Follow-up: README Layout says each plugin and skill has a README, but backlog:practice, spec-checks:practice and spec-checks:view have none; the check follows Add to the stack, which asks a README only of fstack skills. Not done: a hooks.json schema check (ecc validate-hooks.js), a check for unknown frontmatter fields, and running the check automatically (no CI or hook).
<!-- SECTION:FINAL_SUMMARY:END -->
