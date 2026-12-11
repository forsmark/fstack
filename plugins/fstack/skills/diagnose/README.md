# diagnose

A discipline for hard bugs and performance regressions. Before it guesses at a
cause, Claude builds one command that goes red on the bug: a test, a script, a
`curl` call or a browser script. Then it shrinks the repro, ranks 3 to 5
hypotheses that it can prove wrong, tests them one at a time, and fixes the bug
with a regression test.

```
/fstack:diagnose the export button throws on large files
```

Claude also loads it when you report something broken, failing or slow and the
cause is not clear.

The six phases:

1. Build a tight loop that goes red on the user's exact symptom.
2. Reproduce the bug and shrink the repro.
3. Rank 3 to 5 hypotheses, each with the prediction that would prove it wrong.
4. Instrument, one variable at a time, with tagged debug logs.
5. Fix the bug, with a regression test at a seam that holds it.
6. Remove the debug logs and the throwaway code.

When only a person can do a step, `scripts/hitl-loop.template.sh` walks you
through it in a terminal, and you paste the captured values back.

## Credits

Ported from the `diagnosing-bugs` skill of
[mattpocock/skills](https://github.com/mattpocock/skills) 1.3.1, under the MIT
license. See [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md).
