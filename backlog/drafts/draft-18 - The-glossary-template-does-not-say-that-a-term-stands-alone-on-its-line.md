---
id: DRAFT-18
title: The glossary template does not say that a term stands alone on its line
status: Draft
assignee: []
created_date: '2026-12-16T10:14:30Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
plugins/fstack/skills/new-project/templates/GLOSSARY.md says "Each term is a line `**Term**:` followed by its definition". readTerms in plugins/spec-checks/lib/plans/claims.mjs reads a term only from a line that holds `**Term**:` and nothing after the colon. An agent that writes the term and its definition on one line follows the template, and `spec-checks claims` then finds no terms and exits 1 with "GLOSSARY.md defines no terms". A verifier showed both forms on 2026-12-13. Step 5 of new-project/SKILL.md says it right: the definition goes on the next line.
<!-- SECTION:DESCRIPTION:END -->
