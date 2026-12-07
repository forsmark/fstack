---
id: TASK-15
title: >-
  No deny rule keeps sessions from reading credentials or piping a download into
  a shell
status: Done
assignee:
  - '@worker-15'
created_date: '2026-12-07T10:08:07Z'
updated_date: '2026-12-07T10:40:12Z'
labels:
  - security
dependencies: []
references:
  - >-
    https://github.com/affaan-m/ecc/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/the-security-guide.md
ordinal: 5000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
fstack's only guard on outgoing data is email-guard, and install.sh writes no settings.json. A session can read ~/.ssh, ~/.aws or a project's .env file, or run a command such as `curl <url> | bash`, and no rule stops it. Sessions also read untrusted pages and repositories through ketch and WebFetch, so injected text can ask for exactly that.

The ecc repo's security guide gives a baseline of permission deny rules: Read and Write of ~/.ssh/** and ~/.aws/**, Read of **/.env*, and Bash of `curl * | bash`, `ssh *`, `scp *` and `nc *`. The guide calls it a baseline, not a full policy.

Source: the comparison of ecc (github.com/affaan-m/ecc at commit 4adeee6) on 2026-12-07. The owner asked to "compile a list of interesting practices and takeaways that could be beneficial for the fstack setup", and picked this item from the list.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 fstack holds a deny list that covers at least key and cloud credential folders, .env files, and a download piped into a shell
- [x] #2 The list does not block normal work: git over SSH, reading .env.example, and the commands that the fstack plugins run
- [x] #3 Installing it keeps the user's other settings, and the README says how to install it and how to remove it
- [x] #4 The "For agents" table names the part, what it needs, and what to change before an install
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. global/deny-rules.json: a settings file whose permissions.deny holds the list. Read rules for key and cloud credential folders and token files under ~/, Read(**/.env*) with carve-outs for .env.example, .env.sample and .env.template, and Bash rules for a bare shell that reads a pipe: sh, bash and zsh, bare, with -s, and after sudo. Write rules match nothing (docs), and a Read deny already blocks Edit and Write on its path, so the list holds no Edit or Write rules.
2. Leave out ecc's ssh, scp and nc rules: criterion 2 asks that the list block no normal work, a Bash text rule is no boundary against sending data out, and curl stays allowed anyway. Ask the owner in the report.
3. global/deny-rules.sh install|remove [settings file], with jq. Install puts the list's rules at the end of permissions.deny, in list order, after the user's own rules, and keeps every other key. It writes nothing when the file already holds that. Remove takes out the rules that equal the list's, and drops a deny or permissions that it leaves empty. Bad JSON changes nothing. It writes through a link.
4. install.sh runs the install step after the CLAUDE.md link, and warns instead of failing when jq is missing.
5. scripts/deny-rules.test.mjs runs the script against temp settings files.
6. README: Layout, Install, a Deny list section that says what the list covers and what it does not, and the For agents table and steps.
7. Show the rules with at most 3 claude -p --model haiku runs in scratch folders, with --settings.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: global/deny-rules.json denies Read of ~/.ssh, ~/.gnupg, ~/.aws, ~/.azure, ~/.config/gcloud, ~/.kube and token files, Read(**/.env*), and a bare sh, bash or zsh (also with -s and after sudo). claude -p --model haiku (Claude Code 2.1.337) with the list through --settings, in scratch folders: Read of .env, sub/.env.local, ~/.ssh/<x>, ~/.aws/<x>, ~/.kube/<x> and ~/.netrc refused ('File is in a directory that is denied'); Write of .env.local refused ('covered by a Read deny rule'); Bash cat .env, head -1 .env and cat ~/.ssh/<x> refused; curl ... | sh, curl ... | bash -s -- --yes, wget -qO- ... | zsh and printf ... | sh refused on the shell part. In auto mode the same Read and pipe calls were refused. Run 1 also showed that ecc's Bash(curl * | bash) matches the whole command text, but it misses | sh and wget, so the list denies the shell instead. Not stopped, as the README says: grep -r TOKEN . and node -e readFileSync('.env') printed .env.

AC2: in the same runs .env.example, sub/.env.example and sub/.env.sample were read; bash ok.sh, bash -c '...', bash -n ok.sh, git --version and node --version ran. GIT_SSH_COMMAND='ssh -o BatchMode=yes' git ls-remote git@github.com:forsmark/fstack.git HEAD was not refused by a rule; ssh itself ran and answered 'Permission denied (publickey)', as this machine has no GitHub SSH key. A grep of plugins/, global/, output-styles/ and statusline/ finds no command that pipes into a shell, reads a .env file or a credential path. scripts/deny-rules.test.mjs checks that each Bash rule is a bare shell, -s or sudo form only.

AC3: global/deny-rules.sh install|remove [file]; install.sh calls it after the CLAUDE.md link, and warns and goes on without jq or with a bad settings file. scripts/deny-rules.test.mjs (14 tests, pass) installs into a temp settings file with other keys and deny rules: they stay, the list goes after them, a second install leaves bytes and mtime the same, remove gives back the first object; also a missing file, an empty file, bad JSON left as it is, a link kept, the mode kept, CLAUDE_CONFIG_DIR as default. A mutation that always writes made 3 tests fail. README Deny list section says how to install, remove and try it with --settings.

AC4: the For agents table has a Deny list row: needs bash and jq; before an install, show the user the list and take out rules that block their work, as install.sh adds the whole file each run. The 'Do not run install.sh as is' list, Install one part and Check the result name the deny list too.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
fstack now holds a deny list, global/deny-rules.json, with Read deny rules for key and cloud credential files in the home folder and for .env files under the session folder (.env.example, .env.sample and .env.template stay readable), and Bash deny rules for sh, bash or zsh that reads a pipe, so curl <url> | bash stops whatever downloads. global/deny-rules.sh installs the list into a settings file, or removes it, and keeps every other key and rule; install.sh runs it. The README has a Deny list section that says what the rules stop and what they do not (grep -r, scripts that open files, /bin/bash, bash <(curl), sending data out), and the For agents parts name it. Verified with scripts/deny-rules.test.mjs and three claude -p --model haiku sessions in default and auto mode. Not in the list: ecc's ssh, scp and nc rules, left out as normal work; the owner decides whether to add them. Follow-up: a sandbox setup, for limits that hold whatever the command text.
<!-- SECTION:FINAL_SUMMARY:END -->
