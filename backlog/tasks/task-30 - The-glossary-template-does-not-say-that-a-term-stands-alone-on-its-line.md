---
id: TASK-30
title: The glossary template does not say that a term stands alone on its line
status: Done
assignee:
  - '@orchestrator'
created_date: '2026-12-16T10:14:30Z'
updated_date: '2026-12-17T07:52:00Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
plugins/fstack/skills/new-project/templates/GLOSSARY.md says "Each term is a line `**Term**:` followed by its definition". readTerms in plugins/spec-checks/lib/plans/claims.mjs reads a term only from a line that holds `**Term**:` and nothing after the colon. An agent that writes the term and its definition on one line follows the template, and `spec-checks claims` then finds no terms and exits 1 with "GLOSSARY.md defines no terms". A verifier showed both forms on 2026-12-13. Step 5 of new-project/SKILL.md says it right: the definition goes on the next line.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The GLOSSARY.md template of new-project says that the term stands alone on its line as `**Term**:`, with the definition on the next line.
- [x] #2 `spec-checks claims` finds the terms of a glossary written the way the template says.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").

AC1: plugins/fstack/skills/new-project/templates/GLOSSARY.md:6-10 says the term stands alone on its line as `**Term**:`, nothing after the colon, and the definition goes on the next line. AC2: readTerms of plugins/spec-checks/lib/plans/claims.mjs, which `spec-checks claims` uses, gives ["Display name","Order"] for the template plus two terms written that way, [] for the template alone, and [] for a term and definition on one line. check-repo passes.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The glossary template of new-project now says that a term stands alone on its line and its definition goes on the next line, which is the form readTerms of spec-checks reads. It also says that a term on the same line as its definition is not read. A wording change, so no verifier ran.
<!-- SECTION:FINAL_SUMMARY:END -->
