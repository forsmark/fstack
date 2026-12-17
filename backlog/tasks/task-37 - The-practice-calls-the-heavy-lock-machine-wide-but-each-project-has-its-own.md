---
id: TASK-37
title: The practice calls the heavy lock machine-wide, but each project has its own
status: Done
assignee:
  - '@worker-37'
created_date: '2026-12-16T10:14:30Z'
updated_date: '2026-12-17T08:06:39Z'
labels:
  - practice
dependencies:
  - TASK-31
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The AGENTS.md template of new-project (line 14) and the affected-tests skill (SKILL.md lines 19, 191 and 211) say that heavy jobs wait for one machine-wide lock, and that only one heavy job runs at a time on a machine. heavy-lock.mjs puts the lock at ~/.cache/<name>/heavy.lock, where <name> is the folder name of the main checkout. So the worktrees of one project share a lock, and two projects each hold their own: a full verify in each runs at the same time. HEAVY_LOCK_FILE sets a shared path, but no template sets it. Either the text or the default does not match what the owner wants. The code review of a repo that adopted the practice with update-project found this on 2026-12-13.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 By default, heavy-lock takes one lock for the whole machine, at a path that does not depend on the project, so the heavy jobs of two projects wait for each other.
- [x] #2 HEAVY_LOCK_FILE still sets another path.
- [x] #3 A test runs a job from each of two project folders and shows that the second waits for the first.
- [ ] #4 The AGENTS.md template of new-project and the affected-tests skill match what the code does.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner decision 2026-12-17 (pocket Q51): whole machine, so the code changes to match the text.

AC1: heavy-lock.mjs:87-92 sets the default lock to ${homedir()}/.cache/fstack-heavy-lock/heavy.lock, a path that names the practice and not the project; header heavy-lock.mjs:19-33 says why, and openLock (heavy-lock.mjs:262) makes the folder 700 and file 600 and refuses a folder or file that another user owns or can write, or a link. Tests: heavy-lock.test.mjs:578 (two projects share it), :614 (modes), :673 (four refusals), :489 (unsafeReason, another owner). Template suite in a scratch repo: 235 pass, 0 fail.

AC2: LOCK_FILE = process.env.HEAVY_LOCK_FILE ?? MACHINE_LOCK_FILE (heavy-lock.mjs:92); openLock opens that path as before. heavy-lock.test.mjs:629 runs with HEAVY_LOCK_FILE and a temp HOME: the lock at that path is held while the job runs, and no ~/.cache/fstack-heavy-lock is made. The older suites that set HEAVY_LOCK_FILE (the heavy-lock command, a job that cannot start, a job that a signal ends) still pass.

AC3: heavy-lock.test.mjs:578 'makes a job of a second project wait for the job of the first' copies heavy-lock.mjs into two git repos, project-a and project-b, with HOME at a temp folder, and shows that the second job waits ('another heavy job holds <temp HOME>/.cache/fstack-heavy-lock/heavy.lock') and runs only after the first ended. On the code of main it fails: 'the second job did not wait for the first: it ended with 1. Its stderr: (none)'. On the new code it passes.

AC4, not checked: the task's scope leaves both docs to the TASK-16 worker. They match the code at new-project templates/AGENTS.md:14 ('Heavy jobs wait for one machine-wide lock'), affected-tests SKILL.md:19 ('Only one heavy job runs at a time on a machine', for one user: the lock lives under each user's own ~/.cache), SKILL.md:193 ('The machine-wide lock.') and SKILL.md:213 (the AGENTS.md line). SKILL.md:233 does not match: 'The lock and the records live under `~/.cache/<name>/`, where `<name>` is the folder name of the main checkout.' The lock now lives at ~/.cache/fstack-heavy-lock/heavy.lock; only the records stay under ~/.cache/<name>/. AC4 is met when that line changes.

Checks on the clean tree at 9ec5ffe: template suite copied into scripts/ of a scratch repo, node --test "scripts/**/*.test.mjs": 235 pass, 0 fail (225 on main, 10 new). node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs: 64 pass, 0 fail. node scripts/check-repo.mjs: every rule passes. The update-project audit of a project with the old heavy-lock.mjs reports 'file-heavy-lock.mjs old | scripts/heavy-lock.mjs differs from the template. It is an older or an edited copy.', and 'ok' with the new copy.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
heavy-lock now takes one machine-wide lock by default, at ~/.cache/fstack-heavy-lock/heavy.lock, a path that names the practice and not the project, so the heavy jobs of two projects wait for each other. It makes the folder with mode 700 and the file with mode 600, and refuses, running nothing, a folder or lock file that another user owns or can write, or a link; the header says why. HEAVY_LOCK_FILE still sets another path, opened as before. The verify records stay per project under ~/.cache/<name>/, so CACHE_DIR and projectName() stay. New tests: two projects wait for each other (fails on the old code), the modes, the four refusals, HEAVY_LOCK_FILE, and unsafeReason; every new test points HOME at a suite folder, so no test takes the real lock.

Criterion 4 is left unchecked: affected-tests SKILL.md:233 still says the lock lives under ~/.cache/<name>/, and the TASK-16 worker owns that file.

Follow-up: templates/verify/record.mjs:32 says the records are 'Beside the heavy lock', which is no longer true. heavy-lock.mjs carries no fstack template line, so the audit reports an old copy only as 'differs from the template'. The lock is one per user, not per machine across users; SKILL.md:19 says 'on a machine'.
<!-- SECTION:FINAL_SUMMARY:END -->
