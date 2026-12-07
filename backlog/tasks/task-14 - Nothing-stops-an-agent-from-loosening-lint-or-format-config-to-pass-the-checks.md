---
id: TASK-14
title: Nothing stops an agent from loosening lint or format config to pass the checks
status: In Progress
assignee:
  - '@worker-14'
created_date: '2026-12-07T10:08:06Z'
updated_date: '2026-12-07T11:01:20Z'
labels:
  - practice
dependencies: []
references:
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/scripts/hooks/config-protection.js
  - plugins/spec-checks/lib/checks/common.mjs
ordinal: 4000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In a project with the fstack practice, the verify runs the lint and typecheck commands. An agent whose change fails them can edit eslint.config.*, the Prettier config or tsconfig.json instead of the code, and nothing in the practice notices. spec-checks already holds its own baselines to the base branch (plugins/spec-checks/lib/checks/common.mjs:47-59), but no such rule covers lint, format or compiler config.

The ecc repo's config-protection.js hook blocks edits to existing ESLint, Prettier, Biome, Stylelint, Ruff, ShellCheck and markdownlint configs, and lets an agent create a new one. Its stated reason: "Agents frequently modify these to make checks pass instead of fixing the actual code." It leaves tsconfig.json out on purpose.

Source: the comparison of ecc (github.com/affaan-m/ecc at commit 4adeee6) on 2026-12-07. The owner asked to "compile a list of interesting practices and takeaways that could be beneficial for the fstack setup", and picked this item from the list.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 In a project with the practice, a change that loosens an existing lint, format or compiler config is refused or held for the owner before it merges
- [ ] #2 A first config, and a change that the owner approves, still go through
- [ ] #3 When the guard is part of the project practice, new-project sets it up and the update-project audit reports a repo that lacks it
- [ ] #4 The docs say which files the guard covers, and why tsconfig.json is in or out
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision (2026-12-07): a verify check. The affected verify fails when a branch changes a protected lint, format or compiler config without the owner's approval. The practice changes with it: new-project, update-project and the affected-tests templates. How the owner approves a change is for the plan. Not chosen: a mod that asks before an Edit or Write, which misses edits through Bash, and both together.
<!-- SECTION:NOTES:END -->
