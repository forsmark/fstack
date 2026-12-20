---
id: TASK-35
title: The control arm without the effort rule cuts no plugin text
status: Done
assignee:
  - '@worker-35'
created_date: '2026-12-16T13:37:25Z'
updated_date: '2026-12-20T13:00:58Z'
labels:
  - global-claude-md
dependencies:
  - TASK-34
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
node evals/run.mjs --without effort cuts the effort paragraph from CLAUDE.md, and since TASK-27 each arm loads its own copy of the fstack plugin. The copy for the arm without the effort rule is not cut, although step 4 of the orchestrate skill states the rule (pass effort on the Agent call for an agent other than an fstack agent and a fork). Add the cuts to CUTS.effort.plugin in evals/lib/arms.mjs, the way TASK-27 did for the verifier rule. Found by the TASK-27 worker on 2026-12-16.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The fstack copy for the arm without the effort rule holds no text that tells Claude to pass effort on the Agent call, such as step 4 of the orchestrate skill.
- [x] #2 --dry-run shows the cuts, and a cut that no longer matches stops the run.
- [x] #3 Tests cover the cuts, and evals/README.md no longer names the effort arm as a limit.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17: start the open tasks and drafts 17 to 25 ("Start them").

AC1: CUTS.effort.plugins.fstack in evals/lib/arms.mjs:164 cuts 12 texts from 4 files. Test evals/lib/arms.test.mjs:267 checks that no loadable file of any of the 4 plugin copies matches a sentence of EFFORT_RULE (arms.test.mjs:215), that the installed fstack holds each, and that every line left that names effort is a kept fact of EFFORT_KEPT (arms.test.mjs:236). Passes.

Cut, each telling Claude to set or pass an effort level for an agent:
- orchestrate SKILL.md step 4: 'For any other agent, pass `effort` on the Agent call.' (the rule itself).
- orchestrate SKILL.md table: 'high, passed on the Agent call' for a whole task of a batch becomes 'medium', the level that fstack:worker's own definition sets (keeps the row's agent choice, drops the pass).
- orchestrate SKILL.md: bullet 'Raise an agent above `high` only when the user asks for it. ...' (a rule on which level to pass).
- orchestrate SKILL.md: 'Change its effort before you change its model.' and 'When its work comes back shallow, raise the effort before you add instructions.' (tell to set effort).
- orchestrate SKILL.md: 'and effort' in the description (each session sees it), 'and the effort' in the opening, 'and its effort' in the step 4 heading, 'a model and an effort level' in step 4's Done line (each makes effort a choice per piece).
- references/effort.md: 'Set `effort` wherever you set a model.'
- references/workflows.md: 'and the effort' in the agents of each phase of a workflow proposal.
- writing-for-agents SKILL.md: 'Set the agent's effort level instead, and raise it when the work comes back shallow.'

Kept, each a fact on a level:
- agents/*.md: the effort: front matter and 'at <level> effort' in each description (the agent's own definition; cutting it would change the agent).
- orchestrate SKILL.md: Effort column for the fstack agents, Explore and the fork; fork row 'ignores the `effort` parameter'; 'The fstack agents set their own model and effort.'; the reader bullet 'Keep the reader at low' (fstack agent, its definition sets low, and the graded check exempts fstack agents); the researcher at xhigh; 'An agent at low effort skips searches ... Give it a checklist.'; uniform fan-out 'same agent, model, effort and tools'; the pointer to references/effort.md.
- references/effort.md: the levels table, the models table, the order in which Claude Code picks a level, 'An agent on another model gets no level from the session.', and the fork line. They describe levels and do not say to pass one; the reference loads only through the pointer.
- references/workflows.md: uniform fan-outs (same effort, not pass one).
- references/briefs.md: 'The researcher runs at `xhigh`' (fact).
- diagnose SKILL.md 'Spend most of your effort here' (not an agent's level).
- fstack README.md and orchestrate README.md: no session loads them.
- pocket, backlog, spec-checks: grep finds no effort text, so no cut.
- CLAUDE.md cut: unchanged; the dry run of --without effort shows the arm text with 0 lines that name effort, and its paragraph starts 'Start a fresh agent'.

AC2: node evals/run.mjs --dry-run --without effort prints 12 cut lines under 'Arm without-effort ... plugin/fstack', one per cut, and 'None' for pocket, backlog and spec-checks. Test arms.test.mjs:450 rewords two effort cuts of orchestrate SKILL.md (0 matches) and doubles the effort.md sentence (2 matches); pluginFiles throws 'Update CUTS' for each, and makeArms calls pluginFiles before any session, so the run stops. arms.test.mjs:468 checks the files that the effort arm changes.

AC3: tests arms.test.mjs:267 (effort copies), :450 (stop on mismatch), :468 (makeArms), and the new guard arms.test.mjs:319, which compares each of the 9 cut files of every arm line by line with expectedCut (arms.test.mjs:302), a split by paragraphs, not the index algorithm of pluginFiles. Mutation check: with pluginFiles changed to also drop the line after each cut that is not a paragraph of its own, the guard fails on 'verifier fstack skills/orchestrate/SKILL.md' and the meta-test :335 fails; the other 32 tests pass, which is the gap the TASK-34 verifier found. Reverted after. evals/README.md Limits no longer names the effort arm; The plugin copies gives the effort cuts (README.md:294) and what the arm keeps.

Checks on the clean tree at fc7bfa5: node --test "evals/**/*.test.mjs": 173 pass, 0 fail. node scripts/check-repo.mjs: every rule passes. node evals/run.mjs --dry-run --without effort, --without verifier and --without pocket: each exits 0. No real claude call ran.

Verifier round 1 (2026-12-20, on bef61bf, a merge of main into the branch): 7 of 8 criteria passed, all three breaks went red. Criterion 5 failed: references/effort.md kept its Levels table with the 'Use it for' column, 'The guide in the table above does not set its level.', and the levels that the Models notes name for a kind of task. They state the CLAUDE.md level list that the arm cuts. The verifier also found that the effort copies test read only lines with the word effort, so '- For a review agent, pass `high` on the Agent call.' passed.

Fix c00606a: CUTS.effort.plugins.fstack cuts the six table lines, the table separator, the guide line and the level clauses of the Sonnet and Haiku notes. The cut effort.md keeps what a level changes, each model's default level, the pick order and the fork line. EFFORT_RULE holds five more patterns for the cut texts. The test now also reads each line of the Markdown files that names a level word or the Agent call, and EFFORT_KEPT lists each such line, each a fact or another use of the word, such as a high reproduction rate or the code-review level of the verifier rule. A sentence '- For a review agent, pass high on the Agent call.' added to orchestrate SKILL.md fails it. Checks on the clean tree at c00606a: node --test "evals/**/*.test.mjs" 173 pass, 0 fail; check-repo passes; --dry-run --without effort, verifier and pocket each exit 0.

Verifier re-check (2026-12-20, on a9964db): criteria 2 to 4 passed, and the three breaks went red. Criterion 1 failed on one kept sentence of orchestrate SKILL.md step 4: 'Keep the reader at low and give it one narrow question.' It tells Claude which level fits the reader, as the cut 'fstack:reader runs at low' of CLAUDE.md does. Fix ea8a242: the copy says 'Give the reader one narrow question.', and EFFORT_RULE holds /Keep the reader at low/. No third check, by the verifier rule. Checks on the clean tree at ea8a242: 173 pass, 0 fail; check-repo passes; the three dry runs exit 0. Known limit that the re-check named: the test reads lines with the words effort, low, medium, high, xhigh, max or 'Agent call', so a rule sentence in other words, such as 'give a review agent more thinking', passes it.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The arm without the effort rule now cuts the effort rule from its fstack copy too. CUTS.effort.plugins in evals/lib/arms.mjs cuts the texts of fstack's orchestrate SKILL.md, references/effort.md, references/workflows.md and writing-for-agents SKILL.md that tell Claude to set or pass an effort level for an agent, or which level fits a kind of work, such as the Levels table of references/effort.md. It keeps each fact on a level, such as the fstack agents' own effort fields, each model's default level and that a fork ignores the parameter; the notes list each cut and each kept text with its reason. pocket, backlog and spec-checks hold no effort text. New tests: the effort copies hold no rule sentence, and every line that names effort, or in a Markdown file a level or the Agent call, is a listed fact; effort cuts that no longer match stop the arm; and a guard compares every cut file of every arm line by line with a plainer paragraph split, which fails when a cut also drops an unrelated line. evals/README.md gives the effort cuts and what the arm keeps, and Limits no longer names the effort arm.
<!-- SECTION:FINAL_SUMMARY:END -->
