---
id: TASK-25
title: Automatic compaction runs where a handoff and /clear would serve better
status: Done
assignee:
  - '@worker-25'
created_date: '2026-12-16T12:22:11Z'
updated_date: '2026-12-16T12:43:10Z'
labels:
  - fstack-plugin
dependencies: []
references:
  - https://code.claude.com/docs/en/hooks#precompact
  - https://code.claude.com/docs/en/hooks#stop-decision-control
  - https://code.claude.com/docs/en/model-config#default-auto-compact-thresholds
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A long session reaches Claude Code's automatic compaction, which summarizes the conversation in place. The owner prefers a handoff with the fstack:handoff skill and a /clear: the SessionStart clear hook of the fstack plugin (plugins/fstack/hooks/handoff.mjs) loads the handoff into the new session. Nothing asks for the handoff before compaction runs, and only the user can type /clear.

Facts from the previous session (handoff of 2026-12-16): the context size of a session is the input_tokens + cache_creation_input_tokens + cache_read_input_tokens of the last assistant message's usage in the transcript JSONL, which the docs do not describe; the statusline JSON field context_window is the documented source. A Stop hook can block the stop with a reason, and Claude then continues with that reason. A PreCompact hook with matcher auto can block automatic compaction (exit 2 or decision block). Not documented: whether PreCompact fires again on each request after a block.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Past a context threshold (default 300K tokens), the Stop hook asks Claude once to write a handoff with fstack:handoff and to end the turn by telling the user to type /clear
- [x] #2 While that handoff is due and not written, a PreCompact hook with matcher auto blocks automatic compaction, up to a ceiling (default 80% of the model's context window). Past the ceiling, compaction runs as the fallback
- [x] #3 A manual /compact is never blocked, and a session under the threshold sees no change
- [x] #4 Tests cover the threshold, the one-time ask, the block, the ceiling and the fallback, with fake transcripts and hook payloads
- [x] #5 The fstack plugin README and the hooks.json description say how the hooks work and how to change the thresholds
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Probe: run two claude -p sessions on Haiku with --autocompact 100k and a probe PreCompact hook, to learn whether PreCompact fires again after a block.
2. Add plugins/fstack/hooks/handoff-ask.mjs: read the context size and model from the transcript tail, ask once on Stop past the threshold and record the ask, block PreCompact auto while the handoff is due and the context is under the ceiling. Reuse the folder functions of handoff.mjs.
3. Register Stop and PreCompact (matcher auto) in hooks.json and update its description.
4. Tests in plugins/fstack/test/handoff-ask.test.mjs with fake transcripts and payloads.
5. Document the hooks and the FSTACK_ variables in plugins/fstack/README.md and the handoff skill's README.md and SKILL.md.
6. Run node --test and scripts/check-repo.mjs, check the ACs, set the task Done.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q40): option a, both hooks, compaction as the fallback. The thresholds 300K and 80% are defaults that the work may tune. Not chosen: the Stop hook alone, or blocking compaction outright.

Probe on 2026-12-16, Claude Code 2.1.348, two claude -p sessions on Haiku 5.5 with --autocompact 100k, --setting-sources project and a probe hook in --settings, $0.124 in all: after a PreCompact auto block, PreCompact fires again before each next request (5 events in one session, each blocked). When the hook stops blocking, compaction runs and PostCompact fires. So the ceiling works as the first request past it. Should a later version not fire PreCompact again, the session reaches the context limit and Claude Code compacts to recover; the guard on an unchanged context size (no answer since the last block) and the ceiling let that compaction run.

AC1: plugins/fstack/hooks/handoff-ask.mjs:206-224 (stop). Tests plugins/fstack/test/handoff-ask.test.mjs:64 'past the threshold, Stop blocks once with a reason that names the skill and /clear', plugins/fstack/test/handoff-ask.test.mjs:77 'Stop with stop_hook_active gets no block and records no ask', plugins/fstack/test/handoff-ask.test.mjs:83 'each session is asked once on its own'.

AC2: plugins/fstack/hooks/handoff-ask.mjs:227-250 (preCompact), ceiling at plugins/fstack/hooks/handoff-ask.mjs:90 (ceilingTokens) from the model table at plugins/fstack/hooks/handoff-ask.mjs:76 (contextWindow). Tests plugins/fstack/test/handoff-ask.test.mjs:106 'while the handoff is due and the context is under the ceiling, automatic compaction is blocked, each time', plugins/fstack/test/handoff-ask.test.mjs:124 'past the ceiling compaction runs as the fallback, and later compactions of the session run too', plugins/fstack/test/handoff-ask.test.mjs:115 'when no answer came since the last block, compaction runs as the fallback', plugins/fstack/test/handoff-ask.test.mjs:132 'once a new handoff exists, compaction is not blocked', plugins/fstack/test/handoff-ask.test.mjs:141 'a handoff written before the ask does not count', plugins/fstack/test/handoff-ask.test.mjs:201 'when the model is unknown, the ceiling is the threshold, so compaction is never blocked'.

AC3: plugins/fstack/hooks/handoff-ask.mjs:228 checks trigger auto, and hooks.json registers PreCompact with matcher auto only. Tests plugins/fstack/test/handoff-ask.test.mjs:150 'a manual /compact is never blocked', plugins/fstack/test/handoff-ask.test.mjs:90 'under the threshold neither hook blocks, and nothing is recorded', plugins/fstack/test/handoff-ask.test.mjs:163 'a transcript that cannot be read gets no block from either hook', plugins/fstack/test/handoff-ask.test.mjs:179 'bad input never blocks', plugins/fstack/test/handoff-ask.test.mjs:188 'an error of the hook itself, such as a record it cannot write, blocks nothing'.

AC4: plugins/fstack/test/handoff-ask.test.mjs, 21 tests with fake transcripts and payloads. node --test plugins/fstack/test/*.test.mjs: 58 tests, 58 pass, 0 fail. node scripts/check-repo.mjs: every rule passes. Five mutations of the hook (no stop_hook_active check, no trigger check, no blockedAt guard, no ceiling, no once-per-session record) each turn at least one test red.

AC5: plugins/fstack/README.md:58 section 'Handoff before compaction' with the variables table at :95-97; plugins/fstack/hooks/hooks.json:2 description; plugins/fstack/skills/handoff/README.md names the hook and links the section.

Fix round after verifier and review (commit 8dd3992, after merging main in 72ab154). Owner decision Q44: default ceiling 50% of the window (plugins/fstack/hooks/handoff-ask.mjs:54). Orchestrator decision: default threshold is the smaller of 300K and 60% of a known window (plugins/fstack/hooks/handoff-ask.mjs:82), so 120K on 200K; FSTACK_HANDOFF_ASK_TOKENS still wins.

Review 1: an unchanged size since the last block lets that one compaction run without saving fallbackAt (plugins/fstack/hooks/handoff-ask.mjs:281). Test plugins/fstack/test/handoff-ask.test.mjs:115 'when no answer came since the last block, that one compaction runs, and the hold goes on at a new size'. Review 2: PreCompact with no record, past the threshold and under the ceiling, writes a held record and blocks; Stop asks when the record has no askedAt (plugins/fstack/hooks/handoff-ask.mjs:286, plugins/fstack/hooks/handoff-ask.mjs:239-260). Tests plugins/fstack/test/handoff-ask.test.mjs:125 'a session that passes the threshold within one turn is held first and asked at the next Stop, once' and plugins/fstack/test/handoff-ask.test.mjs:136 'a session asked first is not asked again after PreCompact holds it'. Before the fix, the tests at :115 and :125 failed on the old code: 'pass 21, fail 2', with AssertionError 'Expected values to be strictly equal' at :115 and 'PreCompact holds compaction before any Stop' at :125.

Review 3, 7 and verifier D, E: plugins/fstack/README.md:105 cites the default auto-compact thresholds for 400K, :111 documents the records, :117 lists the limits (headless sessions included, with FSTACK_HANDOFF_ASK_TOKENS=0 to turn them off, since no hook field or documented env var tells them apart; any handoff of the project folder ends the hold; a handoff saved in the system temp folder is not seen). hooks.json description names the records. Review 4: makeDir(handoffDir) before .asked (plugins/fstack/hooks/handoff-ask.mjs:197), safeDir(handoffDir) in readRecord (plugins/fstack/hooks/handoff-ask.mjs:184), test plugins/fstack/test/handoff-ask.test.mjs:194. Review 5: no hold when the ceiling is at or under the threshold, and the Stop reason leaves the hold out (plugins/fstack/hooks/handoff-ask.mjs:252), test plugins/fstack/test/handoff-ask.test.mjs:183. Review 6: output_tokens counted (plugins/fstack/hooks/handoff-ask.mjs:136), test plugins/fstack/test/handoff-ask.test.mjs:317. Review 8: CEILING_PERCENT 0 holds nothing, a bad value counts as 50 (plugins/fstack/hooks/handoff-ask.mjs:118), test plugins/fstack/test/handoff-ask.test.mjs:251. Root README.md handoff row names the hook.

Checks on the clean tree at 8dd3992: node --test plugins/fstack/test/*.test.mjs 62 tests, 62 pass, 0 fail. node scripts/check-repo.mjs: every rule passes.

Last fix (commit 31180ba): unsafe folders and links. Both hooks return before any write when the handoff folder or .asked exists and safeDir fails (plugins/fstack/hooks/handoff-ask.mjs:211 foldersSafe, used at plugins/fstack/hooks/handoff-ask.mjs:297 and plugins/fstack/hooks/handoff-ask.mjs:320). writeRecord (plugins/fstack/hooks/handoff-ask.mjs:230) checks again, makes only missing folders with mode 700 and checks them after (no chmod repair; handoff.mjs makeDir unchanged), leaves a record path that holds a link or anything other than a file of this user (plugins/fstack/hooks/handoff-ask.mjs:235), and writes a new file with mode 600 and flag wx that it renames over the record (plugins/fstack/hooks/handoff-ask.mjs:246). The callers return null when writeRecord returns false (plugins/fstack/hooks/handoff-ask.mjs:305, plugins/fstack/hooks/handoff-ask.mjs:342).

Tests: plugins/fstack/test/handoff-ask.test.mjs:211 'in a handoff folder that another user can write, both hooks block nothing, write no record and leave the mode'; plugins/fstack/test/handoff-ask.test.mjs:220 'in a record folder that another user can write, ...'; plugins/fstack/test/handoff-ask.test.mjs:231 'a link at the record path stays a link, and its target keeps its content'; plugins/fstack/test/handoff-ask.test.mjs:245 'a record is a regular file with mode 600, and no temporary file stays'; plugins/fstack/test/handoff-ask.test.mjs:294 'a handoff folder path that is a file blocks nothing'; the error test at plugins/fstack/test/handoff-ask.test.mjs:279 now uses a read-only handoff folder. On the code before the fix, the tests at :211, :220 and :231 failed (pass 26, fail 3); at :231 the link's target held the record JSON '{"since":...,"blockedAt":350000}'. Mutations: removing the link check fails :231; disabling both folder guards fails :211 and :220.

Checks on the clean tree at 31180ba: node --test plugins/fstack/test/*.test.mjs 67 tests, 67 pass, 0 fail. node scripts/check-repo.mjs: every rule passes.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added plugins/fstack/hooks/handoff-ask.mjs, registered on Stop and on PreCompact with matcher auto. Past 300K tokens (FSTACK_HANDOFF_ASK_TOKENS), the Stop hook asks Claude once per session to write a handoff with fstack:handoff and to end the turn by telling the user to type /clear, and records the ask in the handoff folder. While the handoff is due, PreCompact blocks automatic compaction up to 80% of the model's context window (FSTACK_HANDOFF_CEILING_PERCENT, or FSTACK_HANDOFF_CEILING_TOKENS); past the ceiling, or when no answer came since the last block, compaction runs as the fallback and the record notes it. A manual /compact is never blocked; an unreadable transcript, an unknown model or an error of the hook blocks nothing. The context size and model come from the last assistant message of the transcript tail; the window comes from the model table of the docs.

Probe: PreCompact fires again before each request after a block (Claude Code 2.1.348), and compaction runs once the hook stops blocking.

Tests: 21 new tests; node --test plugins/fstack/test/*.test.mjs 58/58 pass; check-repo passes.

Follow-up: on a 200K window the session compacts before 300K, so the ask never comes there unless the threshold is lowered; the root README's handoff row does not name the new hook yet. Risk: the transcript format is undocumented, so a change of it turns the hooks off rather than on.
<!-- SECTION:FINAL_SUMMARY:END -->
