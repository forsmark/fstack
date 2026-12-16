---
id: DRAFT-17
title: A change under backlog/ runs every test in an affected verify
status: Draft
assignee: []
created_date: '2026-12-16T10:14:30Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
NO_TESTS in plugins/fstack/skills/affected-tests/templates/verify/affected.mjs names docs/, e2e/, .claude/ and the Markdown files at the root, but not backlog/. new-project sets up Backlog.md in every project, and under backlog:practice each task branch commits its task file. So a change under backlog/ falls to the root rule, and the affected verify of a task branch runs every test, even when the branch touches one package. No template test reads backlog/. The code review of a repo that adopted the practice with update-project found this on 2026-12-13. That repo added backlog/ to its own NO_TESTS.
<!-- SECTION:DESCRIPTION:END -->
