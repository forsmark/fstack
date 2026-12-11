---
name: grill
description: Grill the user relentlessly about a plan, a decision or an idea, one round of questions at a time, until no decision is left open. Use when the user asks to be grilled, or to stress-test a plan.
---

# Grill

Interview the user relentlessly, until you both understand the plan the same way. Map the plan as a **design tree**: each decision branches into the decisions that depend on it.

The user started the interview and waits for each round, so ask each round in the chat.

## Rounds

Work the tree in **rounds**. The **frontier** is each decision whose prerequisites are settled: the questions you can ask now, without a guess at answers you have not heard. Ask the whole frontier in one round. Number each question, and give your recommended answer. Then wait for the user's answers.

Write each question in this form:

```
**Q1. <title>**
<the question, in one or more paragraphs, with the choices when there are some>

Recommended: <your answer>
```

Word each question so that "yes" accepts your recommended answer.

A question whose answer depends on another question of the same round goes in a later round.

Each round of answers settles decisions, and that opens the questions that depended on them. Compute the frontier again, and ask the next round.

## Facts and decisions

Finding facts is your job, never the user's. When a question needs a fact from the environment, such as the code, a file or a tool, have a subagent find it, such as `fstack:reader`. Look up each fact that you can, and ask the user only for decisions.

A lookup that still runs is a prerequisite that is not settled. Only the questions that depend on it wait. Ask the rest of the frontier now.

The decisions are the user's. Put each one to the user, and wait.

Done when the frontier is empty: you visited each branch of the tree, and you assumed nothing without saying so. Act on the plan only after the user confirms that you both understand it the same way.
