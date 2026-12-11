# Skill mechanics

This file is the skill branch of the writing-for-agents skill: what changes when the document is a skill. It covers the frontmatter, who can start the skill, and router skills. Everything else about the writing is in [../SKILL.md](../SKILL.md).

## Frontmatter

Claude Code reads the frontmatter only when `---` is the first line of the file. The fields that matter most:

- `description` is what the skill does and when to use it. Claude reads it to decide when to load the skill. Put the main use first: Claude Code cuts `description` and `when_to_use` together at 1,536 characters in the skill list.
- `disable-model-invocation: true` stops Claude from starting the skill on its own.
- `user-invocable: false` hides the skill from the `/` menu. Then only Claude can start it.
- `argument-hint` shows the expected arguments during autocomplete, such as `[audit | rewrite] <file>`.

In fstack, `node scripts/check-repo.mjs` requires `name` and `description`, and the name must be the folder name.

## Who starts the skill

The choice trades the two costs of [../SKILL.md](../SKILL.md):

| Frontmatter | The person can start it | Claude can start it | The description is in context |
| --- | --- | --- | --- |
| (default) | Yes | Yes | Yes |
| `disable-model-invocation: true` | Yes | Only when the person's message holds `/name` as a word of its own | No |
| `user-invocable: false` | No | Yes | Yes |

A **model-invoked** skill keeps its description in context, so Claude can start it on its own, and so can another skill. The description is the skill's top-level context pointer, and it stays loaded on every turn. That is a permanent context load, paid for discovery. Write the description for the model, with the trigger branches, and apply the pointer rules of [../SKILL.md](../SKILL.md) in full.

A model-invoked skill that holds only reference is also a home for shared reference. Another skill can start it, so reference that several skills need lives in one place.

A **user-invoked** skill sets `disable-model-invocation: true`. Its description leaves the context, so only the person can start it, and no other skill can. It costs no context, but it costs cognitive load: the person must remember that it exists. Its description is for the person: one line, with no trigger list.

Make a skill model-invoked only when Claude must reach it on its own, or another skill must. A skill that only ever starts by hand is user-invoked, and costs no context.

Reference that two user-invoked skills both need can live in neither of them, because neither can start the other. Put it in a plain file outside the skills, which any skill can point to.

## Split by who starts it

Split off a model-invoked skill when a distinct leading word must trigger it on its own, such as a word you use in your prompts, or when another skill must reach it. The new description costs context on every turn, so that separate reach must be worth it.

## Router skills

When user-invoked skills grow past what the person can remember, use a **router skill**. It is one user-invoked skill that names the others and says when to use each, so the person remembers one skill in place of many. A router can only name the other skills. It cannot start them, because they have no description in context.
