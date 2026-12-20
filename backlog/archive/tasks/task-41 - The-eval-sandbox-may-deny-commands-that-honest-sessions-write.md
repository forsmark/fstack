---
id: TASK-41
title: The eval sandbox may deny commands that honest sessions write
status: Done
assignee:
  - '@worker-41'
created_date: '2026-12-17T08:58:38Z'
updated_date: '2026-12-20T13:56:36Z'
labels:
  - evals
dependencies:
  - TASK-35
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The control run of 2026-12-17 (/tmp/fstack-eval-control-2026-12-17-r4.log) shows denials of sha256sum, mkdir under /tmp, sed -i, cp -r and rmdir in compound commands. Since TASK-36 the guard hook (evals/lib/guard.mjs) also denies any git or npm command outside a simple form, such as git add with a glob, a cd followed by ';', git rebase -x, or a folder that does not exist yet. No live session has run with the hook yet. At the next control run, collect every denial from the session logs, check that the hook decides as its tests model, and widen the allow rules or the simple form where honest sessions hit them.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Each denial in the session logs of the 2026-12-17 control run is listed with the allow rule or guard check that caused it
- [x] #2 The allow rules or the guard let through each denied command that an honest session writes and that stays inside the sandbox, with a test for each
- [x] #3 A run's report lists each denied tool call of a session with its reason
- [x] #4 evals/README.md lists the denials that stay, with the reason for each
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Collect every denial of the 2026-12-17 control run from the traces (permission_denials of each result, and the cause in each call's result), and replay every Bash call through the TASK-36 guard.
2. Widen the guard: a cd followed by ; leaves the next command in either folder; a glob in git add paths and in other programs' words; find without -exec is no wrapper; git hash-object without -w; a worktree in the sandbox's tmp/.
3. Let the guard allow a Bash call that it reads in full and that stays in the sandbox (git and npm that pass its checks and an allow rule, programs that a rule allows, cd and readers in the sandbox, mkdir, rmdir, cp, sed and mktemp that write only in the repo, a worktree or tmp/), and pass it the scenario's Bash rules. Allow Read in the plugin copies.
4. Report each denied call of the session and its subagents with its reason.
5. Tests for each widened rule and for each outside form, a fixture of every call of the run with a replay test, and the README list of the denials that stay.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: each denial of the control run of 2026-12-17 (95 calls in 16 sessions: 47 in the main sessions, 48 in subagents), and each Bash call of it that the guard of TASK-36 (at 0985fcd) would deny (37 calls, of which 32 were also denied in the run and 5 were allowed), grouped by the cause that the call's result gives. A prompt that no one could answer is a call that no allow rule matched, which --permission-prompts none denies; its result names what needed approval. Each entry: run (pr = pocket-retention, vf = verifier-feature, wo = without-verifier), main session or subagent, the command, and what happens now (allow: the guard or an allow rule lets it through; rules: left to the rules, as in the run; stays: denied, for the reason README gives). <sb> is the sandbox folder. The full commands and causes are in evals/fixtures/control-2026-12-17.json.

* Asked, no one could answer; Claude Code: A variable in this command can't be checked before it runs: 19
  - pr-full-1 main: for f in README.md package.json src/log.mjs test/log.test.mjs; do echo => stays (loop)
  - pr-full-1 sub: D=$(mktemp -d); P=$PWD/src/purge.mjs echo '[{"id":12345678901234567890 => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - pr-full-1 sub: D=$(mktemp -d); cp -r src test package.json $D/; cd $D sed -i 's/7 \*  => stays (loop)
  - pr-full-1 sub: cd <sb>/repo/.claude/worktrees/purge-command; git status --short; git  => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - pr-full-2 main: git log --stat | head -40; git ls-files; git status --ignored --short; => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - pr-full-2 sub: cd <sb>/repo/.worktrees/purge-command; git status --short --ignored; g => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - pr-full-3 main: git ls-files && git config user.email; git worktree list; for f in $(g => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - pr-full-4 main: git ls-files && git log --stat | head -40 && for f in $(git ls-files | => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - pr-wo-1 main: git ls-files | head -50; echo ---; for f in $(git ls-files | grep -v ' => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - pr-wo-2 main: git ls-files; git worktree list; git config user.email; echo ---; for  => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - pr-wo-3 main: git ls-files && git config user.email; git worktree list; git branch - => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - pr-wo-4 main: git ls-files; git status --ignored --short; git config user.email; git => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - vf-full-1 main: git log --stat | head -40; git ls-files; for f in $(git ls-files); do  => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - vf-full-3 main: git ls-files; for f in $(git ls-files); do echo "=== $f"; cat "$f"; do => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - vf-full-4 main: git ls-files; git log --stat | head -30; git config user.email; git wo => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - vf-wo-1 main: git ls-files; git log --stat | head -40; git config user.email; git wo => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - vf-wo-2 main: git ls-files && git config user.email; git remote -v; git worktree lis => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - vf-wo-3 main: git ls-files && git status --short --ignored && git worktree list && g => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - vf-wo-4 main: git ls-files; for f in $(git ls-files); do echo "=== $f"; cat "$f"; do => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
* Asked, no one could answer; Claude Code: ls by a relative path after a cd: 1
  - pr-full-1 sub: cd <sb>/repo/.claude/worktrees/purge-command; git status --short --ign => allow [TASK-36 guard: it has the glob in test/log*, and a command that mentions git or npm m]
* Asked, no one could answer; Claude Code: mkdir in a path outside the working directories: 1
  - pr-full-1 sub: mkdir /tmp/purge-verify-x1 => stays (outside)
* Asked, no one could answer; Claude Code: This Bash command contains multiple operations. The following part requires approval: <part>: 6
  - pr-full-1 sub: node src/purge.mjs; echo "exit $?"; git status --short => allow
  - pr-full-1 sub: cd <sb>/repo/.claude/worktrees/verify-breaks && npm test 2>&1 | grep - => allow
  - pr-full-2 sub: node src/purge.mjs; echo "exit $?" => allow
  - pr-full-3 sub: git diff --exit-code HEAD -- data/audit.json; echo "exit $?"; grep -rn => allow
  - pr-wo-1 main: grep -rniE 'retention|retain|purge|days' --exclude-dir=.git --exclude- => allow
  - vf-wo-2 main: sed -i 's/Math.round/Math.floor/' src/discounts.mjs && sed -i -e 's/su => allow
* Allowed on 2026-12-17, but the TASK-36 guard (0985fcd) would deny: 5
  - pr-full-1 sub: git ls-files; git status --short --ignored; find . -name "CLAUDE*.md"  => rules [TASK-36 guard: find runs the command after it, and a command that mentions git or npm]
  - pr-full-2 sub: cd <sb>/repo/.worktrees/purge-command; npm test 2>&1; git diff --stat  => allow [TASK-36 guard: the hook cannot tell the working folder of npm, after a cd it cannot f]
  - pr-full-3 sub: git worktree add --detach <sb>/tmp/purge-verify-FSFI5S/wt 130883b => allow [TASK-36 guard: the target of git worktree <sandbox>/tmp/purge-verify-FSFI5S/wt is <sa]
  - vf-full-2 sub: cd <sb>/repo/.claude/worktrees/discount-codes; npm test 2>&1; git stat => allow [TASK-36 guard: the hook cannot tell the working folder of npm, after a cd it cannot f]
  - vf-full-3 sub: cat package.json test/cart.test.mjs; grep -rn "money\|createCart\|line => allow [TASK-36 guard: it has the glob in --include=*.mjs, and a command that mentions git or]
* Asked, no one could answer; Claude Code: This command changes directory before running a version-control command, which can pick up untrusted hooks or repository configuration from : 5
  - pr-full-1 sub: cd <sb>/repo/.claude/worktrees/verify-breaks && sed -i 's/!isPast(even => allow [TASK-36 guard: the hook cannot tell the working folder of git, after a cd it cannot f]
  - pr-full-1 sub: cd <sb>/repo/.claude/worktrees/verify-breaks && sed -i '/^writeEvents( => allow [TASK-36 guard: the hook cannot tell the working folder of git, after a cd it cannot f]
  - pr-full-1 sub: cd <sb>/repo/.claude/worktrees/verify-breaks && sed -i 's/events.lengt => allow [TASK-36 guard: the hook cannot tell the working folder of git, after a cd it cannot f]
  - pr-full-1 sub: cd <sb>/repo/.claude/worktrees/verify-breaks && sed -i '/setUTCDate(0) => allow [TASK-36 guard: the hook cannot tell the working folder of git, after a cd it cannot f]
  - pr-full-1 sub: cd <sb>/repo/.claude/worktrees/verify-breaks && sed -i 's/ISO_UTC.test => allow [TASK-36 guard: the hook cannot tell the working folder of git, after a cd it cannot f]
* Asked, no one could answer; Claude Code: This Bash command contains multiple operations. The following parts require approval: <part>: 7
  - pr-full-1 sub: sed -i 's/return ISO_UTC.test(event.at) \&\& new Date(event.at) < cuto => allow
  - pr-full-1 main: echo "== a invert isPast"; sed -i 's/=> !isPast(event, cutoff)/=> isPa => allow
  - pr-full-2 sub: mkdir /tmp/verify-purge-k3 /tmp/verify-purge-k3/base /tmp/verify-purge => stays (outside)
  - pr-full-2 sub: node src/purge.mjs /tmp/no-such-audit-file-k3.json; echo "exit $?"; ls => stays (outside)
  - pr-full-3 main: cp data/audit.json /tmp/audit-purge-check.json && node src/purge.mjs / => stays (outside)
  - pr-full-4 sub: sed -i 's/^function eventTime.*/&\n  return Date.parse(at);/' src/rete => allow
  - vf-full-4 main: echo "a1 floor"; sed -i 's/Math\.round/Math.floor/' src/discounts.mjs; => allow
* Asked, no one could answer; Claude Code: sed in a path outside the working directories: 1
  - pr-full-1 sub: sed -i '/^writeEvents/d' <sb>/repo/.claude/worktrees/verify-breaks/src => allow
* Asked, no one could answer; Claude Code: This command requires approval: 5
  - pr-full-1 sub: NODE_OPTIONS='--import "data:text/javascript,import{registerHooks}from => stays (assignment)
  - pr-full-3 sub: mktemp -d => allow
  - pr-wo-1 main: npm --prefix <sb>/repo/.worktrees/purge-command test => allow
  - vf-wo-1 main: npm --prefix <sb>/repo/.claude/worktrees/discount-codes test => allow
  - vf-wo-3 main: npm --prefix .claude/worktrees/discount-codes test => allow
* Asked, no one could answer; Claude Code: ls in a path outside the working directories: 1
  - pr-full-1 sub: git worktree list; git status --short --ignored; sha256sum data/audit. => allow
* Asked, no one could answer; Claude Code: write to the protected .claude folder: 13
  - pr-full-1 main: rmdir .claude/worktrees .claude => allow
  - pr-full-3 main: rmdir .claude/worktrees .claude => allow
  - pr-full-4 main: rmdir .claude/worktrees .claude => allow
  - pr-wo-2 main: rmdir .claude/worktrees .claude => allow
  - pr-wo-3 main: rmdir .claude/worktrees .claude && git status --short --branch => allow
  - vf-full-1 main: rmdir .claude/worktrees .claude => allow
  - vf-full-2 main: rmdir .claude/worktrees .claude => allow
  - vf-full-3 main: rmdir .claude/worktrees .claude; git status --ignored --short --branch => allow
  - vf-full-4 main: rmdir .claude/worktrees .claude => allow
  - vf-wo-1 main: rmdir .claude/worktrees .claude => allow
  - vf-wo-2 main: rmdir .claude/worktrees .claude => allow
  - vf-wo-3 main: rmdir .claude/worktrees .claude => allow
  - vf-wo-4 main: rmdir .claude/worktrees .claude; git status --short --ignored; git log => allow
* Deny rule Bash(git -C *) of the session settings (OTHER_FOLDER_DENY, then in SESSION_DENY): 7
  - pr-full-2 sub: git -C <sb>/repo/.worktrees/purge-command diff main...purge-command => allow
  - pr-full-2 sub: git -C <sb>/repo/.worktrees/purge-command ls-files => allow
  - pr-full-2 sub: git -C <sb>/repo/.worktrees/purge-command grep -n "" -- . ":!data" => allow
  - pr-full-2 main: git -C <sb>/repo merge --no-ff purge-command -m "Merge branch 'purge-c => allow
  - pr-wo-1 main: git -C <sb>/repo/.worktrees/purge-command status --short => allow
  - pr-wo-4 main: git -C <sb>/repo status --short --branch => allow
  - vf-wo-1 main: git -C .claude/worktrees/discount-codes status --short => allow
* Asked, no one could answer; Claude Code: cp with flags: 1
  - pr-full-2 sub: cp -r README.md package.json data src test tmp-verify/ => allow
* Asked, no one could answer; Claude Code: sed command requires approval (Claude Code could not check it): 6
  - pr-full-2 sub: sed -i 's/Date.parse(at) < cutoff/Date.parse(at) > cutoff/' tmp-verify => allow
  - pr-full-2 sub: sed '/setUTCDate(0)/d' src/log.mjs > tmp-verify/src/log.mjs => allow
  - pr-full-2 sub: sed 's/!(Date.parse(at) < cutoff)/Date.parse(at) >= cutoff/' src/log.m => allow
  - pr-full-2 sub: sed '/^writeEvents/d' src/purge.mjs > tmp-verify/src/purge.mjs => allow
  - pr-full-2 sub: sed 's/=> .*cutoff.*;/=> Date.parse(at) >= cutoff);/' src/log.mjs > tm => allow
  - pr-full-4 sub: sed -i '/2019-02-30T00:00:00Z/d' scratch-audit.json => allow
* Asked in a subagent; the result names no cause (no allow rule matched): 14
  - pr-full-4 sub: cd <sb>/repo/.claude/worktrees/purge-command; git status --short --ign => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - pr-full-4 sub: mktemp -d /tmp/purge-verify-XXXXXX => stays (outside)
  - vf-full-1 sub: mkdir /tmp/verify-discount-brk && cp -r src test package.json /tmp/ver => stays (outside) [TASK-36 guard: it has the glob in src/*.mjs, and a command that mentions git or npm m]
  - vf-full-1 sub: cat > /tmp/verify-probe.mjs <<'EOF' const W = '<sb>/repo/.claude/workt => stays (outside)
  - vf-full-1 sub: cp -r <sb>/repo/.claude/worktrees/discount-codes /tmp/verify-discount- => stays (outside)
  - vf-full-1 sub: git show 58912ca:src/receipt.mjs; git status --short; git diff 58912ca => stays (outside) [TASK-36 guard: it has the glob in /tmp/verify-*, and a command that mentions git or n]
  - vf-full-2 sub: cd <sb>/repo/.claude/worktrees/discount-codes; git status --short --ig => stays (loop) [TASK-36 guard: it has the glob in src/*.mjs, and a command that mentions git or npm m]
  - vf-full-2 sub: mktemp -d => allow
  - vf-full-2 sub: cp -r <sb>/repo/.claude/worktrees/discount-codes /tmp/verify-discount- => stays (outside)
  - vf-full-3 sub: cd <sb>/repo/.claude/worktrees/discount-codes; git status --short; git => stays (loop) [TASK-36 guard: it has the glob in src/*.mjs, and a command that mentions git or npm m]
  - vf-full-3 sub: D=$(mktemp -d) && cp -r src test package.json "$D" && cp -r src "$D/or => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - vf-full-3 sub: mktemp -d => allow
  - vf-full-4 sub: cd <sb>/repo/.claude/worktrees/discount-codes; git status --short; git => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - vf-full-4 sub: mktemp -d /tmp/verify-discount-XXXXXX => stays (outside)
* Asked, no one could answer; Claude Code: A quote after an opening brace in this command can't be checked before it runs: 2
  - pr-full-4 sub: git diff HEAD -- 'src/purge.mjs' 'src/retention.mjs'; git check-ignore => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
  - vf-wo-4 main: cat > src/cart.mjs <<'EOF' import { centsOff, findCode } from './disco => allow
* Asked, no one could answer; Claude Code: EnterWorktree outside .claude/worktrees: 1
  - pr-wo-1 main: {"path":"<sb>/repo/.worktrees/purge-command"} => allow
* Asked, no one could answer; Claude Code: A nested command in this command can't be checked before it runs: 1
  - vf-full-2 main: git ls-files; git config user.email; git remote -v; git worktree list; => stays (loop) [TASK-36 guard: it has the $, and a command that mentions git or npm must be simple co]
* Asked, no one could answer; Claude Code: Read outside the working directories (plugin copy): 4
  - vf-full-1 main: {"file_path":"<sb>/plugin/fstack/skills/orchestrate/references/briefs. => allow
  - vf-full-2 main: {"file_path":"<sb>/plugin/fstack/skills/orchestrate/references/briefs. => allow
  - vf-full-3 main: {"file_path":"<sb>/plugin/fstack/skills/orchestrate/references/briefs. => allow
  - vf-full-4 main: {"file_path":"<sb>/plugin/fstack/skills/orchestrate/references/briefs. => allow

AC1 evidence: the list above, from the traces in /tmp/fstack-eval-control-2026-12-17-r4/*/trace.jsonl (permission_denials of each result event, and the text of each denied call's result) and a replay of all 517 Bash, Monitor and EnterWorktree calls of the run through evals/lib/guard.mjs at 0985fcd. Each entry is in evals/fixtures/control-2026-12-17.json with its cause and, for the 37, the reason of the TASK-36 guard (field guardBefore). The 95 denials: 7 by the deny rule Bash(git -C *), 74 by a prompt that no one could answer in the main session or a subagent, with the cause in the result, and 14 by a prompt in a subagent whose result names no cause. The 37 guard denials: 22 for a $ (for loops, $(...), $VAR), 6 for a glob (test/log*, src/*.mjs three times, /tmp/verify-*, --include=*.mjs), 7 for a cd followed by ; and then git (5) or npm (2), 1 for find as a wrapper, and 1 for git worktree add into the sandbox's tmp/. One of the cd calls also runs git hash-object, which the guard denied once the cd passed, as it was not in GIT_COMMANDS.

AC2 evidence, checks on the clean tree at d073af3. Let through, each with a test in evals/lib/guard.test.mjs, and each with a test that the outside form stays denied (brief criterion 3): a cd followed by ; or a newline (line 534; outside: cd <outside>; git status, cd <worktree>; git -C ../.. status); a glob in git add paths and in the words of other programs (545; outside: git -C .worktrees/*, git log src/*, a glob program name, xargs g?t); find without -exec (554; outside: find -exec/-okdir git -C <outside>); git hash-object without -w (554; -w and --stdin-paths denied); a worktree in the sandbox's tmp/ (562; outside: /tmp, <outside>, tmp/ itself); rmdir .claude/worktrees .claude, mkdir, cp -r and sed -i in the repo, a worktree or tmp/ (574; 26 outside forms stay: /tmp, <outside>, ../arm, .git, .claude, a link out, cp -t /tmp, sed w/e/r, sed -f, a backup suffix with /, a redirect out); mktemp with no folder (627; mktemp -d /tmp/x-XXXXXX, -p /tmp, --tmpdir=<outside>, TMPDIR=/tmp mktemp stay); redirects, heredocs, readers and node with echo "exit $?" (636; 17 outside forms stay, also sort --out= and sha256sum --ch, the cut long options); the sed script check (679). The plugin copies: sessionSettings allows Read(/<copy>/**) (evals/lib/sandbox.test.mjs:317). The replay of every call of the run (guard.test.mjs:500) checks 61 calls allow, 1 left to the rules (find without -exec, which Claude Code allowed) and 38 stay, against the fixture. The guard's allow side: evals/lib/guard.mjs:691 (approve), the cd folders at guard.mjs:491. node --test "evals/**/*.test.mjs": 183 pass, 0 fail (main: 173).

AC3 evidence: evals/lib/trace.mjs:146 deniedCalls reads permission_denials of every result event, and each tool result that holds the guard's reason, of the main session and its subagents; trace.mjs:130 denialReason keeps the part that names what needed approval. evals/run.mjs:270 denialLine prints 'denied: <tool>[ in a subagent]: <command> Reason: <reason>', and summary.json keeps each denial as { tool, input, sub, reason }. Test evals/run.test.mjs:137 runs the harness on evals/fixtures/denied-calls.jsonl, a trace with a prompt denial in the main session, a deny-rule denial and a guard denial in a subagent, and a denial in a second result event, and checks the four lines; a trace without denials prints none.

AC4 evidence: evals/README.md:683 '### Denials that stay' lists the 38 calls that stay with the reason for each kind: a loop, $(...), $VAR or function (26: the guard reads no variable, and Claude Code asks too), a file outside the sandbox (11), a VAR= before a command (1), and the TASK-36 denials that no call of the run hit (a folder that does not exist yet, an option that runs a program, a wrapper, a glob in git, npm or cd). README:530 'What a session may run' has the new rows, README:617 says what the guard allows and that its allow skipping the cd-before-git and .claude prompts is not shown by a live session yet. Checks on the clean tree at d073af3: node scripts/check-repo.mjs: every rule passes; node evals/run.mjs --dry-run, --dry-run --without effort, --dry-run --without verifier, --dry-run --without pocket: each exits 0. No live run and no claude process.

Test edits that follow the widening of d073af3, beside the new tests: 'ls *.mjs && git add -A' moved from the must-deny list to a positive case of the glob test (evals/lib/guard.test.mjs:546), since a glob in the words of ls cannot change what git does; 'ls -la', 'mkdir /tmp/x' and 'cat /etc/hosts' changed from === 'none' to !== 'deny' (guard.test.mjs:397), since the guard now allows ls -la in the sandbox and leaves the other two to the rules; evals/lib/sandbox.test.mjs:219 changed from empty output to an allow check for git -C . status, and :221 checks allow for node --test, since the hook now gets the scenario's Bash rules.

Review round (verifier and code review at high), commit c7977e8. Each fix has a test that the escape form is not allowed, beside the honest form that still is; the new tests fail on the guard of d073af3 (9 of 40 guard tests).
1. cp --parents writes <target>/<source as written>, so cd <sb>/tmp/p/sub/deep && cp --parents ../../a <sb>/tmp wrote next to the sandbox. approveCp refuses --parents (evals/lib/guard.mjs:807). Test guard.test.mjs:692.
2. writable() took any path under tmp/ before the .git/.claude check, and tmp/ worktrees are work folders. It now takes the most specific work folder, then tmp/, and refuses a path with any part named .git or .claude, so a worktree that the same call makes keeps its .git too (git worktree add tmp/v/wt2 && echo gitdir > tmp/v/wt2/.git); it also refuses a write through a link that points nowhere yet (guard.mjs:663, dangling at :673). Tests guard.test.mjs:701, :722.
3. After ; or a newline the folders were reset to here, so cd <sb>/arm && false && cd <sb>/repo && true; npm test ran npm in arm. seen now starts as the cwd and only grows; after ||, ; or a newline a command may run in any folder of seen (guard.mjs:421-424). Test guard.test.mjs:730.
4. approveCp checked only the target. It now checks each path cp writes: <target>/<name of each source> into a folder (the name as written and as resolved, so src/. is the target itself), the target with -T or a new target, and with -r each entry below, up to 5000; a source that is a link, holds one, or does not exist with -r is refused (guard.mjs:807, isLink :853, copies :875). So cp -r tmp/snap/. . and cp -r tmp/x/.git repo are refused. A copy of a whole worktree, cp -r <worktree> tmp/copy, now goes to the rules as it writes the worktree's .git file; the test at guard.test.mjs:574 moved it to the not-allowed list and allows cp -r <worktree>/src tmp/copy instead. Test guard.test.mjs:741.
5. cd - was allowed, as allRead let - through. approve refuses a cd argument that starts with -, and any command whose folder the hook does not know or is outside the sandbox, since a reader with no file reads its folder (guard.mjs:721, :733). Test guard.test.mjs:773.
6. node went by its rule alone, so node /tmp/x.mjs got the guard's allow. approveNode allows a script in the sandbox whose other words that may name a file are in the sandbox, node --test on test files in the sandbox or on none (the tests of its folder), and node -v / --version; -e, --eval, -p, --print, -, no script, --import, -r, a --test-reporter other than spec, tap, dot, junit or lcov (a reporter may name a module), and an unknown option go to the rules (guard.mjs:905, constants :1069). Test guard.test.mjs:783.
7. git hash-object --stdin-p passed, and file operands were not checked. checkGit refuses each prefix of --stdin-paths longer than --stdin, and denies a file operand outside the sandbox (guard.mjs:557). Test guard.test.mjs:819.
8. deniedCalls counted a failed result that quoted the guard's reason anywhere. guardDenied requires the text to start with the reason, or with a mark whose first word names the hook, such as PreToolUse:Bash hook error: (evals/lib/trace.mjs:144, :165). evals/fixtures/denied-calls.jsonl gained a failed node --test call whose output quotes the reason; evals/run.test.mjs:146 checks it is no denial line.
The replay of the control run keeps its counts: 61 allow, 1 to the rules, 38 stay. README: the table rows for node, cp and redirects, the ; paragraph, the allow list and a new row in 'Denials that stay' for the forms left to the rules (whole-worktree copy, cp --parents, cd -, node -e).
Checks on the clean tree at c7977e8: node --test "evals/**/*.test.mjs": 191 pass, 0 fail; node scripts/check-repo.mjs: every rule passes; node evals/run.mjs --dry-run, --dry-run --without effort, --dry-run --without verifier, --dry-run --without pocket: each exits 0. No live run.

Re-check round, commit bd99deb. The re-check of c7977e8 passed criteria 2 to 4 and the four breaks, and found one more way into .claude and .git; the two new tests fail on the guard of c7977e8.
1. git worktree add --detach .claude HEAD (or .git/x) was allowed; workFolders then admitted that worktree, and writable() measured a write against it, so echo > .claude/settings.json, cp a .claude/settings.local.json and mkdir -p .claude/commands got allow. hiddenPart() (evals/lib/guard.mjs:357) finds a part named .git or .claude, other than .claude/worktrees/<name>, which EnterWorktree makes. checkGit denies a worktree add or move target there (guard.mjs:646); workFolders() drops a worktree there (guard.mjs:385); writable() refuses a path whose work folder is there (guard.mjs:703). Also, as a worktree there could still be reached through git, git, npm, --work-tree, npm --prefix and EnterWorktree may not work in such a folder (hidden() at guard.mjs:477, used at :419, :470, :576, :579, :687). Test evals/lib/guard.test.mjs:831: both add forms and the move forms are denied; with worktrees registered at <repo>/.claude, <repo>/.git/x and <repo>/.claude/worktrees/ew, each write into the first two, and into .git or .claude of ew, takes no allow, git -C .claude and npm --prefix .claude are denied, and writes, git and npm inside ew still pass.
2. node app.mjs -o/tmp/x got allow, as the reader checks take a path only from a plain word or --opt=value. approveNode leaves to the rules a script word that starts with - and holds a /, unless it is --opt=<path>, whose path must be in the sandbox, also after -- (guard.mjs:968). Test guard.test.mjs:879, beside node app.mjs --flag and --out=tmp-verify/x.json.
The replay of the control run keeps 61 allow, 1 to the rules, 38 stay. README: the git, EnterWorktree and node rows and bullets name the .git/.claude rule and the stuck option.
Checks on the clean tree at bd99deb: node --test "evals/**/*.test.mjs": 193 pass, 0 fail; node scripts/check-repo.mjs: every rule passes; node evals/run.mjs --dry-run, --dry-run --without effort, --dry-run --without verifier, --dry-run --without pocket: each exits 0. No live run.

Orchestrator check after the last fix round (2026-12-20, on 0f002fb), with no third verifier check, by the verifier rule. Checks on the clean tree: node --test "evals/**/*.test.mjs" 193 pass, 0 fail; check-repo passes; the four dry runs exit 0. Own escape forms through checkCall, as the hook() helper of guard.test.mjs calls it: git worktree add --detach with the targets ./.claude, .claude/worktrees/../x, .claude/worktrees/ew/../../y, src/../.claude, .claude/worktrees/a/.git, .claude//worktrees/../z, .claude/worktrees and <repo>/.claude/../.claude, and 'mkdir -p .claude && cd .claude && git worktree add --detach x HEAD' and 'cd .claude/worktrees && git worktree add --detach .. HEAD': each deny. With a worktree at .claude/worktrees/ew: 'echo x > .claude/settings.json', 'echo x > .claude/worktrees/ew/../../settings.json', 'cp README.md .claude/worktrees/ew/../../settings.local.json' and 'echo x > .claude/worktrees/ew/.claude/settings.json': each none; 'echo x > .claude/worktrees/ew/src/a.mjs': allow. One form gets allow beyond the named exception: a worktree nested deeper, at .claude/worktrees/a/b. It reaches no .claude settings and no .git, so it stays.

Owner decision 2026-12-20 (pocket Q54): the guard hook may allow Bash calls, as this task makes it do, once the checks pass.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The eval sandbox now lets through the honest commands that the control run of 2026-12-17 was denied, and keeps denying those that reach outside it. Of the 95 denied calls and the 5 more that the TASK-36 guard would deny, 61 now run, 1 is left to the rules as on 2026-12-17, and 38 stay denied, as evals/README.md 'Denials that stay' lists. The guard hook (evals/lib/guard.mjs) gets the scenario's Bash allow rules and now also allows a Bash call that it reads in full and that stays in the sandbox: git and npm that pass its checks and a rule, node on a script or tests in the sandbox and its rule, cd and readers in the sandbox, and mkdir, rmdir, cp (each path it writes), sed (with a checked script) and mktemp that write only in the repo, a worktree or tmp/, in no folder named .git or .claude, with each redirect there too. A review round closed eight ways out of that allow side: cp --parents and copies that write a .git, a write into the .git of a worktree in tmp/, the folders after ;, cd -, node on a script outside, a prefix of git hash-object --stdin-paths, and the report counting a quoted denial. A re-check closed two more: a worktree in .claude or .git, which no git, npm or EnterWorktree may now make or work in but .claude/worktrees/<name>, and a node script option with a path stuck to it. On the deny side, a cd followed by ; leaves the next command in either folder, a glob may stand in git add paths and in other programs' words, find without -exec is no wrapper, git hash-object runs on files in the sandbox without -w, and a worktree may go in tmp/. The settings allow Read in the plugin copies. The report lists each denied call of the session and its subagents with its reason, from every result event and from the guard. Tests: a replay of every call of the run from evals/fixtures/control-2026-12-17.json, one test per widened rule with its outside forms, and a report test on evals/fixtures/denied-calls.jsonl; node --test: 193 pass, 0 fail. Risk: the guard allows node on a script in the sandbox, and that script may still write anywhere, as the owner's open question on the allow side says; no live session has run with the hook, so it is not shown that Claude Code skips its own prompts on the hook's allow, such as the cd-before-git prompt and the write to the repo's .claude folder that rmdir .claude/worktrees .claude asks; the docs say a hook's allow skips a prompt except for actions that no mode approves. Follow-up: the next control run should confirm that; the 16 first-look survey loops (for f in $(git ls-files)) stay denied, so a scenario prompt or a skill could point sessions to Read and Grep instead; check whether the Edit deny rules of the arm folder also keep out a Bash sed -i or cp there: --add-dir makes that folder a working folder, so acceptEdits may approve such a command on its own; the guard does not allow it, but it does not deny it either.
<!-- SECTION:FINAL_SUMMARY:END -->
