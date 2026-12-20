#!/usr/bin/env node
/**
 * One heavy job at a time on this machine. Parallel agents each start a test
 * run, and several full runs at once can use up the memory of the machine.
 *
 *   node scripts/heavy-lock.mjs <command> [arguments]   run any command under the lock
 *
 * scripts/verify.mjs takes the lock itself: it calls holdHeavyLock() before it
 * starts a command. Before that call it only reads git, and checks its gate
 * and the protected configs, so a refused run does not wait. Give other heavy scripts, such as an e2e run or
 * a build, a call to holdHeavyLock() before their first heavy step.
 * A job waits up to two hours for the lock. HEAVY_LOCK_WAIT_SECONDS sets another
 * limit.
 *
 * A job that runs inside a job that holds the lock does not wait for it. So
 * nesting cannot deadlock: verify can start a heavy script, and a person can
 * still wrap a job in `flock` on this file by hand.
 *
 * The lock covers the whole machine: one lock for every project of this user,
 * at ~/.cache/fstack-heavy-lock/heavy.lock. The folder names the practice and
 * not the project, so the heavy jobs of two projects wait for each other, as
 * do those of the worktrees of one project. HEAVY_LOCK_FILE sets another path.
 *
 * The lock decides whether any heavy job of this user runs, so only this user
 * may control its folder and file. heavy-lock makes the folder with mode 700
 * when it is missing, and the file with mode 600. It refuses, and runs
 * nothing, when the folder or the file belongs to another user or another user
 * can write it, or when either is a link. Such a user could replace the lock
 * file, hold the lock to stop every heavy job, or point the path at another
 * file. A path that HEAVY_LOCK_FILE sets is the person's own choice: heavy-lock
 * makes its folder when missing and opens the file as it is, so a lock file of
 * another user works there.
 *
 * It needs `flock` from util-linux, and reads /proc to find a holder above it.
 * Without `flock` it warns and runs the job with no lock.
 *
 * It exits with the job's own status. It exits 75 when the wait for the lock
 * runs out, and 127 when the job, or the flock or sh that runs it, cannot
 * start, such as for ENOENT or E2BIG. A message on stderr names the job and the
 * error. A job that sh cannot find gets sh's own message and status 127.
 *
 * When a signal ends the job, it names the signal on stderr and exits 128 plus
 * the signal's number, as a shell does. So does a signal that ends the flock
 * or the sh that runs the job. Under the lock, sh runs the job and turns its
 * signal into that status, so a job that exits 129 to 159 by itself reads as
 * ended by a signal there.
 *
 * The project keeps this file as it is. The next line names the version of
 * the template for the fstack audit: a hash of its code, without its comments.
 * fstack template ed9a032c861a
 */
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { homedir, constants as osConstants } from 'node:os';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The folder name of the main checkout. A worktree gives the same name as the
 * main checkout, because git names the same common folder for both.
 */
export function projectName(cwd = HERE) {
  const result = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd,
    encoding: 'utf8',
  });
  if (result.status !== 0) return basename(cwd);
  const common = result.stdout.trim();
  return basename(common) === '.git' ? basename(dirname(common)) : basename(common, '.git');
}

/**
 * The folder this project's verify records live in. Every worktree of the
 * project shares it. Not under TMPDIR: every session must share it.
 */
export const CACHE_DIR = `${homedir()}/.cache/${projectName()}`;

/** The folder of the machine-wide lock. It names the practice, not the project, so every project shares it. */
export const LOCK_DIR = `${homedir()}/.cache/fstack-heavy-lock`;

/** The machine-wide lock, which every project of this user shares. */
export const MACHINE_LOCK_FILE = `${LOCK_DIR}/heavy.lock`;

export const LOCK_FILE = process.env.HEAVY_LOCK_FILE ?? MACHINE_LOCK_FILE;

/** Set on a job that runs under the lock, so the jobs it starts know. */
export const HELD = 'HEAVY_LOCK_HELD';

/** The wait for the lock. HEAVY_LOCK_WAIT_SECONDS sets it, and 0 means no wait. */
function waitSeconds(text = process.env.HEAVY_LOCK_WAIT_SECONDS) {
  const twoHours = 2 * 60 * 60;
  if (text === undefined || text === '') return twoHours;
  const seconds = Number(text);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  console.error(`heavy-lock: HEAVY_LOCK_WAIT_SECONDS is not a number of seconds: ${text}. Waiting two hours.`);
  return twoHours;
}
/** flock's exit status when the wait runs out. The job's own status never reaches it. */
const TIMED_OUT = 75;
/**
 * The exit status when the job, or the sh or flock that runs it, cannot start,
 * such as for ENOENT or E2BIG. A shell exits with it for a command it cannot find.
 */
const NOT_STARTED = 127;

/**
 * The device number that stat gives for the device `major`:`minor`, as a
 * BigInt. This is the Linux and glibc encoding (makedev): the low 8 bits of the
 * minor, then 12 bits of the major, then the rest of the minor, then the rest
 * of the major.
 */
export function deviceNumber(major, minor) {
  const maj = BigInt(major);
  const min = BigInt(minor);
  return (min & 0xffn) | ((maj & 0xfffn) << 8n) | ((min & ~0xffn) << 12n) | ((maj & ~0xfffn) << 32n);
}

/**
 * The PIDs that hold a lock on the file with device number `dev` and inode
 * `ino`, read from the text of /proc/locks. Its `MAJ:MIN:INODE` field gives the
 * major and minor in hex, and the inode in decimal. An inode number names a
 * file only on one device, so both must match. Only a FLOCK line counts. A
 * POSIX or OFDLCK line is another kind of lock, and a line with `->` is a
 * process that still waits, not a holder.
 */
export function lockHolders(procLocks, dev, ino) {
  return procLocks
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields[1] === 'FLOCK' && fields.length >= 6)
    .filter((fields) => {
      const [major, minor, inode] = fields[5].split(':');
      if (!/^[0-9a-f]+$/i.test(major) || !/^[0-9a-f]+$/i.test(minor) || !/^\d+$/.test(inode)) return false;
      return (
        deviceNumber(`0x${major}`, `0x${minor}`) === BigInt(dev) && BigInt(inode) === BigInt(ino)
      );
    })
    .map((fields) => Number(fields[4]));
}

/** The parent PID in the text of /proc/<pid>/stat. The command name can hold spaces and parentheses. */
export function parentPid(stat) {
  return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
}

function ancestors(pid, sys) {
  const found = [];
  for (let at = pid; at > 1;) {
    try {
      at = parentPid(sys.readFileSync(`/proc/${at}/stat`, 'utf8'));
    } catch {
      break;
    }
    found.push(at);
  }
  return found;
}

/**
 * Whether the text of /proc/<pid>/fdinfo/<fd> shows a flock on inode `ino`.
 * The kernel writes a `lock:` line, in the format of /proc/locks, only for the
 * open file that holds the lock, not for another open file of the same inode.
 * The inode of that line is the open file's own, also where its device number
 * differs from stat's.
 */
export function fdinfoLocks(fdinfo, ino) {
  return fdinfo.split('\n').some((line) => {
    const fields = line.trim().split(/\s+/);
    if (fields[0] !== 'lock:' || fields[2] !== 'FLOCK' || fields.length < 7) return false;
    const inode = fields[6].split(':')[2];
    return /^\d+$/.test(inode ?? '') && BigInt(inode) === BigInt(ino);
  });
}

/**
 * Whether process `pid` holds a flock on the lock file through a file it has
 * open. `file` is the lock file's stat. The open file must hold a flock on the
 * same inode, and stat must give it the same device.
 *
 * The fdinfo comes first, because reading it does not touch the open file.
 * stat on /proc/<pid>/fd/<fd> follows the link into the file's own file
 * system, and a hung NFS, sshfs or FUSE mount blocks it. So stat runs only on
 * an open file that holds a flock on the lock file's inode.
 */
function holdsThroughOpenFile(pid, file, sys) {
  try {
    return sys.readdirSync(`/proc/${pid}/fd`).some((fd) => {
      try {
        if (!fdinfoLocks(sys.readFileSync(`/proc/${pid}/fdinfo/${fd}`, 'utf8'), file.ino)) return false;
        const open = sys.statSync(`/proc/${pid}/fd/${fd}`, { bigint: true });
        return open.dev === file.dev && open.ino === file.ino;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

/** The file system calls heldAbove makes. A test passes its own, to stand in for /proc. */
const SYSTEM = { readFileSync, readdirSync, statSync };

/**
 * Whether this process runs under a holder of the lock. A holder is an
 * ancestor that /proc/locks names, such as `flock` run by hand. underLock takes
 * the lock in a `flock` child that exits, so /proc/locks names a process that
 * is gone. There the holder is the ancestor whose open lock file holds the lock.
 *
 * A lock matches on device and inode, so a lock on a file of another device
 * with the same inode number is not this lock. The open files of the ancestors
 * are checked also when /proc/locks names no holder: on some file systems, such
 * as a btrfs subvolume, stat gives another device number than /proc/locks.
 * That check reads only fdinfo until an open file holds a flock on the lock
 * file's inode, so it does not stat the other open files of the ancestors.
 */
export function heldAbove(env = process.env, lockFile = LOCK_FILE, sys = SYSTEM) {
  if (env[HELD] === lockFile) return true;
  try {
    const file = sys.statSync(lockFile, { bigint: true });
    const holders = lockHolders(sys.readFileSync('/proc/locks', 'utf8'), file.dev, file.ino);
    return ancestors(process.pid, sys).some(
      (pid) => holders.includes(pid) || holdsThroughOpenFile(pid, file, sys),
    );
  } catch {
    return false;
  }
}

const uid = () => process.getuid?.() ?? null;

/**
 * Why the stat `stat` of the lock's folder or file is not safe for the
 * machine-wide lock, or undefined when it is. `kind` is 'folder' or 'file'.
 * `me` is this user's uid, and null where the system has none, such as on
 * Windows, which leaves only the kind to check.
 */
export function unsafeReason(stat, kind, me = uid()) {
  if (kind === 'folder' ? !stat.isDirectory() : !stat.isFile()) {
    return stat.isSymbolicLink() ? 'is a link' : `is no ${kind === 'folder' ? 'folder' : 'regular file'}`;
  }
  if (me === null) return undefined;
  if (stat.uid !== me) return `belongs to another user, uid ${stat.uid}`;
  if ((stat.mode & 0o022) !== 0) return 'can be written by other users';
  return undefined;
}

/** The lstat of `path`, or undefined when nothing is there. */
function lstatOrNothing(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * Open the lock file, and return its file descriptor. A path from
 * HEAVY_LOCK_FILE opens as it is. The machine-wide lock opens only when this
 * user alone controls its folder and file, as the header says. Throws an
 * error whose message says why it did not open.
 */
function openLock() {
  if (LOCK_FILE !== MACHINE_LOCK_FILE) {
    mkdirSync(dirname(LOCK_FILE), { recursive: true });
    // Read access is enough for flock, so a lock file of another user works.
    return openSync(LOCK_FILE, constants.O_RDONLY | constants.O_CREAT);
  }
  // lstat first, so a link where the folder belongs, also one to a missing
  // folder, is named as a link and not as an error of mkdir.
  let stat = lstatOrNothing(LOCK_DIR);
  if (!stat) {
    mkdirSync(LOCK_DIR, { recursive: true, mode: 0o700 });
    stat = lstatSync(LOCK_DIR);
  }
  const folder = unsafeReason(stat, 'folder');
  if (folder) throw new Error(`the folder ${LOCK_DIR} ${folder}`);
  let fd;
  try {
    // O_NOFOLLOW: a link in place of the file fails, and creates no file where it points.
    fd = openSync(LOCK_FILE, constants.O_RDONLY | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    if (error.code === 'ELOOP') throw new Error('it is a link');
    throw error;
  }
  const file = unsafeReason(fstatSync(fd), 'file');
  if (file) {
    closeSync(fd);
    throw new Error(`it ${file}`);
  }
  return fd;
}

function say(message) {
  console.error(`heavy-lock: ${message}`);
}

/** Says that `what` could not start, and why, and returns NOT_STARTED. */
function notStarted(what, error) {
  say(`could not start ${what}: ${error.code ?? error.message}. Nothing ran.`);
  return NOT_STARTED;
}

/**
 * Says that `signal`, such as SIGTERM, ended `what`, and returns 128 plus the
 * signal's number, as a shell does. `more` ends the message.
 */
function endedBy(what, signal, more = '') {
  const status = 128 + osConstants.signals[signal];
  say(`${what} was ended by ${signal}, so heavy-lock exits ${status}.${more}`);
  return status;
}

/** The name of the signal with `number`, or undefined when no signal has it. */
const signalNamed = (number) =>
  Object.keys(osConstants.signals).find((name) => osConstants.signals[name] === number);

/** The job as a person types it, for a message. */
const jobText = (command, args) => `\`${[command, ...args].join(' ')}\``;

/**
 * Run `command` with `args` without the lock, and return its exit status. A
 * job that cannot start returns NOT_STARTED and says why.
 */
function runUnlocked(command, args, env = process.env) {
  const ran = spawnSync(command, args, { stdio: 'inherit', env });
  if (ran.error) return notStarted(`the job ${jobText(command, args)}`, ran.error);
  if (ran.signal) return endedBy(`the job ${jobText(command, args)}`, ran.signal);
  return ran.status ?? 1;
}

/**
 * The shell script that runs the job without the lock file, which is its file 3.
 * `exit $?` keeps the shell alive: without it, a shell may replace itself with the job.
 */
const HOLD = '"$@" 3<&-; exit $?';

/** The error of a run of `flock --version`, or undefined when flock runs. ENOENT means it is not installed. */
const flockError = () => spawnSync('flock', ['--version']).error;

/**
 * Run `command` with `args` under the lock, and return its exit status. When
 * the job, or the flock or sh that runs it, cannot start, it says why and
 * returns NOT_STARTED.
 *
 * This process opens the lock file, and flock takes the lock on that open file
 * and exits, so the job's exit status never mixes with flock's own. A shell
 * between this process and the job inherits the open file, and lives until the
 * job ends. So the lock stays until the job ends, also when this process is
 * stopped first. The job itself does not inherit the file, so a process that
 * the job leaves behind holds no lock.
 */
export function underLock(command, args) {
  const env = { ...process.env, [HELD]: LOCK_FILE };
  const waitFor = waitSeconds();
  const job = jobText(command, args);
  const probe = flockError();
  if (probe?.code === 'ENOENT') {
    say('flock was not found, so this job runs without the lock.');
    return runUnlocked(command, args, env);
  }
  if (probe) return notStarted(`flock to take the lock for the job ${job}`, probe);
  let fd;
  try {
    fd = openLock();
  } catch (error) {
    const fix = LOCK_FILE === MACHINE_LOCK_FILE
      ? ' Only this user may own and write the folder and the file of the machine-wide lock. Fix them, or set HEAVY_LOCK_FILE.'
      : '';
    say(`could not open ${LOCK_FILE}: ${error.message}. Nothing ran.${fix}`);
    return 1;
  }
  try {
    const flock = (wait) =>
      spawnSync('flock', [...wait, '--conflict-exit-code', String(TIMED_OUT), '3'], {
        stdio: ['ignore', 'inherit', 'inherit', fd],
      });
    let taken = flock(['--nonblock']);
    if (taken.error) return notStarted(`flock to take the lock for the job ${job}`, taken.error);
    if (taken.status === TIMED_OUT) {
      const hours = waitFor / 3600;
      const limit = Number.isInteger(hours) && hours > 0
        ? `${hours} ${hours === 1 ? 'hour' : 'hours'}`
        : `${waitFor} ${waitFor === 1 ? 'second' : 'seconds'}`;
      if (waitFor > 0) {
        say(`another heavy job holds ${LOCK_FILE}. Waiting for it, up to ${limit}.`);
      }
      taken = flock(['--wait', String(waitFor)]);
      if (taken.error) return notStarted(`flock to take the lock for the job ${job}`, taken.error);
      if (taken.status === TIMED_OUT) {
        say(`gave up after ${limit}. Nothing ran.`);
        return TIMED_OUT;
      }
    }
    if (taken.signal) {
      return endedBy(`flock, which waited for the lock for the job ${job},`, taken.signal, ' Nothing ran.');
    }
    if (taken.status !== 0) {
      say(`flock could not take ${LOCK_FILE}. Nothing ran.`);
      return taken.status ?? 1;
    }
    const held = spawnSync('sh', ['-c', HOLD, 'sh', command, ...args], {
      stdio: ['inherit', 'inherit', 'inherit', fd],
      env,
    });
    if (held.error) return notStarted(`sh to run the job ${job}`, held.error);
    if (held.signal) return endedBy(`the sh that ran the job ${job}`, held.signal);
    // sh gives 128 plus the number of the signal that ended the job.
    const signal = held.status > 128 ? signalNamed(held.status - 128) : undefined;
    if (signal) endedBy(`the job ${job}`, signal);
    return held.status ?? 1;
  } finally {
    closeSync(fd);
  }
}

/**
 * Run this script again under the lock and exit with its status, unless a job
 * above it holds the lock. The second run starts from the top, so the work
 * before this call runs twice. Keep that work light, and call this before the
 * first heavy step.
 */
export function holdHeavyLock() {
  if (heldAbove()) return;
  process.exit(underLock(process.execPath, [...process.execArgv, ...process.argv.slice(1)]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    say('expected a command: node scripts/heavy-lock.mjs <command> [arguments]');
    process.exit(1);
  }
  process.exit(heldAbove() ? runUnlocked(command, args) : underLock(command, args));
}
