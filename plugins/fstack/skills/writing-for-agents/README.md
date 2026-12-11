# writing-for-agents

A reference for each document that an agent reads: a skill, an agent file,
`AGENTS.md`, `CLAUDE.md`, or a file that one of them points to. It says what
goes where in such a document, so that the agent takes the same path through
it on every run.

Claude loads it when it writes or edits one of these documents, in fstack or
in a project. You can also start it as `/fstack:writing-for-agents`.

It covers:

- how to word a context pointer, such as a skill description,
- the two costs: context load for the agent, cognitive load for you,
- which material stays in the file and which moves behind a pointer,
- completion criteria, the "Done when" lines of fstack,
- leading words, and why a prohibition often fails,
- how to prune duplicates, caches of the environment, and no-ops.

`references/skill-mechanics.md` covers what only a skill has: the frontmatter,
who can start it, and router skills.

## Credits

Ported from the `writing-for-agents` skill of
[mattpocock/skills](https://github.com/mattpocock/skills) 1.3.1, under the MIT
license. See [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md).
