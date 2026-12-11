# fstack

The plugin that holds the fstack skills. Each skill runs as
`/fstack:<skill>`:

- [humanize](skills/humanize/README.md)
- [affected-tests](skills/affected-tests/README.md)
- [new-project](skills/new-project/README.md)
- [update-project](skills/update-project/README.md)
- [orchestrate](skills/orchestrate/README.md)
- [design-loop](skills/design-loop/README.md)
- [writing-for-agents](skills/writing-for-agents/README.md)
- [diagnose](skills/diagnose/README.md)
- [grill](skills/grill/README.md)
- [handoff](skills/handoff/README.md)
- [openspec-migrate](skills/openspec-migrate/README.md)

It also holds four agents, which the orchestrate skill hands work to. The
reader runs on Haiku 5.5. The worker, the verifier and the researcher run on
Opus, whatever model the session runs on. Each agent sets its own effort level:

- `fstack:reader`, low: reads and reports, and changes nothing.
- `fstack:worker`, medium: does one scoped task, such as a change with its tests.
- `fstack:verifier`, medium: checks finished work against criteria, and changes nothing in the work. To see a test go red, it breaks the code in a throwaway worktree.
- `fstack:researcher`, xhigh: answers one open question from many sources, and writes only its findings file.

Install it alone with:

```
/plugin install fstack --marketplace forsmark/fstack
```

A skill's own files are under `${CLAUDE_SKILL_DIR}`. new-project copies the
affected-tests templates from `${CLAUDE_PLUGIN_ROOT}/skills/affected-tests/`.
update-project reads the templates of new-project and affected-tests.

The skills writing-for-agents, diagnose, grill and handoff are rewritten from Matt
Pocock's skills under the MIT license. [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)
holds the notice.
