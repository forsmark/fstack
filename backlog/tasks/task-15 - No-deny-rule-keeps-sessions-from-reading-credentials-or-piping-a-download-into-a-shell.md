---
id: TASK-15
title: >-
  No deny rule keeps sessions from reading credentials or piping a download into
  a shell
status: In Progress
assignee:
  - '@worker-15'
created_date: '2026-12-07T10:08:07Z'
updated_date: '2026-12-07T10:32:22Z'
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
