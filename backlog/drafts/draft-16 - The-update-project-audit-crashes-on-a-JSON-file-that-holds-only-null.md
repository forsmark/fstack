---
id: DRAFT-16
title: The update-project audit crashes on a JSON file that holds only null
status: Draft
assignee: []
created_date: '2026-12-09T12:55:58Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
When openspec/checks.json or package.json holds the literal null, which is valid JSON but no object, the audit stops with a TypeError instead of reporting the part. specChecksPart reads config.baselines on the parsed value, and the package part reads json.dependencies. Seen by the verifier of the one-test command change on 2026-12-09, which guarded only its own new hasTestRunner against it. A guard that treats a parsed value that is no object as {} fixes both places.
<!-- SECTION:DESCRIPTION:END -->
