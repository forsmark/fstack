---
name: writing-for-agents
description: How to write a document that an agent reads, such as a skill, an agent file, AGENTS.md, CLAUDE.md or a reference they point to. Use when you write or edit one, in fstack or in a project.
---

# Writing for agents

This skill is a reference for each document that an agent reads: a skill, an agent file, `AGENTS.md`, `CLAUDE.md`, or a file that one of them points to. The form differs, but the same rules apply to each. The goal is that the agent takes the same path through the document on every run. The output can differ from run to run. The process stays the same.

This skill decides what goes where in a document. The output style decides how each sentence reads.

When the document is a skill, also read [references/skill-mechanics.md](references/skill-mechanics.md). It covers the frontmatter, who can start the skill, and router skills.

## Context pointers

A **context pointer** is text in the agent's context that names material outside the context and says when to read it. A skill's description is a context pointer. So is a line in `AGENTS.md` that names a doc. The wording of the pointer decides when the agent reads the material, and how often. The target does not decide it.

When the agent must read the target but often does not, the pointer is too weak. Make its wording sharper first. Copy the material into the document only when a sharper pointer still fails.

A pointer does two jobs. It says what the material is, and it lists the **branches** that must lead to it. A branch is a distinct case that the document handles, so different runs take different paths through it. An always-loaded pointer costs tokens on every turn, so cut it harder than the body:

- Put the word that triggers it first.
- Give each branch one trigger. Two synonyms for one branch are that branch written twice. Keep one.
- Cut what the body already says about what the material is.

## Two costs

Each document and each pointer adds to one of two costs:

- **Context load** is the cost of material that is always loaded, such as a line in `AGENTS.md` or a skill description. It costs tokens and attention on every turn, whether or not the agent needs it.
- **Cognitive load** is the cost to the person, who must know which documents exist and when to use each. The person is the index. This cost is the price of the person's control. Spend it where the person's judgement matters, and remove it elsewhere.

Material behind a pointer costs only the pointer's line in context. Material with no pointer costs no context, but only the person can bring it in.

## Information hierarchy

A document holds two kinds of content. **Steps** are the actions the agent does, in order. **Reference** is the definitions, rules and facts that the agent reads when it needs them. A document can hold only steps, only reference, or both.

The main decision is where each piece sits in the **information hierarchy**. It has three levels, ordered by how soon the agent needs the material:

1. An **in-file step** is what the agent does, in order. This is the top level.
2. **In-file reference** is read when needed. A flat set of peers at one level, such as all the rules of a review, is fine.
3. **Disclosed reference** sits in another file, behind a context pointer, and loads only when the pointer fires. It can be a file in the same folder, or a file anywhere that any document points to.

Move too little down, and the top grows too long. Move too much down, and the agent misses material it needs. Each placement balances the two.

**Progressive disclosure** moves material down the hierarchy, out of the main file and behind a pointer. Its purpose is a short top level that the agent can read. Fewer tokens is a side effect. Use the branches to decide: keep in the file what every branch needs, and move behind a pointer what only some branches need. In a document with steps, reference that belongs in another file hides the steps, and the agent then follows them only some of the time.

**Co-location** decides what sits next to a piece once its level is set. Keep the definition, the rules and the exceptions of a concept under one heading, so that the agent reads them together. A document grouped this way reads like documentation written for the agent. Scattering splits one meaning across many places. Duplication, under Pruning, repeats one meaning in two places. They are different faults.

**Sprawl** is a document that is too long, even when each line is current and unique. Attention spreads thin across the extra lines, and each line is one more to keep current. Fix it with the hierarchy: move reference behind pointers, and split by branch or by sequence, so that each path carries only what it needs.

## Steps and completion criteria

Each step ends on a **completion criterion**: the condition that tells the agent the step is done. In fstack it is the line that starts with "Done when". It has two properties:

- **Clarity**: can the agent tell done from not done? A vague criterion, such as "understanding reached", invites **premature completion**. The agent ends the step before it is done, because its attention moves to the steps that follow. Make the criterion sharper first, because that is local and cheap. Hide the later steps only when the criterion cannot get sharper and you see the agent rush. Hiding works only across a real context boundary, such as a handoff or a subagent. A skill that you call inline keeps the later steps in context.
- **Demand**: how much the criterion requires. "Every changed model accounted for" forces more work than "make a list of changes". Demand drives the searches and checks that the agent does inside the step, even when no step names them. Demand applies to reference too. "Every rule applied" binds a flat list of rules, as "every step done" binds a sequence.

The best criteria are checkable and exhaustive.

## When to split

A split spends one of the two costs, so split only when the cut pays:

- **By sequence.** Split off a run of steps when the later steps tempt the agent to rush the current one. With the later steps out of view, the agent does more work on the current step. The reverse also holds: a merge of two sequences shows each step the steps after it, and invites premature completion.
- **By who starts it.** This applies to skills only. See [references/skill-mechanics.md](references/skill-mechanics.md).

## Leading words

A **leading word** is a short concept that the model already knows from training, which the agent thinks with while it runs the document, such as *lesson*, *fog of war* or *tracer bullet*. Repeat it as a word, never as a sentence. Each use adds to its meaning, so one word steers a whole area of behavior with few tokens. A word you make up works when you define it. But it brings no prior knowledge, so you pay in definition what an existing word gives for free. Look for an existing word first.

A leading word works in two places:

- In the body, the agent does the same thing each time the word appears. In a flat list of reference, the word directs attention to one kind of thing to look for.
- In a pointer, the word helps the agent find the material. When the same word is in your prompts, your docs and your code, the agent links them.

Hunt for places to use a leading word, such as three adjectives repeated at three places, or a pointer that spends a sentence on one idea. Assume that each document holds restatements that a leading word can replace, and find them. Examples:

- "fast, deterministic, low-overhead" becomes *tight*, as in a tight loop.
- "a loop you believe in" becomes *red*: the loop goes red on the bug, or it does not. A vague gate becomes a state that the agent can observe.

fstack uses *red* this way in the spec-checks practice and in the verifier's break list.

**Negation** steers by prohibition, and it often fails. A prohibition puts the forbidden behavior in context, and that makes the behavior more likely. The word "not" is weak next to the concept it negates. State the behavior you want, such as "write one-line comments", so that the forbidden behavior never appears. Keep a prohibition only for a hard limit that has no positive form. Even then, pair it with the behavior you want.

## Pruning

- Keep each meaning in a **single source of truth**, so that a change of behavior is an edit in one place. Duplication costs upkeep and tokens, and it makes a meaning look more important than its level. A leading word repeats a word on purpose, never a meaning.
- The **environment** is a source of truth too: `package.json` scripts, config files, the folder layout, `--help` output. A document that repeats it is a **cache**. A cache earns its cost only when the lookup is expensive. Write down what the agent cannot find by looking: an unwritten convention, the reason for a choice, an easy mistake that no config shows. Leave a lookup of one file or one command to the environment, where it stays current.
- Check each line for **relevance**: does it still bear on what the document does? A line loses relevance when it never bore on the task, such as an explanation or a branch that belongs in another file. It also loses relevance when the behavior it describes changes. Without regular pruning, a document collects **sediment**: old lines stay, because an addition feels safe and a removal feels risky.
- Find each **no-op**, sentence by sentence. A no-op is an instruction that the model follows anyway. It costs tokens and changes nothing. The test is whether the sentence changes behavior compared with the default. That depends on the model, not on the reader. When two people disagree about a no-op, they disagree about the default, so run the document to settle it. fstack's `evals/` does that for its `global/CLAUDE.md`. Delete a sentence that fails the test as a whole, rather than trim words from it.
- Apply the no-op test to effort words too. A word that asks only for more effort, such as *be thorough* or *relentless*, is a **booster**, not a leading word. For an agent that already works that hard, it is a no-op. For any other agent, it is an effort signal that no one calibrated, and it can add work that the task does not need. On one Anthropic benchmark, "be extra careful" raised the cost by about 11% ([Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/)). Set the agent's effort level instead, and raise it when the work comes back shallow. A leading word names a behavior or a state, such as *red*, not an amount of effort.
