---
id: DRAFT-15
title: The coverage map has no entry kind for an eval of AI output
status: Draft
assignee: []
created_date: '2026-12-09T12:15:10Z'
labels:
  - practice
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In a project that shows LLM output to its users, a spec scenario about that output can only get a "none" entry in the coverage map today. A unit test expects the same output on each run, and LLM output varies. An "eval" entry kind would name an eval and its pass threshold, so the coverage check reaches that scenario too. Such a change also changes new-project and update-project.

On 2026-12-09 the owner decided to wait until a project ships LLM output (pocket question Q31). Build the evals from failures found by error analysis of real traces, not from failures imagined in advance, as the evals FAQ says: https://hamel.dev/blog/posts/evals-faq/ . Source of the idea: the EDD section of https://dev.to/iamyuvaraj/tdd-bdd-add-sdd-edd-which-do-you-actually-need-a-practical-guide-for-the-ai-era-3n45
<!-- SECTION:DESCRIPTION:END -->
