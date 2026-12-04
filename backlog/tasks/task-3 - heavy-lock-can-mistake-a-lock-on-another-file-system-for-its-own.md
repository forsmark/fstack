---
id: TASK-3
title: heavy-lock can mistake a lock on another file system for its own
status: Done
assignee:
  - '@worker-3'
created_date: '2026-12-04T17:42:55Z'
updated_date: '2026-12-04T17:47:49Z'
labels:
  - affected-tests
dependencies: []
ordinal: 3000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
`lockHolders` and `holdsThroughOpenFile` in the affected-tests template `heavy-lock.mjs` match a lock on the inode number alone. `lockHolders` reads only the inode part of the `MAJ:MIN:INODE` field of /proc/locks, and `holdsThroughOpenFile` compares `statSync(...).ino` without `dev`. So when an ancestor process holds a flock on a file on another device that has the same inode number as the heavy lock file, `heldAbove()` returns true. `holdHeavyLock` then runs the job without the lock, and two heavy jobs can run at once on one machine. A code review of a copy of the template found this; no run has shown it yet.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 heldAbove() is false when an ancestor holds a flock on a file on another device with the same inode number as the lock file
- [x] #2 heldAbove() is still true when an ancestor holds the heavy lock itself, by hand with flock or through underLock
- [x] #3 A test covers the device check
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add deviceNumber(major, minor): the Linux/glibc encoding of a device number, as BigInt, so the hex MAJ:MIN of /proc/locks compares with statSync(..., {bigint: true}).dev.
2. lockHolders(procLocks, dev, ino) matches device and inode.
3. holdsThroughOpenFile compares dev and ino of the open file with the lock file's stat.
4. heldAbove takes an injectable sys ({readFileSync, readdirSync, statSync}) so a test can stub /proc; it checks every ancestor's open files also when /proc/locks names no holder, so a file system whose stat device differs from /proc/locks (btrfs subvolume) still finds the holder.
5. Tests: conversion, lockHolders on device, heldAbove false on another device with the same inode (stubbed /proc), true through the open file; real runs with flock by hand and through underLock.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1: tests 'heldAbove on a stand-in /proc' > 'is false when the parent locks a file on another device with the same inode' and 'is false when the gone holder locked the same inode on another device' pass (stand-in /proc: lock file 103:02 ino 917504, parent's flock on 103:05 ino 917504). A mutation that drops the device checks fails these two and the lockHolders device tests (5 fail).

AC2: real run on ~/.cache/fstack/heavy.lock (ext4, dev 103:02): 'flock --nonblock ~/.cache/fstack/heavy.lock node -e heldAbove({})' printed true; 'HEAVY_LOCK_HELD= node heavy-lock.mjs node -e heldAbove({})' (underLock) printed true; with nobody above it printed false. Under the hand flock, lockHolders(/proc/locks, stat dev 66306n, ino) returned [the flock PID], which was the probe's ppid (/proc/locks line 103:02:53493080). Tests 'is true under a flock on the file by hand' and 'sees its own holder above a job that lost the variable' pass.

AC3: heavy-lock.test.mjs adds deviceNumber tests (0x103:02 -> 66306, 0:2e -> 46, high minor and high major bits), lockHolders device tests incl. one on a real flock, and five heldAbove tests on a stand-in /proc. node --test heavy-lock.test.mjs: 27 pass, 0 fail.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
heldAbove() in the affected-tests template heavy-lock.mjs now matches the heavy lock on device and inode. New deviceNumber(major, minor) encodes a device as stat does (Linux/glibc makedev, BigInt); lockHolders(procLocks, dev, ino) converts the hex MAJ:MIN of /proc/locks with it; holdsThroughOpenFile compares dev and ino from a bigint stat. heldAbove no longer returns early when /proc/locks names no holder: it checks the ancestors' open files anyway, so a file system where stat and /proc/locks give different devices (a btrfs subvolume) still finds a holder through its open lock file. heldAbove takes the fs calls as a third parameter so tests can stand in for /proc. Verified by 27 passing tests, a mutation run, and real runs with flock by hand and through underLock. Follow-up: projects that copied the template earlier keep the inode-only match until update-project brings the new copy; on overlayfs, stat may give another inode than /proc/locks, which neither the old nor the new code handles.
<!-- SECTION:FINAL_SUMMARY:END -->
