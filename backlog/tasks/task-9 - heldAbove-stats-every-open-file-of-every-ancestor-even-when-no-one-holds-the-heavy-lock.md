---
id: TASK-9
title: >-
  heldAbove stats every open file of every ancestor, even when no one holds the
  heavy lock
status: Done
assignee:
  - '@worker-9'
created_date: '2026-12-05T15:49:19Z'
updated_date: '2026-12-05T15:55:02Z'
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
- [x] #1 heldAbove does not follow an ancestor's fd link into another file system when the lock file is not held: it reads no fd of a file that cannot be the lock file
- [x] #2 A lock held through an ancestor's open file is still found, also when the device numbers of stat and /proc/locks differ, as on a btrfs subvolume
- [x] #3 heavy-lock.test.mjs covers both, with the sys stand-in
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Approach: read /proc/<pid>/fdinfo/<fd> first and stat only an fd whose fdinfo has a FLOCK lock: line on the lock file's inode (fdinfoLocks). Reading fdinfo does not touch the open file's file system; stat does. The lock: line's inode is the file's own, so this filter holds on btrfs, where its MAJ:MIN differs from stat's dev; stat then confirms the device. The other options were weaker: the fdinfo ino: line is missing on older kernels, and skipping the pass when /proc/locks has no FLOCK on the inode still stats every fd when an unrelated file with the same inode number is locked. AC1 evidence: test 'stats no open file of an ancestor when no one holds the lock' (heavy-lock.test.mjs) asserts no stat on any /proc/<pid>/fd/<n>; on main's heavy-lock.mjs it fails with actual [/proc/4242/fd/3 .. /proc/3131/fd/8]. strace of a real heldAbove() with no holder: 0 stats on /proc/*/fd/* (main: 73).

AC2 evidence: stand-in tests 'is true when the holder in /proc/locks is gone and the parent holds the lock through its open file', 'is true through the open file where /proc/locks shows another device than stat, as on a btrfs subvolume' and 'finds the btrfs holder in the grandparent, and stats only its open file that holds the lock' pass. Real run on ext4/tmpfs: node heavy-lock.mjs env HEAVY_LOCK_HELD= HEAVY_LOCK_WAIT_SECONDS=0 node heavy-lock.mjs sh -c 'echo inner ran' printed 'inner ran', exit 0; a separate non-ancestor holder gives exit 75. Not run on a real btrfs subvolume.

AC3 evidence: templates copied into a scratch repo's scripts/: node --test scripts/ -> 121 pass, 0 fail. node --test plugins/fstack/skills/update-project/scripts/audit.test.mjs -> 37 pass, 0 fail.

Verifier fix: lockHolders counted POSIX and OFDLCK lines of /proc/locks as holders, so an ancestor with a POSIX lock on the lock file made heldAbove true. It now counts only FLOCK lines; a '->' waiter line fails the same test. New stand-in tests 'is false when the parent holds a POSIX lock on the lock file' and 'is false when the parent holds an OFD lock on the lock file'; the lockHolders fixture gained POSIX and OFDLCK lines on the same inode, and 'names the process that holds a flock on the file, and not one that waits for it or holds a POSIX or OFD lock' still expects [4242]. On the code before the fix, the POSIX test and the lockHolders test fail. After: templates in a scratch repo's scripts/, node --test scripts/ -> 123 pass, 0 fail; audit.test.mjs -> 37 pass, 0 fail.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
heldAbove's open-file check in templates/heavy-lock.mjs now reads each ancestor fd's fdinfo first and runs stat only on an fd whose fdinfo shows a FLOCK on the lock file's inode. So an ancestor's fd on a hung NFS, sshfs or FUSE mount no longer blocks verify when no one holds the lock. The btrfs fallback still works, because the fdinfo lock line names the file's own inode. New export fdinfoLocks, unit tests for it, and stand-in /proc tests that record every stat. Follow-up: a sieve copy of heavy-lock.mjs needs the same change through update-project. Not tested on a real btrfs subvolume.
<!-- SECTION:FINAL_SUMMARY:END -->
