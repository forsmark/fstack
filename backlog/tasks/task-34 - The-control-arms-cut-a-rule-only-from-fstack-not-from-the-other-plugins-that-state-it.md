---
id: TASK-34
title: >-
  The control arms cut a rule only from fstack, not from the other plugins that
  state it
status: Done
assignee:
  - '@worker-34'
created_date: '2026-12-16T13:37:25Z'
updated_date: '2026-12-17T09:47:14Z'
labels:
  - global-claude-md
dependencies:
  - TASK-36
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-27 gives each arm of node evals/run.mjs --without <rule> its own copy of the fstack plugin, with the rule's texts cut. Other installed plugins still state some rules, and every arm loads them as installed. The arm without the pocket rule still sees the pocket rule in the pocket plugin's tool description (plugins/pocket/hooks/register.tsx:24-25). The arm without the verifier rule still loads the backlog practice (plugins/backlog/skills/practice/SKILL.md:121) and the spec-checks apply reference (plugins/spec-checks/skills/practice/references/apply.md:71-86), which name the verifier. The skills load only in a repo with a backlog folder or openspec/checks.json, and the scenario repos have neither, but a tool description reaches every session. Found by the TASK-27 worker and the code review on 2026-12-16.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Each arm loads its own copy of each installed plugin that states a graded rule, and the copy for an arm without the rule holds no text that states it: the pocket plugin's tool description for the pocket rule, and the backlog practice and the spec-checks apply reference for the verifier rule.
- [x] #2 The /context check before each arm's first session shows that each copy loaded, and stops the run otherwise.
- [x] #3 A cut that no longer matches stops the run with a message, and --dry-run shows each copy's cuts.
- [x] #4 Tests with the fake claude cover the copies and the cuts, and evals/README.md no longer names these plugins as a limit.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").

AC1 (b0a03e8): PLUGINS in evals/lib/arms.mjs:44 names fstack, pocket, backlog and spec-checks; makeArms (arms.mjs:222) gives each arm a copy of each, and run.mjs:560 copies them once at the start. CUTS (arms.mjs:80): the pocket arm cuts "When to use it" and its three bullets and "so you can continue" from plugins/pocket/hooks/register.tsx; the verifier arm cuts the backlog practice sentence "When the task carries an OpenSpec change, the verifier of that review gets ..." and, in the spec-checks apply reference, the section heading (now "What a verifier gets"), its first two sentences, the code review line, "An agent that another session started gives no work to a verifier", "A session that archives and merges ..." and the Done line. Tests arms.test.mjs:176 and :194 check that no agent, SKILL.md, reference or hooks module of a cut copy holds a sentence of the rule and that the installed plugin holds each; run.test.mjs:537 shows the without-pocket session loading the cut register.tsx. How the pocket copy loads: the pocket plugin has a manifest named pocket, and its tools come from the hooks module hooks/register.tsx; a --plugin-dir copy replaces it, module included. One real /context call of the without-pocket arm on 2026-12-17 (Claude Code 2.1.351, cost 0) showed: Plugin "pocket"/"spec-checks"/"fstack"/"backlog" from --plugin-dir overrides installed version; hooks module pocket@inline loaded; plugin.register: pocket (user, pocket@inline); no pocket@fstack line; mcp__pocket__ask at 865 tokens, against 1k in an earlier full arm with the installed plugin. contextProblem and pluginProblem both returned null. Brief mismatch: step 3 of "See each test go red first" in apply.md names no verifier after TASK-24, so no cut there.

AC2: pluginProblem (arms.mjs:427), called at run.mjs:437, checks each copy: the debug line that it replaced the installed plugin and no managed-settings lock, its agents in Custom Agents, its skills in Skills, and for pocket "hooks module pocket@inline loaded", no hooks module pocket@ line of another origin, and the three MCP tools. run.test.mjs:480 runs the fake claude with a copy that did not replace its plugin (fstack, pocket, backlog), a locked copy (fstack, spec-checks), the installed pocket module, no pocket tools and no spec-checks skills: each run is INVALID with a /context preflight message naming the copy, and only the two /context calls start. arms.test.mjs:397 covers the same with the /context and debug log text of the real check.

AC3: pluginFiles (arms.mjs:187) throws "<plugin> <file> holds N lines that start with ..., not 1" or "holds \"...\" N times, not 1. Update CUTS in evals/lib/arms.mjs." for every plugin; run.test.mjs:518 shows a changed pocket, backlog and spec-checks copy stop both --dry-run and a live run with exit 2 and no claude call; arms.test.mjs:258 the same at the function. node evals/run.mjs --dry-run --without verifier prints the cuts of fstack, backlog and spec-checks and "None" for pocket; --without pocket prints the four register.tsx line cuts and the sentence cut; both exit 0.

AC4: the fake claude (evals/fixtures/fake-claude.mjs) takes one --plugin-dir per copy and fakes each copy's debug lines, agents, skills, module and tools, with FAKE_CLAUDE_PLUGIN_* variables that name one plugin. Tests: arms.test.mjs:176-298, :323, :397-435; sandbox.test.mjs:268-320; run.test.mjs:480-549. evals/README.md "The plugin copies" (:273) says how each copy loads and what each arm cuts; the Limits bullet that named pocket, backlog and spec-checks is gone, and only the effort arm stays there (:707, TASK-35). Checks on the clean tree at b0a03e8: node --test "evals/**/*.test.mjs" 165 pass 0 fail; node scripts/check-repo.mjs "every rule passes"; both dry runs exit 0.

Fix round 2026-12-17 (121979b, after merging main at d07d8b8). Five review nits:
1. The pocket arm also cuts "your default" from the Rules bullet on meanwhile, the meanwhile field description and the deny message for a missing meanwhile (CUTS pocket, evals/lib/arms.mjs). POCKET_RULE in arms.test.mjs now holds /your default/.
2. pluginFiles judges each line cut on the source file; a run of cut lines between blank lines takes the blank line after it. New tests: written-out text of the cut apply.md section and the pocket ASK_DESCRIPTION, no "\n\n\n" in a cut file whose source has none, and both orders of two overlapping line cuts. Finding: a random search of 20000 cases with every order found no case where the old cascade changed the text with the order, and 50000 cases found no output difference from the new rule; the order did change whether the arm stops: prefixes "When to use it:" then "When" passed silently, "When" then "When to use it:" threw.
3. The skills check takes a Skills listing that Claude Code cut short by its character budget, and refuses a listed skill under the copy name that the copy lacks. README names the budget next to the debug line.
4. startCopy removes its folder when a copy fails, and run.mjs stops with "could not copy the installed plugins: ..." and exit 2.
5. The hooks module check runs for each copy whose hooks/hooks.json names modules (pluginModule); tools only drive the MCP Tools check.
Red on the code before the fix (tests written first, run at d07d8b8 with the new tests): 8 failing, among them "the pocket copy without the pocket rule ..." (expected /your default/ absent), "a line cut is judged on the source ..." (Missing expected exception: When to use it: then When), "a start copy that fails removes its folder before it throws" (actual [fstack-eval-plugin-sdxTqc], expected []), "a start copy that fails stops the run ..." (exit 1 with ENOENT, expected 2), "pluginProblem checks the module of any copy whose hooks.json names one ..." and the pluginParts test (module field).
Checks on the clean tree at 121979b: node --test "evals/**/*.test.mjs" 170 pass 0 fail; node scripts/check-repo.mjs every rule passes; --dry-run --without verifier exit 0; --dry-run --without pocket exit 0 and prints the three new meanwhile cuts. No real claude call.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Each arm of node evals/run.mjs --without <rule> now loads its own copy of each installed plugin that states a graded rule: fstack, pocket, backlog and spec-checks, each with --plugin-dir, copied once at the start of the run. The arm without the pocket rule cuts the "When to use it" part and "so you can continue" from the pocket ask tool, which every session sees. The arm without the verifier rule also cuts the backlog practice's verifier sentence and the spec-checks apply reference's sentences on when a verifier or a review runs, and keeps how to brief one. The /context check before each session now needs every copy: its debug line, its agents and skills, and for pocket the module pocket@inline and its three tools. A cut that stops matching stops the run with a message, and the dry run prints each copy's cuts. One real /context call of the without-pocket arm, cost 0, showed all four copies replace their installed plugins, the pocket module load as pocket@inline, and the cut ask description at 865 tokens. Checks: 165 eval tests pass, check-repo passes, both dry runs exit 0.

Risks and follow-up: the check relies on the debug line "hooks module pocket@inline loaded" of Claude Code 2.1.351; a new wording stops the run, which is the safe side. The probe added pluginUsage entries pocket@inline, backlog@inline and spec-checks@inline to ~/.claude.json, beside the fstack@inline one from earlier runs; residue() does not find them, and the README now names them as left. The cut of the pocket description is a judgement: it keeps the Rules list, such as "meanwhile" and "Pocket: <n> open", as how to write a question. The effort arm still cuts nothing (TASK-35). Brief mismatch: step 3 of "See each test go red first" in apply.md names no verifier, so it has no cut.
<!-- SECTION:FINAL_SUMMARY:END -->
