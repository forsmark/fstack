---
id: TASK-12
title: No check holds the fstack repo to its own rules for plugins, skills and agents
status: In Progress
assignee:
  - '@worker-12'
created_date: '2026-12-07T10:07:54Z'
updated_date: '2026-12-07T10:19:24Z'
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
- [ ] #1 One command, run from the repo root, fails when a rule of "Add to the stack" is broken, and names the file and the rule
- [ ] #2 It fails on an agent or skill file whose frontmatter lacks a required field, or names a model or an effort level that Claude Code does not accept
- [ ] #3 It fails on a home path of a real user or an invisible or bidirectional Unicode character in a tracked file, and passes visible non-ASCII text such as emoji
- [ ] #4 It passes on the current checkout, and the "For agents" section of README.md names it with the other development checks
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
