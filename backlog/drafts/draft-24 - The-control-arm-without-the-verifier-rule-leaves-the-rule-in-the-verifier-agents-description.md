---
id: DRAFT-24
title: >-
  The control arm without the verifier rule leaves the rule in the verifier
  agent's description
status: Draft
assignee: []
created_date: '2026-12-16T13:01:44Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The control arm of `node evals/run.mjs --without verifier` cuts the verifier paragraphs from CLAUDE.md, and the arm text then names the verifier nowhere. The description of plugins/fstack/agents/verifier.md still says "Use after a unit of work and before you report it done", and each session sees that description in its agent list. In the control run of 2026-12-16, both verifier-feature sessions without the rule still called fstack:verifier and passed the work to it before the merge. They invoked no skill. So the arm may measure the rule's CLAUDE.md text, not the rule. This is the likely cause, not a proven one. Options: an arm that also cuts or rewrites the agent description, or a note in evals/README.md that the arm removes only the CLAUDE.md text. Output: /tmp/fstack-eval-control-2026-12-16.
<!-- SECTION:DESCRIPTION:END -->
