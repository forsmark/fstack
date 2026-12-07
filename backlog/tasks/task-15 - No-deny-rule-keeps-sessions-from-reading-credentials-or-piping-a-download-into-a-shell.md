---
id: TASK-15
title: >-
  No deny rule keeps sessions from reading credentials or piping a download into
  a shell
status: In Progress
assignee:
  - '@worker-15'
created_date: '2026-12-07T10:08:07Z'
updated_date: '2026-12-07T10:36:28Z'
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
- [ ] #1 fstack holds a deny list that covers at least key and cloud credential folders, .env files, and a download piped into a shell
- [ ] #2 The list does not block normal work: git over SSH, reading .env.example, and the commands that the fstack plugins run
- [ ] #3 Installing it keeps the user's other settings, and the README says how to install it and how to remove it
- [ ] #4 The "For agents" table names the part, what it needs, and what to change before an install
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
