# handoff

Writes a handoff document that lets a fresh session continue the work. Claude
points to specs, issues and commits by path rather than copy them, and redacts
secrets and personal data.

```
/fstack:handoff the next session finishes the export tests
```

The handoff has four parts. Each one keeps the next session from a known
waste of time:

- **Suggested skills**: each skill the next session should load.
- **Tried and failed**: each approach that was tried and failed, with the exact
  reason, such as the error.
- **Next step**: the exact next step.
- **Files**: each file the work changed, with its state: done, half done with
  what is left, or broken with what is wrong.

A part that has nothing says "none".

The [usage-limits](../../../usage-limits/README.md) plugin tells Claude to use
this skill when a usage window reaches 90%, unless the work can resume after
the 5-hour window resets. The [cache-warmer](../../../cache-warmer/README.md)
plugin asks for it before an idle session's cache lapses. A hook of the fstack
plugin asks for it once when a session's context passes 300K tokens, or 60% of
a smaller window, and holds back automatic compaction until the handoff is
written; see
[Handoff before compaction](../../README.md#handoff-before-compaction). Claude
also loads it when you ask for a handoff.

## After /clear

Each project folder has one handoff folder,
`/tmp/fstack-handoff-<uid>/<project folder with - for each other character>/`.
On Windows it is under `fstack-handoff` in the temp folder. The skill gets a
new file name in it from `node hooks/handoff.mjs path <project folder>` in
the fstack plugin. The name is the UTC time, so the newest handoff has the
last name.

When you run `/clear`, a hook of the fstack plugin adds the newest handoff of
the project folder to the new session's context, and you see a line that
names the file. You do not need to ask Claude to read it. The hook renames
the file to `<name>.read.md`, so only the first session after `/clear` gets
it. It renames each older handoff that no session read to `<name>.old.md`,
and names it to Claude. A session that starts any other way, such as `claude`
or `claude --resume`, gets no handoff.

- The hook reads a handoff only when you own both folders and the file, and
  no other user can write either folder.
- Claude Code passes at most 10,000 characters of hook output. When the
  hook's header line and the handoff pass that together, at about 9,600
  characters of handoff, the session gets a note that names the file, and
  Claude reads it.
- Two sessions in one project folder share the handoff folder. The first of
  them that runs `/clear` gets the newest handoff.

## Credits

Ported from the `handoff` skill of
[mattpocock/skills](https://github.com/mattpocock/skills) 1.3.1, under the MIT
license. The three parts after Suggested skills come from usage-limits. See
[THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md).
