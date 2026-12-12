---
name: handoff
description: Write a handoff document that lets a fresh session continue the work. Use when the usage-limits or cache-warmer mod asks for a handoff, or when the user asks for one.
argument-hint: "[what the next session is for]"
---

# Handoff

A handoff is a document that sums up this session, so that a fresh session can continue the work without this conversation.

Write it by these rules:

- Save it in the system's temp folder: `$TMPDIR`, else `/tmp`, or `%TEMP%` on Windows. Keep it out of the workspace.
- Point to what other files already hold, such as specs, plans, issues, commits and diffs, by path or URL. Copy none of it.
- Redact each secret, such as an API key or a password, and each piece of personal data.
- When the user said what the next session is for, write the handoff for that purpose.

Give the handoff these parts:

- **Suggested skills**: each skill the next session should load with the Skill tool.
- **Tried and failed**: each approach that was tried and failed, with the exact reason, such as the error, so that the next session does not try it again.
- **Next step**: the exact next step, precise enough to start on without a search.
- **Files**: each file the work changed, with its state: done, half done with what is left, or broken with what is wrong.

Write "none" in a part that has nothing, so that an empty part reads as checked, not forgotten.

Done when the handoff is saved, and you told the user that it is written and where.
