---
name: diagnose
description: Diagnosis loop for hard bugs and performance regressions. Build a tight loop that goes red on the bug before you guess at a cause. Use when asked to diagnose or debug, and when something is broken, throws, fails or is slow and the cause is not clear.
---

# Diagnose

A discipline for hard bugs, in six phases. Skip a phase only when you state why.

Before you read the code, read `GLOSSARY.md` and the specs of the area, when the project has them. They give the names of the modules and the rules the code must keep.

## Terms

- A **loop** is one command that runs the bug's code path and checks for the user's symptom, such as a test, a script or a `curl` call.
- A loop goes **red** when it shows the symptom, and **green** when it does not.
- A loop is **tight** when it is fast, gives the same verdict on every run, and checks the exact symptom.

## Redact

This skill shows commands, output and captured data. Write `<REDACTED>` in place of each secret first. Build each loop on environment variables, so that a credential stays in the environment and out of what you show. Captured requests carry auth headers, so quote only the lines that carry the signal.

When the redacted output is not enough to diagnose the bug, say so, and ask the user.

## 1. Build a loop

This phase is the skill. With a tight loop that goes red on this bug, you will find the cause: bisection, hypotheses and instrumentation all run on the loop. Without one, reading the code does not find the cause. Spend most of your effort here. Be aggressive and creative, and refuse to give up.

Ways to build a loop, in about this order:

1. A **failing test** at whatever level reaches the bug: unit, integration or end to end.
2. A **`curl` or HTTP script** against a running dev server.
3. A **CLI call** with a fixture input, with its output compared to a known-good copy.
4. A **headless browser script**, such as Playwright, that drives the UI and checks the DOM, the console or the network.
5. A **replay of a captured trace**. Save a real request, payload or event log to disk, and run it through the code path alone.
6. A **throwaway program** that starts a small part of the system, such as one service with stubbed dependencies, and runs the bug's code path with one call.
7. A **fuzz loop**. When the output is only sometimes wrong, run 1000 random inputs and look for the failure.
8. A **bisection script**. When the bug appeared between two known states, such as two commits, two datasets or two versions, script "start at state X, check" so that `git bisect run` can run it.
9. A **differential loop**. Run the same input through the old and the new version, or through two configs, and compare the output.
10. A **script for a person**, as the last choice. When only a person can do a step, such as a click, copy `${CLAUDE_SKILL_DIR}/scripts/hitl-loop.template.sh` to the session's scratchpad and edit its steps. Ask the user to run it in a terminal and paste back the lines under `--- Captured ---`.

### Make the loop tight

When you have a loop, make it tight:

- Make it faster: cache the setup, skip unrelated startup, narrow the test scope.
- Make the signal sharper: check the exact symptom, not "it did not crash".
- Make it give the same verdict on each run: pin the time, seed the random generator, isolate the file system, stub the network.

A loop that takes 30 seconds and fails at random is barely better than no loop. A loop that takes 2 seconds and gives the same verdict each time is tight.

### A bug that comes and goes

For a bug that shows only sometimes, the goal is a higher reproduction rate, not one clean repro. Run the trigger 100 times, run in parallel, add load, narrow timing windows, add sleeps. A bug that shows on half the runs can be debugged. A bug that shows on 1 run in 100 cannot, so raise the rate until it can.

### When you cannot build a loop

Stop, and say so. List what you tried. Ask the user for one of these:

- access to an environment that shows the bug,
- a redacted capture, such as a HAR file, a log dump, a core dump or a screen recording with times,
- permission to add temporary instrumentation in production.

Form no hypothesis until a loop exists.

Done when you can name one command that you ran at least once, with its invocation and its redacted output shown, and the command is:

- [ ] **Red-capable**: it runs the bug's code path and checks the user's exact symptom, so it goes red on this bug and green once the bug is fixed.
- [ ] **Deterministic**: it gives the same verdict on each run. For a bug that comes and goes, it has a pinned and high reproduction rate.
- [ ] **Fast**: it takes seconds, not minutes.
- [ ] **Unattended**: you can run it alone, with a person in it only through the script for a person.

When you notice that you read code to build a theory before this command exists, stop, and go back to the loop. A hypothesis without a loop is the failure this skill prevents.

## 2. Reproduce and minimise

Run the loop, and see it go red. Check each item:

- [ ] The loop shows the failure that the user described, not a different failure close to it.
- [ ] The failure repeats across runs. For a bug that comes and goes, it repeats at a rate high enough to debug.
- [ ] You captured the exact symptom, such as the error message, the wrong output or the slow time, so that the later phases can check the fix against it.

Then shrink the repro to the smallest case that still goes red. Remove inputs, callers, config, data and steps one at a time, and run the loop after each cut. A minimal repro leaves fewer parts to suspect in phase 3, and it becomes the regression test in phase 5.

Done when each check above holds, and each remaining part of the repro is required: removing any one of them turns the loop green.

## 3. Hypothesise

Write 3 to 5 ranked hypotheses before you test any of them. One hypothesis anchors on the first idea that fits.

Each hypothesis states the prediction that would prove it wrong:

> If <X> is the cause, then <changing Y> makes the bug go away, or <changing Z> makes it worse.

A hypothesis with no such prediction is a guess. Sharpen it or drop it.

Give the ranked list to the user as a question that does not block, and test in your order meanwhile. The user often knows the domain well enough to change the order at once, such as "we just deployed a change to number 3", or knows a hypothesis that was already ruled out.

Done when each hypothesis has its prediction, and the user has the list.

## 4. Instrument

Each probe tests one prediction from phase 3. Change one variable at a time.

Use the tools in this order:

1. A debugger or a REPL, when the environment has one. One breakpoint shows more than ten logs.
2. Logs at the boundaries that tell the hypotheses apart.

Add only the logs that a prediction needs, never "log everything and grep".

Tag each debug log with one unique prefix, such as `[DEBUG-a4f2]`. Then one `grep` for the prefix finds every log to remove at the end.

For a performance regression, logs usually mislead. Measure a baseline first, with a timing script, `performance.now()`, a profiler or a query plan. Then bisect. Measure first, and fix second.

When the probes rule out every hypothesis, go back to phase 3 with what they showed, and write new ones.

Done when a probe confirmed one hypothesis and ruled out the others it can tell apart.

## 5. Fix and add a regression test

Write the regression test before the fix, but only at a correct seam. A **seam** is the place where a test calls the code, such as a function, a route or a page. A seam is correct when the test there runs the bug the way it happens at the call site. When the only seam is too shallow, such as a test with one caller for a bug that needs two, a test there gives false confidence.

When no correct seam exists, that is a finding. Write it down: the design of the code prevents a test that holds this bug. Report it.

When a correct seam exists:

1. Turn the minimal repro into a failing test at that seam.
2. See it go red. When you forced the red by a change to the code or to a fixture, compare against an untouched copy with `diff` to prove that the change took effect.
3. Fix the bug.
4. See the test go green.
5. Run the loop of phase 1 again, on the original case, not the minimal one.

When a verifier checks the fix, give it the loop of phase 1 and the user's symptom as criteria, and the regression test on its break list.

Done when the regression test passes and the loop of phase 1 is green, or the missing seam is written down.

## 6. Clean up

Done when each item holds:

- [ ] The original repro no longer shows the bug: the loop of phase 1 is green.
- [ ] The regression test passes, or the report says why no correct seam exists.
- [ ] A `grep` for the debug prefix finds no log.
- [ ] Each throwaway program and script is deleted.
- [ ] The commit message states the hypothesis that proved true, so that the next person who debugs this code learns it.
