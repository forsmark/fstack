---
id: TASK-39
title: The audit cannot name the version of most affected-tests templates
status: Done
assignee:
  - '@worker-39'
created_date: '2026-12-17T08:58:38Z'
updated_date: '2026-12-20T12:54:44Z'
labels:
  - practice
dependencies:
  - TASK-38
  - TASK-40
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The update-project audit (plugins/fstack/skills/update-project/scripts/audit.mjs, fingerprint()) names a template's version from its 'fstack template <hash>' line. Only verify.mjs, verify/affected.mjs, verify/affected.test.mjs and verify/record.test.mjs carry one. heavy-lock.mjs, verify/protected-configs.mjs, verify/merge-hook.sh, verify/frozen-tests.mjs, verify/record.mjs, verify/reads-across.mjs and their tests do not, so the audit reports an older copy of them only as 'differs from the template. It is an older or an edited copy.' Found by the TASK-37 worker on 2026-12-17.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Each script and test that new-project copies from the affected-tests templates carries an fstack template line that matches its code
- [x] #2 The update-project audit tells an older copy from an edited one by that line, with a test for a shell script and for a JS module
- [x] #3 A test fails when the code of a template changes and its line does not
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Evidence at df3ee83, on a clean tree.

AC1: every template that new-project copies, other than verify/protected-configs.txt and verify/config-approvals.txt (PROJECT_OWNED), carries a line equal to fingerprint() of its own text. New lines: heavy-lock.mjs:50 ed9a032c861a, heavy-lock.test.mjs:3 adacd9bb3b24, verify/frozen-tests.mjs:54 4ecbc242cdc5, verify/frozen-tests.test.mjs:7 1d1cc27a7461, verify/merge-hook.sh:67 a2b572d4cb7e (a # comment), verify/merge-hook.test.mjs:9 d112c2b63287, verify/protected-configs.mjs:70 18d92ee240bd, verify/protected-configs.test.mjs:8 264f689cf251, verify/reads-across.mjs:12 ab58f588680d, verify/record.mjs:21 4bf8ef63e01a. The four layout templates keep their lines. Each edit adds comment lines only: the script that wrote them checked that fingerprint() of each file did not change. The test 'each template that new-project copies names its own fingerprint' (audit.test.mjs:683) lists the templates folder and checks each file.

Shell: audit.mjs:476 isShell() reads a shebang that names a shell. fingerprintIn() reads a # line only in a shell script (SHELL_FINGERPRINT, audit.mjs:535). withoutComments() (audit.mjs:552) drops # comment lines and keeps the shebang; withoutFormatting() drops the indent, trailing space and blank lines of a shell script. Tests audit.test.mjs:725 and :730: a change to a command, a string, a line break or the shebang changes the fingerprint; a change to a # comment line, the fstack line, the indent or blank lines does not.

AC2: templateCheck() (audit.mjs:679-687) for a template outside LAYOUT_TEMPLATES (audit.mjs:665): the same code with other comments says 'has the code of template X, and only its comments differ'; another line or none says 'is an older copy: it follows template Y / has no fstack template line, and the template is X.'; the current line with other code says 'is an edited copy: it names template X, the current one, and its code differs from the template's.' States stay old. Tests: audit.test.mjs:775, one for heavy-lock.mjs (JS module) and one for verify/merge-hook.sh (shell). The layout templates keep their rule.

AC3: in a scratch copy of plugins/, a code change to heavy-lock.mjs (twoHours 2*60*60 -> 3*60*60) failed the test with 'the fstack template line of heavy-lock.mjs, actual ed9a032c861a, expected fa7037a73d89'; a code change to merge-hook.sh (MERGE_HOOK_LOCK_WAIT:-10 -> -20) failed it with actual a2b572d4cb7e, expected f106a9aca813; a comment change to merge-hook.sh passed; a new verify/new-step.sh without a line failed it with 'verify/new-step.sh has no fstack template line. Add one, with db56e642055c.' Reverted: the scratch copy was deleted, and the test passes on the real tree.

Checks on the clean tree at df3ee83: node --test plugins/fstack/skills/update-project/scripts/*.test.mjs: pass 74, fail 0 (70 before). node scripts/check-repo.mjs: every rule passes. Templates copied into scripts/ of a scratch git repo in /tmp, committed, node --test scripts/**/*.test.mjs: pass 313, fail 0; scratch repo deleted.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Every script and test that new-project copies from the affected-tests templates now carries an fstack template line equal to fingerprint() of its code. The two project-owned .txt files carry none. verify/merge-hook.sh carries it as a # comment: the audit reads a script whose shebang names a shell line by line, keeps the shebang as code, and leaves out # comment lines, the indent and blank lines. For a template that the project keeps as it is, the audit still calls any difference old, and now says which case it is: an older copy (another line or none), an edited copy (the current line, other code), or the template's code with other comments. The four layout templates keep their rule. A test lists the templates folder and fails on a template without a line or with a line that does not match its code. Docs: affected-tests SKILL.md and README.md, new-project SKILL.md step 12, update-project SKILL.md (the 'An old file' item).

Checks: audit tests 74 pass, check-repo passes, template suite 313 pass in a scratch repo.

Risks and follow-up: a project whose copies match the old templates byte for byte read ok before; after this change each such copy reads old ('only its comments differ') until update-project takes the new templates, and six of them are protected configs, so the owner approves that merge. The clone's installed merge hook also reads old until the next verify installs the base's new copy. In a shell script, a line of a here-document or of a quoted string that starts with # reads as a comment; merge-hook.sh has none, and the withoutComments() comment says so.
<!-- SECTION:FINAL_SUMMARY:END -->
