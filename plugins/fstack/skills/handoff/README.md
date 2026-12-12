# handoff

Writes a handoff document that lets a fresh session continue the work. Claude
saves it in the system's temp folder, points to specs, issues and commits by
path rather than copy them, and redacts secrets and personal data.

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
plugin asks for it before an idle session's cache lapses. Claude also loads it
when you ask for a handoff.

## Credits

Ported from the `handoff` skill of
[mattpocock/skills](https://github.com/mattpocock/skills) 1.3.1, under the MIT
license. The three parts after Suggested skills come from usage-limits. See
[THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md).
