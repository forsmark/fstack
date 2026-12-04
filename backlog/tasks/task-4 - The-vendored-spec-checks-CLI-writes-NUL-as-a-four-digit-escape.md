---
id: TASK-4
title: The vendored spec-checks CLI writes NUL as a four-digit escape
status: In Progress
assignee:
  - '@worker-4'
created_date: '2026-12-04T17:42:55Z'
updated_date: '2026-12-04T17:45:11Z'
labels:
  - spec-checks
dependencies: []
ordinal: 4000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The new-project template of AGENTS.md has the rule "Write an invisible or look-alike character in code as a braced escape, such as `'\u{2028}'`, and in a regex with the `u` flag", because the tool call that writes a file can turn a four-digit escape into the raw character. spec-checks 0.3.1 writes `\u0000` in `lib/view/server.mjs` (line 178) and in `lib/view/markdown.mjs` (lines 13, 21, 29, 35 and 45). `spec-checks vendor` copies these files into `tools/spec-checks/` of each repo under the practice, so each such repo holds code that breaks the rule of its own AGENTS.md. A code review of such a repo reported it.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Each file that `spec-checks vendor` copies meets the rule on invisible characters of the new-project AGENTS.md template, or that rule names the vendored CLI as an exception
- [ ] #2 The spec-checks tests pass
<!-- AC:END -->
