---
id: TASK-9
title: >-
  heldAbove stats every open file of every ancestor, even when no one holds the
  heavy lock
status: In Progress
assignee:
  - '@worker-9'
created_date: '2026-12-05T15:49:19Z'
updated_date: '2026-12-05T15:49:58Z'
labels:
  - affected-tests
dependencies: []
ordinal: 2000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The code review of the sieve fstack update (2026-12-05) found this in templates/heavy-lock.mjs. heldAbove no longer returns early when /proc/locks names no holder. Each call now reads every fd of every ancestor and runs stat through each /proc/<pid>/fd link, even when no lock is held. stat follows the link into the target file system, so an ancestor with an fd on a hung NFS, sshfs or FUSE mount blocks verify before it tries flock. The fallback exists because on a btrfs subvolume stat gives another device number than /proc/locks.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 heldAbove does not follow an ancestor's fd link into another file system when the lock file is not held: it reads no fd of a file that cannot be the lock file
- [ ] #2 A lock held through an ancestor's open file is still found, also when the device numbers of stat and /proc/locks differ, as on a btrfs subvolume
- [ ] #3 heavy-lock.test.mjs covers both, with the sys stand-in
<!-- AC:END -->
