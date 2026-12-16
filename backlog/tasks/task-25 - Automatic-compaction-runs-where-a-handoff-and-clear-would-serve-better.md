---
id: TASK-25
title: Automatic compaction runs where a handoff and /clear would serve better
status: In Progress
assignee:
  - '@worker-25'
created_date: '2026-12-16T12:22:11Z'
updated_date: '2026-12-16T12:22:57Z'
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
- [ ] #1 Past a context threshold (default 300K tokens), the Stop hook asks Claude once to write a handoff with fstack:handoff and to end the turn by telling the user to type /clear
- [ ] #2 While that handoff is due and not written, a PreCompact hook with matcher auto blocks automatic compaction, up to a ceiling (default 80% of the model's context window). Past the ceiling, compaction runs as the fallback
- [ ] #3 A manual /compact is never blocked, and a session under the threshold sees no change
- [ ] #4 Tests cover the threshold, the one-time ask, the block, the ceiling and the fallback, with fake transcripts and hook payloads
- [ ] #5 The fstack plugin README and the hooks.json description say how the hooks work and how to change the thresholds
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision on 2026-12-16 (pocket Q40): option a, both hooks, compaction as the fallback. The thresholds 300K and 80% are defaults that the work may tune. Not chosen: the Stop hook alone, or blocking compaction outright.
<!-- SECTION:NOTES:END -->
