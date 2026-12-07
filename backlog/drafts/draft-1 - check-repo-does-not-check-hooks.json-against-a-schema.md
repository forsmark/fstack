---
id: DRAFT-1
title: check-repo does not check hooks.json against a schema
status: Draft
assignee: []
created_date: '2026-12-07T10:48:34Z'
labels:
  - repo-checks
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
scripts/check-repo.mjs (TASK-12) checks plugins, skills, agents, frontmatter, home paths and invisible characters. It does not check plugins/*/hooks/hooks.json, so a hooks file that Claude Code rejects ships unnoticed. ecc validates its hooks against a schema in scripts/ci/validate-hooks.js (https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/scripts/ci/validate-hooks.js). Reported as follow-up by the TASK-12 worker on 2026-12-07.
<!-- SECTION:DESCRIPTION:END -->
