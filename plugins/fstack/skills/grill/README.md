# grill

An interview that tests a plan, a decision or an idea until no decision is
left open.

```
/fstack:grill the plan for the booking export
```

Claude maps the plan as a tree of decisions. Each round it asks every question
whose prerequisites are settled, numbered, each with its recommended answer.
You answer, and the next round follows from your answers. Claude looks up the
facts itself, with a subagent, and asks you only for decisions. It acts on the
plan only after you confirm that you both understand it the same way.

Claude also loads it when you ask to be grilled or to stress-test a plan.

## Credits

Ported from the `grilling` skill of
[mattpocock/skills](https://github.com/mattpocock/skills) 1.3.1, under the MIT
license. See [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md).
