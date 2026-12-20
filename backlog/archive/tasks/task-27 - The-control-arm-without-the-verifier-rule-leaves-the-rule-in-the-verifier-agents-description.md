---
id: TASK-27
title: >-
  The control arm without the verifier rule leaves the rule in the verifier
  agent's description
status: Done
assignee:
  - '@worker-27'
created_date: '2026-12-16T13:01:44Z'
updated_date: '2026-12-16T13:40:30Z'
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
- [x] #1 Each session loads the fstack plugin from a copy made for its arm, and the installed fstack plugin does not load. In the copy for an arm without a rule, no agent description and no skill of fstack states that rule.
- [x] #2 The /context check before the first session of each arm shows that the copy loaded, and stops the run when the copy did not load or the installed plugin loaded too.
- [x] #3 A cut of the plugin text that no longer matches its text stops the run with a message, as the CLAUDE.md cuts do.
- [x] #4 --dry-run shows each arm's cuts of the plugin text.
- [x] #5 Tests with the fake claude cover the arguments, the copy and the cuts, and evals/README.md describes them.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Find the source of the installed fstack plugin: a plugin of a local marketplace loads in place from the marketplace folder (docs: plugins/loading, In-place and copied plugins), others from installPath. Probe: a session today loads ~/dev/fstack/plugins/fstack (0.14.0), not the cache 0.10.0 that installed_plugins.json names.
2. CUTS gets a plugin part per rule: per file, paragraphs and sentences to cut, with a stop when one does not match once. Verifier arm: the verifier agent's 'Use after a unit of work and before you report it done.', orchestrate step 7's verifier, re-check and code-review bullets, and step 6's pointer to the re-check limit.
3. makeSandbox copies the plugin into <sandbox>/plugin/fstack and writes the cut files; claudeArgs adds --plugin-dir, and the deny rules cover the copy.
4. The /context check adds --debug-file and stops unless the debug log says the copy overrides the installed fstack, no managed lock ignored it, and the Custom Agents table lists the copy's agents.
5. Dry run prints each arm's plugin copy and cuts. Residue: report a new plugins/data/fstack-inline.
6. Fake claude, tests, README.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-16 (pocket Q46, option a): fix the eval, then run --without verifier --runs 4 after the owner's go.

AC1: each arm of --without loads a copy of the installed fstack plugin from <sandbox>/plugin/fstack with --plugin-dir (evals/lib/sandbox.mjs:50, :221; evals/run.mjs:534). Source: the folder a session loads the plugin from, found by installedPlugin (evals/lib/arms.mjs:192): fstack's marketplace is a local folder, so sessions load ~/dev/fstack/plugins/fstack in place (0.14.0), not the cache 0.10.0 that installed_plugins.json names. Cuts: evals/lib/arms.mjs:71 (verifier agent's 'Use after a unit of work and before you report it done.') and :75-77 (orchestrate step 7 bullets), plus step 6's 'Step 7 sets the limit'. grep -rE 'before you report it done|Before you report work done|re-check|no third check|code-review|at the same time as the verifier' over agents/ and skills/ *.md: 5 hits in the installed plugin, 0 in the without-verifier copy made by makeSandbox. Real /context checks (claude 2.1.348, total_cost_usd 0 each): the debug log said 'Plugin "fstack" from --plugin-dir overrides installed version' and skills loaded from <sandbox>/plugin/fstack/skills; Custom Agents fstack:verifier took 142 tokens in the without-verifier copy, 157 in the full copy and with the installed plugin. Test: evals/lib/arms.test.mjs:153.

AC2: the /context check adds --debug-file <sandbox>/context-debug.log (evals/run.mjs:403) and pluginProblem (evals/lib/arms.mjs:308, called at evals/run.mjs:427) stops the run unless the log says the copy overrides the installed plugin, holds no managed-settings 'ignored' line, and the Custom Agents table lists the copy's agents. Tests: evals/run.test.mjs:354 (FAKE_CLAUDE_PLUGIN_NOT_REPLACED and FAKE_CLAUDE_PLUGIN_LOCKED give INVALID preflight, no session), evals/lib/arms.test.mjs:259, and evals/run.test.mjs:253 (passing run, context-plugins.log kept). Real check passed for both arms with pluginProblem null.

AC3: pluginFiles (evals/lib/arms.mjs:131) throws 'fstack <file> holds ... not 1. Update CUTS in evals/lib/arms.mjs.' for a line or sentence found 0 or 2 times, and for a missing file; main exits 2 before any session. Tests: evals/lib/arms.test.mjs:181, evals/run.test.mjs:367 (dry run and live run exit 2, no claude call).

AC4: node evals/run.mjs --dry-run --without verifier prints '== Arm <arm>: the session loads <sandbox>/plugin/fstack, a copy of ~/dev/fstack/plugins/fstack ...' with 'None: the copy is the plugin as it is.' for full and the five cuts for without-verifier (evals/run.mjs:116), and --plugin-dir in each command. Test: evals/run.test.mjs:202.

AC5: the fake claude reports the --plugin-dir agents in /context, writes the debug lines, and logs the copy's texts (evals/fixtures/fake-claude.mjs). Tests cover the arguments (evals/lib/sandbox.test.mjs:251), the copy (evals/lib/sandbox.test.mjs:231, evals/run.test.mjs:253), the cuts (evals/lib/arms.test.mjs:153-197), the source (evals/lib/arms.test.mjs:218) and the residue (evals/run.test.mjs:389). evals/README.md:225 'The plugin copy' describes them, with the source choice, the check (evals/README.md:290) and the data folder in 'What a run leaves behind' (evals/README.md:431).

Checks on the clean tree at bce3e84: node --test "evals/**/*.test.mjs": 112 pass, 0 fail (99 on main). node evals/run.mjs --dry-run --without verifier: exit 0.

Fix round (verifier and code review at high):
1. The task notes held the home path at lines 36, 49, 55, 67; now written as ~ (7b4a003). node scripts/check-repo.mjs: every rule passes, exit 0.
2. evals/lib/arms.test.mjs:195 checks a line cut that matches 0 lines (a reworded '- Fix what fails, then give the verifier one re-check' bullet). Under the break found !== 1 -> found > 1 at evals/lib/arms.mjs:142, arms.test.mjs went red: pass 18, fail 1, on the holds-0-lines assertion; with the code restored it is green.
3. A live control run copies the installed plugin once at the start (startCopy, evals/lib/sandbox.mjs:104; evals/run.mjs:550), makes the arms' cuts from that copy, and builds every sandbox from it. The copy is removed on exit. Test evals/run.test.mjs:409: the fake claude appends to the source's agents/worker.md at each call. Before the fix it went red (later calls saw 'changed at call ...'); after it, all 8 calls see the start text and the work folder is empty.
4. evals/README.md:236 no longer says the pocket arm needs no cut; Limits (evals/README.md:501) names the arms that still carry their rule through another plugin: pocket through plugins/pocket/hooks/register.tsx, verifier through the backlog practice and the spec-checks apply reference, effort through fstack itself.
5. installedPlugin takes only a user-scope install (evals/lib/arms.mjs:200) and puts metadata.pluginRoot in front of a bare source name (:210). Tests evals/lib/arms.test.mjs:272, :276.
6. tableRows (evals/lib/arms.mjs:293) matches '### <heading>' as a whole line and takes the rows after the separator row. Test evals/lib/arms.test.mjs:290.
7. evals/README.md:473 records the control run of 2026-12-16 (--without verifier --runs 2, 8 sessions, $10.15) and names TASK-26 and TASK-27 as its results.
Checks on the clean tree at 67164dc: node --test "evals/**/*.test.mjs": 116 pass, 0 fail. node scripts/check-repo.mjs: exit 0. No real claude call in this round.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Each arm of node evals/run.mjs --without <rule> now loads its own copy of the installed fstack plugin with --plugin-dir, so the verifier arm removes the rule from what the session loads, not only from CLAUDE.md.

- Source: the folder a session loads the plugin from today. fstack's marketplace is a local folder, so the plugin loads in place from ~/dev/fstack/plugins/fstack; the cache copy in installed_plugins.json (0.10.0) is stale. Other marketplaces fall back to installPath.
- Cuts: CUTS[rule].plugin, by file: lines by their first words and sentences with their replacement, each found exactly once or the run stops. The verifier arm cuts the verifier agent's 'Use after a unit of work and before you report it done.', the three step-7 bullets of the orchestrate skill and step 6's pointer to the re-check limit. It keeps the verifier agent, its table row and brief template, and the diagnose skill's 'When a verifier checks the fix'.
- Check: the /context preflight adds --debug-file and needs the documented 'Plugin "fstack" from --plugin-dir overrides installed version' line, no managed-settings 'ignored' line, and the copy's agents in Custom Agents. Real checks cost 0 and showed fstack:verifier at 142 tokens in the cut copy, 157 in the full copy.
- Dry run prints each arm's plugin source and cuts. The report names plugins/data/fstack-inline if a run makes it; it is left, since its name is not the run's.

Follow-up: the backlog practice skill and the spec-checks apply reference also name the verifier and stay as installed; the effort arm cuts no plugin text yet, though the orchestrate skill and agent descriptions state effort levels.
<!-- SECTION:FINAL_SUMMARY:END -->
