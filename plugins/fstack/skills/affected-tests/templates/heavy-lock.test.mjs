// The project keeps this file as it is. The next line names the version of
// the template for the fstack audit: a hash of its code, without its comments.
// fstack template adacd9bb3b24
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  deviceNumber,
  fdinfoLocks,
  HELD,
  heldAbove,
  lockHolders,
  parentPid,
  projectName,
  unsafeReason,
} from './heavy-lock.mjs';

const MODULE = join(dirname(fileURLToPath(import.meta.url)), 'heavy-lock.mjs');

/**
 * The path of a temp folder for one suite. Its before() makes the folder and its
 * after() removes it, so a suite that --test-name-pattern skips leaves no folder.
 * mkdirSync fails on a path that exists, so a name taken by another run is no
 * folder of this suite.
 */
function suiteFolder(prefix) {
  const dir = join(tmpdir(), `${prefix}${randomUUID().slice(0, 8)}`);
  before(() => mkdirSync(dir, { mode: 0o700 }));
  after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Another job that holds `lock`, in a process group of its own, so the test can stop all of it. */
async function holdLock(lock) {
  const holder = spawn('flock', [lock, 'sleep', '30'], { stdio: 'ignore', detached: true });
  const deadline = Date.now() + 5000;
  while (spawnSync('flock', ['--nonblock', lock, 'true']).status === 0) {
    if (Date.now() > deadline) {
      release(holder);
      throw new Error('the holder did not take the lock within 5 s');
    }
    await new Promise((done) => setTimeout(done, 20));
  }
  return () => release(holder);
}

/** Stops the holder's group. A holder that already ended is no error, so a failed assertion shows. */
function release(holder) {
  try {
    process.kill(-holder.pid);
  } catch {
    // It ended already.
  }
}

describe('deviceNumber', () => {
  it('encodes a small major and minor as stat does', () => {
    assert.equal(deviceNumber(0x103, 0x02), 66306n);
    assert.equal(deviceNumber(0, 0x2e), 46n);
  });

  it('puts the high bits of the minor above the major', () => {
    assert.equal(deviceNumber(8, 0x12345), 0x12300845n);
  });

  it('puts the high bits of the major above bit 32', () => {
    assert.equal(deviceNumber(0x1234, 0), 0x100000023400n);
  });
});

describe('lockHolders', () => {
  const disk = deviceNumber(0x103, 0x02);
  const locks = [
    '1: FLOCK  ADVISORY  WRITE 4242 103:02:917504 0 EOF',
    '1: -> FLOCK  ADVISORY  WRITE 5151 103:02:917504 0 EOF',
    '2: POSIX  ADVISORY  WRITE 777 103:02:12 0 EOF',
    '4: POSIX  ADVISORY  WRITE 8383 103:02:917504 0 EOF',
    '5: OFDLCK ADVISORY  READ  -1 103:02:917504 0 EOF',
    '3: FLOCK  ADVISORY  WRITE 6262 00:2e:917504 0 EOF',
    '',
  ].join('\n');

  it('names the process that holds a flock on the file, and not one that waits for it or holds a POSIX or OFD lock', () => {
    assert.deepEqual(lockHolders(locks, disk, 917504n), [4242]);
  });

  it('names nobody for a file that no one locks', () => {
    assert.deepEqual(lockHolders(locks, disk, 1n), []);
  });

  it('matches the device too, so the same inode on another device is another file', () => {
    assert.deepEqual(lockHolders(locks, 46n, 917504n), [6262]);
    assert.deepEqual(lockHolders(locks, deviceNumber(8, 1), 917504n), []);
  });

  it('accepts a device and an inode given as numbers', () => {
    assert.deepEqual(lockHolders(locks, 66306, 917504), [4242]);
  });

  it('names the flock that holds a real file', { skip: spawnSync('flock', ['--version']).error && 'flock was not found' }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'heavy-lock-holders-'));
    const lock = join(dir, 'heavy.lock');
    writeFileSync(lock, '');
    // In a process group of its own, so release() stops the sleep too.
    const holder = spawn('flock', [lock, 'sleep', '30'], { stdio: 'ignore', detached: true });
    try {
      const { dev, ino } = statSync(lock, { bigint: true });
      const deadline = Date.now() + 5000;
      let holders = [];
      while (!holders.includes(holder.pid) && Date.now() < deadline) {
        await new Promise((done) => setTimeout(done, 20));
        holders = lockHolders(readFileSync('/proc/locks', 'utf8'), dev, ino);
      }
      assert.deepEqual(holders, [holder.pid]);
    } finally {
      release(holder);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('fdinfoLocks', () => {
  const held = 'pos:\t0\nflags:\t0100000\nmnt_id:\t40\nino:\t917504\nlock:\t1: FLOCK  ADVISORY  WRITE 4242 00:2f:917504 0 EOF\n';

  it('is true for a flock on the inode, whatever device the line names', () => {
    assert.equal(fdinfoLocks(held, 917504n), true);
    assert.equal(fdinfoLocks(held, 917504), true);
  });

  it('is false for a flock on another inode', () => {
    assert.equal(fdinfoLocks(held, 12n), false);
  });

  it('is false for an open file with no lock line', () => {
    assert.equal(fdinfoLocks('pos:\t0\nflags:\t0100000\nmnt_id:\t40\nino:\t917504\n', 917504n), false);
  });

  it('is false for a POSIX lock on the inode', () => {
    assert.equal(fdinfoLocks('lock:\t1: POSIX  ADVISORY  WRITE 4242 103:02:917504 0 EOF\n', 917504n), false);
  });
});

describe('heldAbove on a stand-in /proc', () => {
  const lockFile = '/cache/heavy.lock';
  const disk = deviceNumber(0x103, 0x02);
  const other = deviceNumber(0x103, 0x05);
  const ino = 917504n;
  const parent = 4242;
  const grandparent = 3131;
  const fdinfo = (lock) => `pos:\t0\nflags:\t0100000\nmnt_id:\t40\nino:\t${ino}\n${lock ? `lock:\t${lock}\n` : ''}`;
  /** An open file on a hung network mount: its fdinfo reads, and stat on it would never return. */
  const hung = { fdinfo: 'pos:\t0\nflags:\t0100000\nmnt_id:\t91\nino:\t55\n', stat: 'hangs' };

  /**
   * This process runs under `parent`, which runs under `grandparent`. Each has
   * the open files `fds`, keyed by fd, with the fdinfo text and the stat of
   * each. /proc/locks holds `locks`. `statted` lists each path stat ran on.
   */
  function system({ locks, fds = {}, grandparentFds = {} }) {
    const files = {
      '/proc/locks': locks,
      [`/proc/${process.pid}/stat`]: `${process.pid} (node) S ${parent} 1 1 0 -1`,
      [`/proc/${parent}/stat`]: `${parent} (node) S ${grandparent} 1 1 0 -1`,
      [`/proc/${grandparent}/stat`]: `${grandparent} (sh) S 1 1 1 0 -1`,
    };
    const stats = { [lockFile]: { dev: disk, ino } };
    const dirs = {};
    for (const [pid, open] of [[parent, fds], [grandparent, grandparentFds]]) {
      dirs[`/proc/${pid}/fd`] = Object.keys(open);
      for (const [fd, { fdinfo, stat }] of Object.entries(open)) {
        files[`/proc/${pid}/fdinfo/${fd}`] = fdinfo;
        stats[`/proc/${pid}/fd/${fd}`] = stat;
      }
    }
    const missing = (path) => Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
    const statted = [];
    return {
      statted,
      readFileSync(path) {
        if (!(path in files)) throw missing(path);
        return files[path];
      },
      readdirSync(path) {
        if (!(path in dirs)) throw missing(path);
        return dirs[path];
      },
      statSync(path, options) {
        assert.deepEqual(options, { bigint: true });
        statted.push(path);
        if (!(path in stats)) throw missing(path);
        if (stats[path] === 'hangs') throw new Error(`stat hung on ${path}`);
        return stats[path];
      },
    };
  }

  const fdStats = (sys) => sys.statted.filter((path) => /^\/proc\/\d+\/fd\//.test(path));

  it('is false when the parent locks a file on another device with the same inode', () => {
    const sys = system({
      locks: `1: FLOCK  ADVISORY  WRITE ${parent} 103:05:917504 0 EOF\n`,
      fds: { 3: { fdinfo: fdinfo(`1: FLOCK  ADVISORY  WRITE ${parent} 103:05:917504 0 EOF`), stat: { dev: other, ino } } },
    });
    assert.equal(heldAbove({}, lockFile, sys), false);
  });

  it('is true when /proc/locks names the parent for this device and inode', () => {
    const sys = system({
      locks: `1: FLOCK  ADVISORY  WRITE ${parent} 103:02:917504 0 EOF\n`,
      fds: { 3: hung },
    });
    assert.equal(heldAbove({}, lockFile, sys), true);
  });

  it('is false when the parent holds a POSIX lock on the lock file', () => {
    const sys = system({
      locks: `1: POSIX  ADVISORY  WRITE ${parent} 103:02:917504 0 EOF\n`,
      fds: { 3: { fdinfo: fdinfo(`1: POSIX  ADVISORY  WRITE ${parent} 103:02:917504 0 EOF`), stat: { dev: disk, ino } } },
    });
    assert.equal(heldAbove({}, lockFile, sys), false);
  });

  it('is false when the parent holds an OFD lock on the lock file', () => {
    const sys = system({
      locks: '1: OFDLCK ADVISORY  WRITE -1 103:02:917504 0 EOF\n',
      fds: { 3: { fdinfo: fdinfo('1: OFDLCK ADVISORY  WRITE -1 103:02:917504 0 EOF'), stat: { dev: disk, ino } } },
    });
    assert.equal(heldAbove({}, lockFile, sys), false);
  });

  it('is true when the holder in /proc/locks is gone and the parent holds the lock through its open file', () => {
    const sys = system({
      locks: '1: FLOCK  ADVISORY  WRITE 99999 103:02:917504 0 EOF\n',
      fds: { 3: { fdinfo: fdinfo('1: FLOCK  ADVISORY  WRITE 99999 103:02:917504 0 EOF'), stat: { dev: disk, ino } } },
    });
    assert.equal(heldAbove({}, lockFile, sys), true);
  });

  it('is false when the gone holder locked the same inode on another device', () => {
    const sys = system({
      locks: '1: FLOCK  ADVISORY  WRITE 99999 103:05:917504 0 EOF\n',
      fds: { 3: { fdinfo: fdinfo('1: FLOCK  ADVISORY  WRITE 99999 103:05:917504 0 EOF'), stat: { dev: other, ino } } },
    });
    assert.equal(heldAbove({}, lockFile, sys), false);
  });

  it('is true through the open file where /proc/locks shows another device than stat, as on a btrfs subvolume', () => {
    const sys = system({
      locks: '1: FLOCK  ADVISORY  WRITE 99999 00:2f:917504 0 EOF\n',
      fds: { 3: { fdinfo: fdinfo('1: FLOCK  ADVISORY  WRITE 99999 00:2f:917504 0 EOF'), stat: { dev: disk, ino } } },
    });
    assert.equal(heldAbove({}, lockFile, sys), true);
  });

  it('finds the btrfs holder in the grandparent, and stats only its open file that holds the lock', () => {
    const sys = system({
      locks: '1: FLOCK  ADVISORY  WRITE 99999 00:2f:917504 0 EOF\n',
      fds: { 4: hung },
      grandparentFds: {
        5: hung,
        7: { fdinfo: fdinfo('1: FLOCK  ADVISORY  WRITE 99999 00:2f:917504 0 EOF'), stat: { dev: disk, ino } },
      },
    });
    assert.equal(heldAbove({}, lockFile, sys), true);
    assert.deepEqual(fdStats(sys), [`/proc/${grandparent}/fd/7`]);
  });

  it('stats no open file of an ancestor when no one holds the lock', () => {
    const sys = system({
      locks: '1: FLOCK  ADVISORY  WRITE 777 00:7d:12 0 EOF\n',
      fds: {
        3: hung,
        4: { fdinfo: fdinfo(), stat: { dev: disk, ino } },
        5: { fdinfo: fdinfo('1: FLOCK  ADVISORY  WRITE 777 00:7d:12 0 EOF'), stat: { dev: other, ino: 12n } },
        6: { fdinfo: fdinfo('1: POSIX  ADVISORY  WRITE 4242 103:02:917504 0 EOF'), stat: { dev: disk, ino } },
      },
      grandparentFds: { 8: hung },
    });
    assert.equal(heldAbove({}, lockFile, sys), false);
    assert.deepEqual(fdStats(sys), []);
  });
});

describe('parentPid', () => {
  it('reads past a command name that holds spaces and parentheses', () => {
    assert.equal(parentPid('31 (node (x) y) S 17 31 31 0 -1'), 17);
  });
});

describe('projectName', () => {
  const dir = suiteFolder('heavy-lock-name-');
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  const git = (cwd, ...args) => {
    const result = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.stderr);
  };

  it('is the folder name of the main checkout, also in a worktree', () => {
    const main = join(dir, 'project');
    mkdirSync(main);
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'commit', '-q', '--allow-empty', '-m', 'Start');
    git(main, 'worktree', 'add', '-q', join(dir, 'project-wt'));
    assert.equal(projectName(main), 'project');
    assert.equal(projectName(join(dir, 'project-wt')), 'project');
  });

  it('is the folder name outside a repository', () => {
    const plain = join(dir, 'plain');
    mkdirSync(plain);
    assert.equal(projectName(plain), 'plain');
  });
});

describe('heldAbove', () => {
  const dir = suiteFolder('heavy-lock-');
  const lock = join(dir, 'heavy.lock');
  before(() => writeFileSync(lock, ''));

  const probe = `import { heldAbove } from ${JSON.stringify(MODULE)};
    process.stdout.write(String(heldAbove({}, ${JSON.stringify(lock)})));`;
  const node = ['node', '--input-type=module', '-e', probe];

  it('is true where a job that holds the lock set the variable', () => {
    assert.equal(heldAbove({ [HELD]: lock }, lock), true);
  });

  it('is true under a flock on the file by hand, so a nested job cannot deadlock', () => {
    const result = spawnSync('flock', ['--nonblock', lock, ...node], { encoding: 'utf8' });
    assert.equal(result.stdout, 'true', result.stderr);
  });

  it('is false where nobody above holds it', () => {
    const result = spawnSync(node[0], node.slice(1), { encoding: 'utf8' });
    assert.equal(result.stdout, 'false', result.stderr);
  });
});

describe('the heavy-lock command', { skip: spawnSync('flock', ['--version']).error && 'flock was not found' }, () => {
  const dir = suiteFolder('heavy-lock-cli-');
  const lock = join(dir, 'heavy.lock');
  // No HELD from a verify that runs these tests, so the command takes its own lock.
  // HOME in the suite folder, so a run that ignored HEAVY_LOCK_FILE could not reach the user's real lock.
  const env = { ...process.env, [HELD]: '', HEAVY_LOCK_FILE: lock, HOME: join(dir, 'home') };
  const heavyLock = (args, extra = {}) =>
    spawnSync('node', [MODULE, ...args], { env: { ...env, ...extra }, encoding: 'utf8' });

  it("returns the job's own status, also 75, and reports no timeout", () => {
    const result = heavyLock(['sh', '-c', 'exit 75']);
    assert.equal(result.status, 75, result.stderr);
    assert.doesNotMatch(result.stderr, /gave up/);
  });

  it('holds the lock while the job runs', () => {
    const result = heavyLock(['sh', '-c', `flock --nonblock ${lock} true; echo $?`]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '1');
  });

  it('keeps the lock file out of the job, so a process that the job leaves behind holds no lock', () => {
    const result = heavyLock(['sh', '-c', `ls -l /proc/$$/fd | grep -c ${lock}; true`]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '0');
  });

  it('holds the lock until the job ends, also when the command is stopped first', async () => {
    const started = join(dir, 'job-started');
    const go = join(dir, 'job-go');
    const mark = join(dir, 'job-ended');
    const killed = join(dir, 'job-killed');
    // The job runs under the lock, so it starts only after the command took the lock.
    // It ends when the test writes `go`, and not after a time that a busy machine can outrun.
    // It also ends when the test folder is gone, or after 30 s, so a test that fails leaves no job behind.
    // It records a signal that ends it early, so the test can name that cause.
    const job =
      `trap 'touch ${killed}; exit 143' HUP INT TERM; touch ${started}; i=0; ` +
      `while [ ! -e ${go} ] && [ -d ${dir} ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i + 1)); done; touch ${mark}`;
    const command = spawn('node', [MODULE, 'sh', '-c', job], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    command.stderr.on('data', (chunk) => (stderr += chunk));
    let ended;
    command.once('exit', (code, signal) => (ended = signal ?? `status ${code}`));
    const closed = new Promise((resolve) => command.once('close', resolve));
    const deadline = Date.now() + 10_000;
    try {
      while (!existsSync(started)) {
        if (ended !== undefined) {
          // Let the rest of its stderr arrive.
          await Promise.race([closed, sleep(1000, undefined, { ref: false })]);
          assert.fail(`the command ended with ${ended} before the job started. Its stderr: ${stderr.trim() || '(none)'}`);
        }
        if (Date.now() > deadline) assert.fail('the job did not start within 10 s');
        await sleep(20);
      }
      // Stop the command, and not the job.
      command.kill('SIGTERM');
      const stopBy = Date.now() + 10_000;
      while (ended === undefined) {
        if (Date.now() > stopBy) assert.fail('the command did not end within 10 s of SIGTERM');
        await sleep(20);
      }
      assert.equal(existsSync(killed), false, 'the job got a signal and ended early');
      assert.equal(existsSync(mark), false, 'the job ended before the test let it');
      assert.equal(spawnSync('flock', ['--nonblock', lock, 'true']).status, 1, 'the lock was free while the job ran');
      writeFileSync(go, '');
      // A flock that waits gets the lock only after the job ended.
      assert.equal(spawnSync('flock', ['--wait', '10', lock, 'true']).status, 0);
      assert.equal(existsSync(killed), false, 'the job got a signal and ended early');
      assert.equal(existsSync(mark), true, 'the job did not end as the test let it');
    } finally {
      writeFileSync(go, '');
      if (ended === undefined) command.kill('SIGKILL');
      // Wait up to 2 s for the job to end. Its stderr closes when the command and the job are gone,
      // so the job neither outlives the test folder nor keeps the test run open.
      await Promise.race([closed, sleep(2000, undefined, { ref: false })]);
    }
  });

  it('sees its own holder above a job that lost the variable', () => {
    const probe = `import { heldAbove } from ${JSON.stringify(MODULE)};
      process.stdout.write(String(heldAbove({}, ${JSON.stringify(lock)})));`;
    const result = heavyLock(['node', '--input-type=module', '-e', probe]);
    assert.equal(result.stdout, 'true', result.stderr);
  });

  it('runs on a lock file it may only read', () => {
    const readOnly = join(dir, 'read-only.lock');
    writeFileSync(readOnly, '');
    chmodSync(readOnly, 0o444);
    const result = heavyLock(['true'], { HEAVY_LOCK_FILE: readOnly });
    assert.equal(result.status, 0, result.stderr);
  });

  it('sees no holder above a process that only has the lock file open', async () => {
    const stop = await holdLock(lock);
    try {
      const probe = `import { heldAbove } from ${JSON.stringify(MODULE)};
        process.stdout.write(String(heldAbove({}, ${JSON.stringify(lock)})));`;
      // The shell stays as the parent, with the lock file open and no lock.
      const script = `exec 3<${lock}; node --input-type=module -e "$0"; :`;
      const result = spawnSync('sh', ['-c', script, probe], { encoding: 'utf8' });
      assert.equal(result.stdout, 'false', result.stderr);
    } finally {
      stop();
    }
  });

  for (const [wait, words] of [
    ['1', '1 second'],
    ['0', '0 seconds'],
  ]) {
    it(`gives up after a wait of ${words} when another job holds the lock, and runs nothing`, async () => {
      const release = await holdLock(lock);
      try {
        const marker = join(dir, 'ran');
        const result = heavyLock(['sh', '-c', `touch ${marker}`], { HEAVY_LOCK_WAIT_SECONDS: wait });
        assert.equal(result.status, 75, result.stderr);
        assert.ok(result.stderr.includes(`gave up after ${words}. Nothing ran.`), result.stderr);
        assert.equal(existsSync(marker), false);
      } finally {
        release();
      }
    });
  }
});

describe('unsafeReason', () => {
  const me = 1000;
  const stat = (kind, fields = {}) => ({
    isDirectory: () => kind === 'folder',
    isFile: () => kind === 'file',
    isSymbolicLink: () => kind === 'link',
    uid: me,
    mode: 0o700,
    ...fields,
  });

  it('is undefined for a folder or file of this user that no other user can write', () => {
    assert.equal(unsafeReason(stat('folder'), 'folder', me), undefined);
    assert.equal(unsafeReason(stat('file', { mode: 0o644 }), 'file', me), undefined);
  });

  it('names another owner, a mode that lets others write, a link and the wrong kind', () => {
    assert.equal(unsafeReason(stat('folder', { uid: 0 }), 'folder', me), 'belongs to another user, uid 0');
    assert.equal(unsafeReason(stat('file', { mode: 0o620 }), 'file', me), 'can be written by other users');
    assert.equal(unsafeReason(stat('folder', { mode: 0o702 }), 'folder', me), 'can be written by other users');
    assert.equal(unsafeReason(stat('link'), 'folder', me), 'is a link');
    assert.equal(unsafeReason(stat('file'), 'folder', me), 'is no folder');
    assert.equal(unsafeReason(stat('folder'), 'file', me), 'is no regular file');
  });

  it('checks only the kind where the system has no uid', () => {
    assert.equal(unsafeReason(stat('folder', { uid: 0, mode: 0o777 }), 'folder', null), undefined);
    assert.equal(unsafeReason(stat('link'), 'folder', null), 'is a link');
  });
});

describe('the machine-wide lock', { skip: spawnSync('flock', ['--version']).error && 'flock was not found' }, () => {
  const dir = suiteFolder('heavy-lock-machine-');
  /**
   * The environment of a run with HOME at `home` in the suite folder, so no
   * test takes the real lock under the user's ~/.cache. It names no
   * HEAVY_LOCK_FILE, no HELD from a verify that runs these tests, and no git
   * variable that points git at another repository.
   */
  const envAt = (home) => ({
    ...Object.fromEntries(
      Object.entries(process.env).filter(([name]) => name !== 'HEAVY_LOCK_FILE' && !name.startsWith('GIT_')),
    ),
    HOME: join(dir, home),
    [HELD]: '',
  });
  const machineLock = (home) => join(dir, home, '.cache', 'fstack-heavy-lock', 'heavy.lock');
  const run = (home, args, extra = {}, script = MODULE) =>
    spawnSync(process.execPath, [script, ...args], { env: { ...envAt(home), ...extra }, encoding: 'utf8' });

  /** A git repository named `name`, with a copy of heavy-lock.mjs in its scripts folder, as a project has. */
  function project(name) {
    const scripts = join(dir, name, 'scripts');
    mkdirSync(scripts, { recursive: true });
    const init = spawnSync('git', ['init', '-q', join(dir, name)], { env: envAt('home'), encoding: 'utf8' });
    if (init.status !== 0) throw new Error(init.stderr);
    copyFileSync(MODULE, join(scripts, 'heavy-lock.mjs'));
    return join(scripts, 'heavy-lock.mjs');
  }

  /** Starts `script` with `args` in the background, and keeps its stderr and its end. */
  function start(script, args, extra = {}) {
    const child = spawn(process.execPath, [script, ...args], {
      env: { ...envAt('home'), ...extra },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    const job = { child, stderr: '', ended: undefined };
    child.stderr.on('data', (chunk) => (job.stderr += chunk));
    child.once('exit', (code, signal) => (job.ended = signal ?? code));
    job.closed = new Promise((resolve) => child.once('close', (code, signal) => resolve(signal ?? code)));
    job.stop = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    };
    return job;
  }

  /** Waits until `done()` is true. Fails with `failure` when `job` ends first, or after 10 s. */
  async function until(done, job, failure) {
    const deadline = Date.now() + 10_000;
    while (!done()) {
      if (job.ended !== undefined) {
        const status = await job.closed;
        assert.fail(`${failure}: it ended with ${status}. Its stderr: ${job.stderr.trim() || '(none)'}`);
      }
      if (Date.now() > deadline) assert.fail(`${failure} within 10 s. Its stderr: ${job.stderr.trim() || '(none)'}`);
      await sleep(20);
    }
  }

  it('makes a job of a second project wait for the job of the first', async () => {
    const first = project('project-a');
    const second = project('project-b');
    // Two projects, so a lock per project would be two locks.
    assert.equal(projectName(dirname(first)), 'project-a');
    assert.equal(projectName(dirname(second)), 'project-b');
    const go = join(dir, 'go');
    const startedA = join(dir, 'started-a');
    const endedA = join(dir, 'ended-a');
    const ranB = join(dir, 'ran-b');
    // The first job ends when the test writes `go`, and not after a time that a busy machine can outrun.
    // It also ends when the test folder is gone, or after 30 s, so a test that fails leaves no job behind.
    const jobA =
      `touch ${startedA}; i=0; ` +
      `while [ ! -e ${go} ] && [ -d ${dir} ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i + 1)); done; touch ${endedA}`;
    const a = start(first, ['sh', '-c', jobA]);
    let b;
    try {
      await until(() => existsSync(startedA), a, 'the first job did not start');
      // The second job marks that it ran, and fails when it runs before the first ended.
      b = start(second, ['sh', '-c', `[ -e ${endedA} ] && touch ${ranB}`], { HEAVY_LOCK_WAIT_SECONDS: '30' });
      await until(() => b.stderr.includes('Waiting for it'), b, 'the second job did not wait for the first');
      assert.ok(b.stderr.includes(`another heavy job holds ${machineLock('home')}.`), b.stderr);
      assert.equal(existsSync(ranB), false, 'the second job ran while the first held the lock');
      writeFileSync(go, '');
      assert.equal(await a.closed, 0, a.stderr);
      assert.equal(await b.closed, 0, b.stderr);
      assert.equal(existsSync(ranB), true, 'the second job did not run after the first ended');
    } finally {
      writeFileSync(go, '');
      a.stop();
      b?.stop();
      await Promise.all([a.closed, b?.closed]);
    }
  });

  it('makes its folder with mode 700 and its file with mode 600, also under a umask that lets others write', () => {
    const result = run('home-new', ['true']);
    assert.equal(result.status, 0, result.stderr);
    // spawnSync cannot set a umask, so a shell sets it for a second home.
    const loose = spawnSync('sh', ['-c', 'umask 000; exec "$0" "$@"', process.execPath, MODULE, 'true'], {
      env: envAt('home-umask'),
      encoding: 'utf8',
    });
    assert.equal(loose.status, 0, loose.stderr);
    for (const home of ['home-new', 'home-umask']) {
      assert.equal(statSync(dirname(machineLock(home))).mode & 0o777, 0o700, home);
      assert.equal(statSync(machineLock(home)).mode & 0o777, 0o600, home);
    }
  });

  it('takes the path of HEAVY_LOCK_FILE instead, and makes no machine-wide lock', () => {
    const own = join(dir, 'own.lock');
    const result = run('home-own', ['sh', '-c', `flock --nonblock ${own} true; echo $?`], { HEAVY_LOCK_FILE: own });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '1', 'the lock at HEAVY_LOCK_FILE was free while the job ran');
    assert.equal(existsSync(dirname(machineLock('home-own'))), false);
  });

  for (const [what, prepare, reason] of [
    [
      'a folder that other users can write',
      (folder) => {
        mkdirSync(folder, { recursive: true });
        chmodSync(folder, 0o777);
      },
      `the folder FOLDER can be written by other users`,
    ],
    [
      'a folder that is a link',
      (folder) => {
        const real = `${folder}-real`;
        mkdirSync(real, { recursive: true, mode: 0o700 });
        symlinkSync(real, folder);
      },
      `the folder FOLDER is a link`,
    ],
    [
      'a folder that is a link to a missing folder, and makes no folder where it points',
      (folder) => {
        mkdirSync(dirname(folder), { recursive: true });
        symlinkSync(`${folder}-target`, folder);
      },
      `the folder FOLDER is a link`,
    ],
    [
      'a lock file that other users can write',
      (folder) => {
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        writeFileSync(join(folder, 'heavy.lock'), '');
        chmodSync(join(folder, 'heavy.lock'), 0o666);
      },
      'it can be written by other users',
    ],
    [
      'a lock file that is a link, and creates no file where it points',
      (folder) => {
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        symlinkSync(`${folder}-target`, join(folder, 'heavy.lock'));
      },
      'it is a link',
    ],
  ]) {
    it(`refuses ${what}, and runs nothing`, () => {
      const home = `home-${randomUUID().slice(0, 8)}`;
      const folder = dirname(machineLock(home));
      prepare(folder);
      const marker = join(dir, home, 'ran');
      const result = run(home, ['sh', '-c', `touch ${marker}`]);
      assert.equal(result.status, 1, result.stderr);
      const said = `heavy-lock: could not open ${machineLock(home)}: ${reason.replace('FOLDER', folder)}. Nothing ran.`;
      assert.ok(result.stderr.includes(said), result.stderr);
      assert.match(result.stderr, /Fix them, or set HEAVY_LOCK_FILE\./);
      assert.equal(existsSync(marker), false);
      assert.equal(existsSync(`${folder}-target`), false);
    });
  }
});

describe('a job that cannot start', { skip: spawnSync('flock', ['--version']).error && 'flock was not found' }, () => {
  const dir = suiteFolder('heavy-lock-start-');
  const lock = join(dir, 'heavy.lock');
  const missing = join(dir, 'no-such-job');
  /** A folder for PATH that holds only flock, so sh is not found. */
  const onlyFlock = join(dir, 'only-flock');
  const empty = join(dir, 'empty');
  before(() => {
    mkdirSync(onlyFlock);
    const flockPath = spawnSync('sh', ['-c', 'command -v flock'], { encoding: 'utf8' }).stdout.trim();
    symlinkSync(flockPath, join(onlyFlock, 'flock'));
    mkdirSync(empty);
  });
  // HOME in the suite folder, so a run that ignored HEAVY_LOCK_FILE could not reach the user's real lock.
  const env = { ...process.env, [HELD]: '', HEAVY_LOCK_FILE: lock, HOME: join(dir, 'home') };
  /** Runs the command with an absolute node, so PATH can leave out everything else. */
  const heavyLock = (args, extra = {}) =>
    spawnSync(process.execPath, [MODULE, ...args], { env: { ...env, ...extra }, encoding: 'utf8' });

  it('names the job and ENOENT, and exits 127, when sh is not on PATH', () => {
    const marker = join(dir, 'ran-without-sh');
    const result = heavyLock([process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, '')`], {
      PATH: onlyFlock,
    });
    assert.equal(result.status, 127, result.stderr);
    assert.match(result.stderr, /heavy-lock: could not start sh to run the job `.*node -e .*`: ENOENT\. Nothing ran\./);
    assert.equal(existsSync(marker), false);
  });

  it('names the job and ENOENT, and exits 127, when the job does not exist and flock is not on PATH', () => {
    const result = heavyLock([missing, 'an-argument'], { PATH: empty });
    assert.equal(result.status, 127, result.stderr);
    assert.match(result.stderr, /flock was not found/);
    assert.ok(result.stderr.includes(`heavy-lock: could not start the job \`${missing} an-argument\`: ENOENT. Nothing ran.`), result.stderr);
  });

  it('names the job and ENOENT, and exits 127, when the job does not exist and a job above holds the lock', () => {
    const result = heavyLock([missing], { [HELD]: lock });
    assert.equal(result.status, 127, result.stderr);
    assert.ok(result.stderr.includes(`heavy-lock: could not start the job \`${missing}\`: ENOENT. Nothing ran.`), result.stderr);
  });

  it('names flock and E2BIG, and exits 127, when the environment is too large to start a program', { skip: process.platform !== 'linux' && 'the size limit of one variable is Linux only' }, () => {
    // Linux refuses any one variable over 128 KiB. The probe grows the environment only after node started.
    const probe = `process.env.HEAVY_LOCK_TOO_BIG = 'x'.repeat(200_000);
      const { underLock } = await import(${JSON.stringify(MODULE)});
      process.exit(underLock('true', []));`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { env, encoding: 'utf8' });
    assert.equal(result.status, 127, result.stderr);
    assert.match(result.stderr, /heavy-lock: could not start flock to take the lock for the job `true`: E2BIG\. Nothing ran\./);
    assert.doesNotMatch(result.stderr, /flock was not found/);
  });

  it('keeps the shell\'s own message and status 127 for a job that does not exist under the lock', () => {
    const result = heavyLock([missing]);
    assert.equal(result.status, 127, result.stderr);
    assert.ok(result.stderr.includes('no-such-job'), result.stderr);
  });

  it("keeps the job's own status when it starts and fails, and 0 when it succeeds", () => {
    assert.equal(heavyLock(['sh', '-c', 'exit 3']).status, 3);
    assert.equal(heavyLock(['sh', '-c', 'exit 3'], { [HELD]: lock }).status, 3);
    // No flock on PATH, so the job runs without the lock.
    assert.equal(heavyLock(['/bin/sh', '-c', 'exit 3'], { PATH: empty }).status, 3);
    const ok = heavyLock(['true']);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stderr, '');
  });
});

describe('a job that a signal ends', { skip: spawnSync('flock', ['--version']).error && 'flock was not found' }, () => {
  const dir = suiteFolder('heavy-lock-signal-');
  const lock = join(dir, 'heavy.lock');
  const empty = join(dir, 'empty');
  before(() => mkdirSync(empty));
  // HOME in the suite folder, so a run that ignored HEAVY_LOCK_FILE could not reach the user's real lock.
  const env = { ...process.env, [HELD]: '', HEAVY_LOCK_FILE: lock, HOME: join(dir, 'home') };
  const heavyLock = (args, extra = {}) =>
    spawnSync(process.execPath, [MODULE, ...args], { env: { ...env, ...extra }, encoding: 'utf8' });
  /** A job that ends itself with `signal`, so no test waits for a kill from outside. */
  const killsItself = (signal, sh = 'sh') => [sh, '-c', `kill -s ${signal} $$`];
  const ended = (job, signal, status) => `heavy-lock: ${job} was ended by ${signal}, so heavy-lock exits ${status}.`;

  for (const [path, extra, sh, locked] of [
    ['under the lock', {}, 'sh', true],
    ['when a job above holds the lock', { [HELD]: lock }, 'sh', false],
    ['when flock is not on PATH', { PATH: empty }, '/bin/sh', false],
  ]) {
    it(`names the signal and exits 128 plus its number ${path}`, () => {
      for (const [signal, status] of [['TERM', 143], ['KILL', 137], ['INT', 130]]) {
        const result = heavyLock(killsItself(signal, sh), extra);
        assert.equal(result.status, status, result.stderr);
        assert.ok(result.stderr.includes(ended(`the job \`${sh} -c kill -s ${signal} $$\``, `SIG${signal}`, status)), result.stderr);
      }
    });

    it(`says nothing of a signal for a job that exits 3 by itself ${path}`, () => {
      const result = heavyLock([sh, '-c', 'exit 3'], extra);
      assert.equal(result.status, 3, result.stderr);
      assert.doesNotMatch(result.stderr, /ended by/);
    });

    if (locked) {
      it(`reads a job that exits 130 by itself as ended by SIGINT ${path}, as the header says, because sh gives both the same status`, () => {
        const result = heavyLock([sh, '-c', 'exit 130'], extra);
        assert.equal(result.status, 130, result.stderr);
        assert.ok(result.stderr.includes(ended(`the job \`${sh} -c exit 130\``, 'SIGINT', 130)), result.stderr);
      });
    } else {
      it(`says nothing of a signal for a job that exits 130 by itself ${path}`, () => {
        const result = heavyLock([sh, '-c', 'exit 130'], extra);
        assert.equal(result.status, 130, result.stderr);
        assert.doesNotMatch(result.stderr, /ended by/);
      });
    }
  }

  it('names the signal when it ends the sh that holds the lock for the job', () => {
    // The job's parent is that sh. The job ends at once, with status 0.
    const result = heavyLock(['sh', '-c', 'kill -s TERM $PPID']);
    assert.equal(result.status, 143, result.stderr);
    assert.ok(result.stderr.includes(ended('the sh that ran the job `sh -c kill -s TERM $PPID`', 'SIGTERM', 143)), result.stderr);
  });

  it('names the signal when it ends flock while flock waits for the lock, and runs nothing', async () => {
    const stop = await holdLock(lock);
    const marker = join(dir, 'ran');
    const command = spawn(process.execPath, [MODULE, 'sh', '-c', `touch ${marker}`], {
      env: { ...env, HEAVY_LOCK_WAIT_SECONDS: '30' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    command.stderr.on('data', (chunk) => (stderr += chunk));
    const exited = new Promise((resolve) => command.once('close', (code, signal) => resolve(signal ?? code)));
    try {
      // The flock that waits is a child of the command, and the only one.
      const waiting = () =>
        readdirSync('/proc')
          .filter((name) => /^\d+$/.test(name))
          .find((pid) => {
            try {
              const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
              return parentPid(stat) === command.pid && stat.includes('(flock)');
            } catch {
              return false;
            }
          });
      const deadline = Date.now() + 10_000;
      let flock;
      while (!(flock = waiting()) || !stderr.includes('Waiting for it')) {
        if (Date.now() > deadline) assert.fail(`flock did not wait within 10 s. The command's stderr: ${stderr.trim() || '(none)'}`);
        await sleep(20);
      }
      process.kill(Number(flock), 'SIGTERM');
      assert.equal(await exited, 143, stderr);
      assert.ok(stderr.includes(ended(`flock, which waited for the lock for the job \`sh -c touch ${marker}\`,`, 'SIGTERM', 143) + ' Nothing ran.'), stderr);
      assert.equal(existsSync(marker), false);
    } finally {
      stop();
      if (command.exitCode === null && command.signalCode === null) command.kill('SIGKILL');
    }
  });
});
