---
id: TASK-4
title: The vendored spec-checks CLI writes NUL as a four-digit escape
status: Done
assignee:
  - '@worker-4'
created_date: '2026-12-04T17:42:55Z'
updated_date: '2026-12-04T17:46:56Z'
labels:
  - spec-checks
dependencies: []
ordinal: 4000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The new-project template of AGENTS.md has the rule "Write an invisible or look-alike character in code as a braced escape, such as `'\u{2028}'`, and in a regex with the `u` flag", because the tool call that writes a file can turn a four-digit escape into the raw character. spec-checks 0.3.1 writes `\u0000` in `lib/view/server.mjs` (line 178) and in `lib/view/markdown.mjs` (lines 13, 21, 29, 35 and 45). `spec-checks vendor` copies these files into `tools/spec-checks/` of each repo under the practice, so each such repo holds code that breaks the rule of its own AGENTS.md. A code review of such a repo reported it.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Each file that `spec-checks vendor` copies meets the rule on invisible characters of the new-project AGENTS.md template, or that rule names the vendored CLI as an exception
- [x] #2 The spec-checks tests pass
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: fixed in the code, no exception to the rule. markdown.mjs (13, 21, 29, 35, 45) and server.mjs (178) now write NUL as \u{0}, with the u flag on the two regexes. The sweep of bin/ and lib/ also found raw look-alikes in lib/plans/repeated.mjs regexes (en dash at 24, em dash at 24 and 108, curly quotes at 44); they are now \u{2013}, \u{2014}, \u{201C}, \u{201D} with the u flag. New test 'copies no file that writes an invisible or look-alike character other than as a braced escape' in test/checks-vendor.test.mjs runs vendor and scans the copy for \uXXXX/\xXX escapes and raw invisible or look-alike characters. With lib/ reverted it fails and lists exactly those 9 lines; with the fix it passes. A second test proves the scan finds each kind. grep -P for raw control characters in plugins/spec-checks finds none. spec-checks is 0.3.2.

AC2: cd plugins/spec-checks && pnpm test on the clean tree at the code commit: 304 tests, 304 pass, 0 fail.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The files that spec-checks vendor copies (bin/, lib/) now write invisible and look-alike characters as braced escapes, regexes with the u flag, as the new-project AGENTS.md template asks. NUL in lib/view/markdown.mjs and lib/view/server.mjs is \u{0}; the raw dashes and curly quotes in lib/plans/repeated.mjs regexes are braced escapes too. A vendor test scans the vendored copy, so a later edit that brings a four-digit escape or a raw invisible or look-alike character back fails the suite. spec-checks is 0.3.2. Tests: 304 pass. Left as is: visible typographic characters such as the separators › and ⇄, → and … in comments and messages, which the scan does not count as look-alikes. Follow-up: projects that vendored 0.3.1 carry the old code until they run spec-checks vendor again.
<!-- SECTION:FINAL_SUMMARY:END -->
