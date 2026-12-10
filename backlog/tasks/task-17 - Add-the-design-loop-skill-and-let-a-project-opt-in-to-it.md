---
id: TASK-17
title: Add the design-loop skill, and let a project opt in to it
status: Done
assignee:
  - '@claude'
created_date: '2026-12-10T11:53:29Z'
updated_date: '2026-12-10T11:59:41Z'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The owner iterates on designs at work with Claude and Figma through MCP: Claude pushes a design, the owner pins comments, Claude reads them and applies them. A trial on 2026-12-10 ran the same loop without Figma, on a self-hosted OpenPencil Cloud. The owner asked: "add guidance to this workflow we are adopting to the fstack repo as well".

The owner decided on 2026-12-10: the guidance is a new skill, design-loop, and the spec-checks practice points to it. A project opts in. A project with pages says in its AGENTS.md that it uses the design loop and names its OpenPencil server. new-project asks one question about it. update-project audits only a project that opted in.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The skill fstack:design-loop says how a session connects, draws, reads comments, answers them and puts the accepted wireframes in the proposal
- [x] #2 The propose step of the spec-checks practice points to the skill for a project that uses the design loop
- [x] #3 new-project asks one question about the design loop and adds the section to AGENTS.md on a yes
- [x] #4 The update-project audit reports the design loop as info in a repo that did not opt in, and each missing rule in a repo that did
- [x] #5 node scripts/check-repo.mjs and the audit tests pass
<!-- AC:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added the skill fstack:design-loop, the AGENTS.md section template, the question in new-project, the design-loop part of the update-project audit with seven tests, and the pointer in the propose step of the spec-checks practice. fstack is 0.11.0 and spec-checks 0.3.3.

Not checked against a live document: the page steps (create_page, page_id, switch_page) and the export of a picture at scale 2. A verifier read them against the tool descriptions only. Follow-up: run the skill once on a real change and correct what differs.
<!-- SECTION:FINAL_SUMMARY:END -->
