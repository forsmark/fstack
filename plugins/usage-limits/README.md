# usage-limits

Reads the 5-hour and the weekly usage window: the percentage used and the
reset time of each. At 90% it tells Claude to stop, unless the window resets
within 15 minutes. When the 5-hour window reaches 90% and the weekly window is
under 90%, the work resumes after the 5-hour window resets. In every other case
Claude writes a handoff. It is the port of two shell scripts,
`~/.claude/usage/limits.sh` and `~/.claude/hooks/handoff-at-90.sh`.

The figure comes from the first source that has one:

1. The engine's reading from the last API response of this session
   (`$.session.usage()`). This costs no request.
2. The file `~/.claude/usage/limits.json`, if its figure is under 5 minutes
   old. Every session with the mod writes that file.
3. The endpoint behind `/usage`. The engine sets the session's credential on
   the request, so the mod never sees the token. The endpoint is undocumented,
   and a Claude Code update may break it.

If all three fail, a figure from the file that is under 15 minutes old still
answers. Otherwise usage is `unknown`. The caller must then treat usage as
unknown, never as low.

The figure goes out three ways:

- Claude calls the tool `mcp__usage-limits__read`. It answers one JSON line:

  ```
  {"five_hour":{"used_percentage":81,"resets_at":1794830400},"seven_day":{"used_percentage":52.5,"resets_at":1795141200},"checked_at":1794824263}
  ```

- The mod writes the same line to `~/.claude/usage/limits.json`. Shell hooks
  and the status line script can read it.
- When a window reaches 90%, Claude gets a hidden note that tells it to stop at
  the next safe point. You see a toast. The note goes once per window and
  period. When the window resets within 15 minutes, no note goes and Claude
  continues. When no figure exists, the mod tells Claude once per session that
  usage is unknown.

What the note asks for depends on the two windows:

| 5-hour window | Weekly window | The note asks Claude to |
| --- | --- | --- |
| 90% or more, with a reset time | under 90% | pause, with no handoff |
| 90% or more | 90% or more, or no figure | write a handoff |
| 90% or more, with no reset time | any | write a handoff |
| any | 90% or more | write a handoff |

After a pause, the mod sends a prompt one minute after the 5-hour window
resets, and Claude continues the work in the same session. The note tells
Claude how long the wait is.

- A prompt that you send before then, at the terminal or through Remote
  Control, cancels the resume, because you lead the work again. The mod tells
  Claude so beside your prompt.
- A slash command, such as `/usage`, leaves the resume pending. So does a
  prompt from another plugin or from a background task.
- A handoff note cancels a pending resume too.
- When a settings hook or the engine refuses the resume prompt, a toast asks
  you to resume the work by hand.
- The mod keeps the resume time with the conversation. A reload of the mod and
  `claude --resume` both arm it again. The mod drops a resume that is more
  than 15 minutes late by then.

A note that the mod appends while the session is idle reaches Claude only with
the next prompt. So the resume prompt, and the context beside your cancelling
prompt, both tell Claude that an earlier note to stop no longer applies.

The handoff note tells Claude to write the handoff with the
[`fstack:handoff`](../fstack/skills/handoff/README.md) skill, so the fstack
plugin must be installed too. The skill saves the handoff in the system's temp
folder, and asks for the parts that keep the next session from retrying what
failed and from searching for where the work stopped.

The mod checks after each main-thread turn, when a window moves a whole point,
and at each prompt. The check at a prompt does not delay the prompt.

Cases it handles:

- No reading before the first API response of a session: sources 2 and 3
  answer at the first prompt.
- A session that sat idle: a reading older than 5 minutes is checked against
  the other sources, and one older than 15 minutes is dropped.
- A window whose reset time passed: the figure describes a period that ended,
  so the mod drops it.
- Two sources that disagree: for the same period the higher figure wins,
  because usage only rises inside a period. A later reset time wins over an
  older period.
- Reset times that differ by a second between API responses: times within 2
  minutes count as the same period, so the handoff note is not sent twice.
- A window at 90% that resets within 15 minutes: no note. The mod measures the
  15 minutes from now, not from the time of the figure. Each check looks
  again, so a window with a later reset time still gets its note. A window
  with no reset time always gets it.
- A cache file that is malformed, half-written or dated in the future: ignored.
- The endpoint fails, times out after 8 seconds, or the session has no
  subscription login: no figure from it, and no second request for 60 seconds.

The thresholds and the time limits are constants at the top of
`plugins/usage-limits/hooks/register.ts`. Run the tests from the repo root
with `claude plugin test plugins/usage-limits`.
