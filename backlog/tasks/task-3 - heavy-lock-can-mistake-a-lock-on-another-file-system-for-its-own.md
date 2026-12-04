---
id: TASK-3
title: heavy-lock can mistake a lock on another file system for its own
status: In Progress
assignee:
  - '@worker-3'
created_date: '2026-12-04T17:42:55Z'
updated_date: '2026-12-04T17:46:26Z'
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
- [ ] #1 heldAbove() is false when an ancestor holds a flock on a file on another device with the same inode number as the lock file
- [ ] #2 heldAbove() is still true when an ancestor holds the heavy lock itself, by hand with flock or through underLock
- [ ] #3 A test covers the device check
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add deviceNumber(major, minor): the Linux/glibc encoding of a device number, as BigInt, so the hex MAJ:MIN of /proc/locks compares with statSync(..., {bigint: true}).dev.
2. lockHolders(procLocks, dev, ino) matches device and inode.
3. holdsThroughOpenFile compares dev and ino of the open file with the lock file's stat.
4. heldAbove takes an injectable sys ({readFileSync, readdirSync, statSync}) so a test can stub /proc; it checks every ancestor's open files also when /proc/locks names no holder, so a file system whose stat device differs from /proc/locks (btrfs subvolume) still finds the holder.
5. Tests: conversion, lockHolders on device, heldAbove false on another device with the same inode (stubbed /proc), true through the open file; real runs with flock by hand and through underLock.
<!-- SECTION:PLAN:END -->
