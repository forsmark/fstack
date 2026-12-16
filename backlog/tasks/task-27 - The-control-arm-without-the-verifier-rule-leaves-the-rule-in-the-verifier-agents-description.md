---
id: TASK-27
title: >-
  The control arm without the verifier rule leaves the rule in the verifier
  agent's description
status: In Progress
assignee:
  - '@worker-27'
created_date: '2026-12-16T13:01:44Z'
updated_date: '2026-12-16T13:25:23Z'
labels:
  - global-claude-md
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The control arm of `node evals/run.mjs --without verifier` cuts the verifier paragraphs from CLAUDE.md, and the arm text then names the verifier nowhere. The description of plugins/fstack/agents/verifier.md still says "Use after a unit of work and before you report it done", and each session sees that description in its agent list. In the control run of 2026-12-16, both verifier-feature sessions without the rule still called fstack:verifier and passed the work to it before the merge. They invoked no skill. So the arm may measure the rule's CLAUDE.md text, not the rule. This is the likely cause, not a proven one. Options: an arm that also cuts or rewrites the agent description, or a note in evals/README.md that the arm removes only the CLAUDE.md text. Output: /tmp/fstack-eval-control-2026-12-16.

The likely way: each session loads the fstack plugin from a copy made for its arm with --plugin-dir, and --settings turns the installed fstack plugin off through enabledPlugins. Check both against the Claude Code docs. The copy for the full arm keeps the text, so both arms load the plugin the same way. Step 7 of the orchestrate skill states the rule too, and a session can invoke that skill.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Each session loads the fstack plugin from a copy made for its arm, and the installed fstack plugin does not load. In the copy for an arm without a rule, no agent description and no skill of fstack states that rule.
- [ ] #2 The /context check before the first session of each arm shows that the copy loaded, and stops the run when the copy did not load or the installed plugin loaded too.
- [ ] #3 A cut of the plugin text that no longer matches its text stops the run with a message, as the CLAUDE.md cuts do.
- [ ] #4 --dry-run shows each arm's cuts of the plugin text.
- [ ] #5 Tests with the fake claude cover the arguments, the copy and the cuts, and evals/README.md describes them.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Find the source of the installed fstack plugin: a plugin of a local marketplace loads in place from the marketplace folder (docs: plugins/loading, In-place and copied plugins), others from installPath. Probe: a session today loads /home/forsmark/dev/fstack/plugins/fstack (0.14.0), not the cache 0.10.0 that installed_plugins.json names.
2. CUTS gets a plugin part per rule: per file, paragraphs and sentences to cut, with a stop when one does not match once. Verifier arm: the verifier agent's 'Use after a unit of work and before you report it done.', orchestrate step 7's verifier, re-check and code-review bullets, and step 6's pointer to the re-check limit.
3. makeSandbox copies the plugin into <sandbox>/plugin/fstack and writes the cut files; claudeArgs adds --plugin-dir, and the deny rules cover the copy.
4. The /context check adds --debug-file and stops unless the debug log says the copy overrides the installed fstack, no managed lock ignored it, and the Custom Agents table lists the copy's agents.
5. Dry run prints each arm's plugin copy and cuts. Residue: report a new plugins/data/fstack-inline.
6. Fake claude, tests, README.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-16 (pocket Q46, option a): fix the eval, then run --without verifier --runs 4 after the owner's go.
<!-- SECTION:NOTES:END -->
