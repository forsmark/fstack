# Apply a change

Apply builds what the gate approved. A change can ship with every task ticked and the suite green, and still leave a SHALL sentence untrue. These rules close five ways that happens: a correction that reaches only one task, a verification that checks the wrong thing, a test that cannot go red, a test changed after its red step to match the code, and a test that checks the code rather than the behavior.

Run the `openspec-apply-change` skill. Follow these rules as you work through tasks.md.

## Verify the scenario, not something next to it

A task's verification clause is what gets checked. If it checks a neighboring behavior, the task can be ticked truthfully while the behavior it describes stays unbuilt.

Write each verification against the spec scenario that the task exists to satisfy. Prefer a check of the stored value to a check of a behavior that comes with it.

Example from a bike repair booking app. The scenario says *"the booked mechanic SHALL be stored on the booking"*. The clause "a second lookup of the booking makes no request to the roster" checks caching. A design that caches the mechanic in another table passes it, and the booking still holds no mechanic. The clause "the booking's mechanic field holds the booked mechanic" checks the scenario.

No check compares a verification with its scenario. That one is your judgement.

## See each test go red first

A test goes **red** when it runs and fails. A test that never went red may check nothing, and a test written after its code tends to describe the code, not the scenario. So build each scenario that gets a test in the coverage map in this order:

1. Write its test, or change the test that its entry names. Run it alone, with the command that the project names for one test. When an earlier red step on this branch froze the lines you would change, that change needs the owner's approval, as below. A red step must add or change a line of each test file it names: one that only deletes lines freezes nothing, and the check fails on it.
2. See the test go red on the assertion that checks the scenario's THEN. For new code, first add the function, the route or the page with a body that does nothing, so the test runs as far as that assertion. A red on a missing module, a missing export or a compile error says nothing about the scenario.
3. Commit the test with that stub code. Format the test first. Name each test file of the step in a `Red-step:` trailer, one line for each file, with its path from the root. git reads trailers only from the last paragraph of the message, so put the `Red-step:` lines in that paragraph, in one block with any other trailers, with no blank line between them:

   ```
   Red: a booked slot leaves the free list

   Red-step: src/booking/slots.test.ts
   Co-Authored-By: ...
   ```

   Check the commit: `git log -1 --format='%(trailers:key=Red-step,valueonly)'` must print each path. This commit **freezes** the test: the lines that it added or changed in each file that a trailer names.
4. Build the code until the test passes. Change the code, not the test.

When the test passes at step 2, it checks something other than the scenario, or the behavior exists already. Find out which before you build. A scenario that gets a `none` entry has no test to go red, and no red step to commit.

After the red step, a commit may add lines to a frozen file, such as the tests of a later scenario, but it changes or removes no frozen line. One change of a frozen line counts as none: an import on one line that grows to name more from the same module, as when a lint fix merges a later import into it. When a frozen test is wrong, stop and ask the reviewer, with the test and the reason. Any other change of a frozen line, the reformat of one included, needs the owner's approval. Once a commit holds the approved version, it is the file's new base, and later tests added to the file need no approval again.

The project's affected verify fails when the branch changes or removes a frozen line without that approval, and its list names each frozen test with the commit that froze it. The `fstack:affected-tests` skill sets that check up and says how the owner approves a change.

## Test the behavior, one scenario at a time

A test that went red once can still check the code against itself, or check behavior that nobody asked for. Three habits cause that:

- A **tautological test** computes its expected value the way the code does, such as `expect(invoiceTotal(parts)).toBe(parts.reduce((sum, p) => sum + p.price, 0))`. It passes by construction. Take the expected value from a source outside the code: a value you worked out by hand, an example in the scenario, or the spec. Write `expect(invoiceTotal([{ price: 120 }, { price: 35 }])).toBe(155)`.
- A **test tied to the implementation** mocks the project's own modules, calls a private function, counts calls, or reads the database past the interface that returns the value. It goes red when a refactor keeps the behavior, and it can stay green when the behavior breaks. Test through the interface that the scenario names. A check of a stored value, which the section "Verify the scenario, not something next to it" prefers, reads the value back through that interface, such as the mechanic field of the booking that a lookup returns.
- **All tests first** writes the tests of many scenarios before any of their code. Those tests check imagined behavior, and they fix the shape of each test before the code teaches you anything. Build one scenario at a time: its test, its red, its code. Then start the next scenario.

Mock only at the edges of the system: external APIs, time, randomness, and sometimes the database or the file system. Use the project's own modules as they are.

## A changed design decision is a stop

The reviewer approved `design.md` at the gate. A design rewritten in place leaves the archive without what was approved. So when a decision in `design.md` cannot hold:

1. Leave the text of `design.md` as it is.
2. Add the change at the end of `design.md`, under `## Changed during apply`, as a heading `### <date>: <the decision that changed>`, with the reason.
3. Commit. When the project merges through pull requests, push too. Then stop, and report the change to the reviewer.

The reviewer takes the change to the person who made the decision, when it touches one. Otherwise the reviewer answers, and you go on.

## Propagate a correction to the tasks it invalidates

A design decision that changes during apply usually invalidates more than the task that found it. When you correct a design:

1. Read the remaining tasks again against the spec, not against each other.
2. Change each task that depends on the old design.
3. In the note of the task that found it, name the other tasks the correction touched.

A correction recorded in one place and applied in one place is how a task list drifts from what is built.

Example from the bike repair booking app. Task 2.1 finds that a slot cannot hang off the mechanic, because an unassigned booking has no mechanic. Task 3.2 still says "store the slot on the mechanic". Unless 3.2 changes too, it builds the design that 2.1 abandoned.

## A rule reworded after the gate

Proposal.md lists, under `## Claims checked`, the claims each requirement was read against. When you reword a requirement after the gate, read it again against the claims it names there. Where the new wording changes a rule, run `spec-checks claims <change>` again and update the section.

## Before you tick the last task

Walk the change's delta specs. For each scenario, name the task that verifies it. A scenario with no such task is unbuilt or untested. Find out which before the archive, because the archive moves the delta out of `openspec/changes/` and the question gets much harder to ask.

Each scenario also needs a test or a reason in the coverage map. See [scenario-coverage.md](scenario-coverage.md).

Done when every task is ticked, every scenario of the delta specs names its task, and every scenario has an entry in the coverage map.

## The verifier sees the tests go red

Your own red step has no witness. A verifier that did not write the tests breaks the code and sees them go red. The session that gives the work to a verifier, such as the `fstack:verifier` agent, commits the work first and gives the verifier:

- **The criteria**: each scenario of the change's delta specs, with its steps as the spec writes them, and each acceptance criterion of the task that carries the change. After the archive, the delta specs are in the change's folder under `openspec/changes/archive/`.
- **The break list**: each scenario that the change adds or changes and that has a test entry in the coverage map, with that test and the commit that froze it. A scenario counts as added or changed when the main spec at the base has no scenario of that name under that requirement, or gives it other steps. A scenario that a MODIFIED requirement only repeats stays off the list. `git log --format='%h %s%n%(trailers:key=Red-step,valueonly)' <base>..<branch>` lists each red step with the test files it froze.

When a code review runs beside the verifier, give it the branch as its target, because the commit leaves no diff in the tree.

For each scenario on the break list, the verifier checks out the commit that froze its test in a throwaway worktree, runs the test alone, and sees it go red on its assertion. A test with no such commit, or one that does not go red there, fails its criterion: nothing shows that it went red before its code.

Then the verifier changes the code at the branch in a throwaway worktree, so that the scenario no longer holds for the input its test uses. The test must go red on its assertion. A test that stays green does not check its scenario, and its criterion fails. Fix the test, so that it goes red on the break and passes on the code. That fix changes a frozen test, so it needs the owner's approval.

An agent that another session started gives no work to a verifier. It names the change in its report, and the session that started it gives the verifier the criteria and the break list.

A session that archives and merges the change itself gives the verifier the work once, after the archive.

Done when the verifier saw each test on the break list go red at the commit that froze it, and on the break. For an agent that another session started, done when its report names the change.
