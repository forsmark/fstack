---
id: DRAFT-2
title: check-repo does not flag unknown frontmatter fields
status: Draft
assignee: []
created_date: '2026-12-07T10:48:35Z'
labels:
  - repo-checks
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
scripts/check-repo.mjs (TASK-12) checks that the frontmatter of an agent or a skill has its required fields and known model and effort values. A misspelled field, such as "efort: low", passes, and Claude Code then ignores it. Reported as follow-up by the TASK-12 worker on 2026-12-07.
<!-- SECTION:DESCRIPTION:END -->
