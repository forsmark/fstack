#!/usr/bin/env node
/**
 * Check and test the repository.
 *
 *   node scripts/verify.mjs                            everything
 *   node scripts/verify.mjs --affected [--base <ref>]  the same checks, and only
 *                                                      the tests that the changes
 *                                                      since <ref> can reach
 *   node scripts/verify.mjs --affected --list          the list alone: each
 *                                                      changed file, the rule it
 *                                                      matched, and the commands
 *                                                      a run starts. It runs
 *                                                      nothing.
 *
 * At the end of its work, a subagent runs `--affected --list` and puts the
 * list in its report. Then it runs `--affected` once. `--affected` refuses to
 * run until `--list` printed the same list: the same base, the same changed
 * files and the same commands. Every run prints the list again before it starts
 * a command. The full run needs no list. It runs once per batch, before a
 * release. The scope rules live in verify/affected.mjs.
 *
 * When the project vendored the spec checks at tools/spec-checks/bin/spec-checks,
 * a run also starts `spec-checks verify`, after CONFIG.checks and before the
 * tests. A project with openspec/checks.json and without that file fails
 * before any command. A project with neither starts nothing for them.
 *
 * A run that passes on a clean tree leaves a record, so a later merge step can
 * skip its own run. See verify/record.mjs.
 *
 * Before any command, a run checks the protected configs: it fails when the
 * branch changes a lint, format or compiler config, the spec checks' CLI or
 * the keys of their config that turn them off, this guard, or the modules this
 * file runs before any check, without the owner's approval. The list prints what changed and each approval. It runs
 * the merge base's copy of verify/protected-configs.mjs, so a branch that
 * changes the check does not change its own run. This file is the branch's
 * own, so the session that merges also runs that check from the base. A git
 * command that verify or the check needs and that fails, such as the merge
 * base, the changed files or the base's copy of the check, fails the run, and
 * the run names it. A branch whose merge base lacks the list of protected
 * configs adopts the check only while the base lacks it too. When the base
 * holds it, the branch forked before the base adopted the check, and this
 * file fails the run until the branch merges the base in. Such a branch can
 * carry an older verify.mjs that checks no protected config. Then its own run
 * passes, and only the check before the merge, run from the base, stops it.
 * See verify/protected-configs.mjs.
 *
 * Each run also puts the merge hook in place: it runs the committed copy of
 * verify/merge-hook.sh at CONFIG.base with --install, from a temporary folder.
 * A run with another --base installs nothing. The
 * install writes the hook into the clone's own hooks folder, which every
 * worktree shares, and sets merge.ff=false. It prints only what it changed. So
 * a fresh clone, or one with an older copy, gets the current hook at its first
 * verify, and a branch cannot install its own copy. When the hook cannot run,
 * such as with core.hooksPath set and no hook there that calls it, the run
 * says so and names the install command, and goes on. These lines are no part
 * of the affected list. A base without the hook installs nothing.
 *
 * Then it checks the frozen tests: it fails when the branch changes or removes
 * a line of a test that a red step froze, a commit with a `Red-step: <test
 * file>` trailer, without the owner's approval. The list names each frozen test
 * with the commit that froze it. See verify/frozen-tests.mjs.
 *
 * A project edits CONFIG. Keep the rest, and keep the next line: the fstack
 * audit reads it to tell this copy from an older one. The line is a hash of
 * the template's code, without its comments. When you merge in a newer
 * template, take its line too.
 * fstack template 57d0bfed18b6
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { holdHeavyLock } from './heavy-lock.mjs';
import { packageOf, PROJECTS, ruleOf, SCRIPTS_DIR, scopeOf } from './verify/affected.mjs';
import { checkFrozenTests, describeFrozen } from './verify/frozen-tests.mjs';
import { recordOf, snapshot, writeRecord } from './verify/record.mjs';

const CONFIG = {
  /**
   * The ref that work merges into: 'main' when branches merge locally,
   * 'origin/main' when they merge through pull requests. `--base` overrides it.
   */
  base: 'main',
  /**
   * The checks that run before the tests, in order, on the whole repository.
   * The first that fails stops the run. Leave the spec checks out: verify runs
   * them after these by itself, when the project has SPEC_CHECKS.
   *
   * pnpm 12 installs before it runs a script when package.json and the lockfile
   * differ. That install rewrites pnpm-lock.yaml and node_modules, can need the
   * network, and fails on a dependency that cannot be installed. A changed
   * lockfile also leaves the tree dirty, so verify records no pass. A check or
   * test that runs a script against a package.json the lockfile does not match,
   * such as a test of a check that refuses a runtime dependency, runs
   * ['pnpm', '--config.verify-deps-before-run=false', 'run', '<script>'].
   */
  checks: [
    // PROJECT: add the lint step, for example ['pnpm', 'turbo', 'run', 'lint'].
    // PROJECT: add the typecheck step, for example ['pnpm', 'turbo', 'run', 'typecheck'].
  ],
  /** Every test of every workspace package. */
  testAll: ['pnpm', 'turbo', 'run', 'test'],
  /**
   * The tests of the packages that the filters select. A filter is
   * `...[<commit>]` for the packages changed since that commit and their
   * dependents, or a package name. turbo and `pnpm --filter` read the same syntax.
   * verify/record.test.mjs checks for this syntax. A project that passes no
   * filters changes that check too. With PROJECTS set in verify/affected.mjs,
   * each filter is the name of a project, and a runner such as Vitest selects
   * it with `--project=<name>`. references/vitest.md in the skill shows how.
   */
  testFiltered: (filters) => [
    'pnpm',
    'turbo',
    'run',
    'test',
    ...filters.map((filter) => `--filter=${filter}`),
  ],
  /** The tests of SCRIPTS_DIR. The workspace's test runner never sees them. */
  testScripts: ['node', '--test', `${SCRIPTS_DIR}/**/*.test.mjs`],
};

const args = process.argv.slice(2);
const affected = args.includes('--affected');
const isListOnly = args.includes('--list');
const baseJoined = args.find((arg) => arg.startsWith('--base='));
const baseValue = baseJoined
  ? baseJoined.slice('--base='.length)
  : args.includes('--base')
    ? args[args.indexOf('--base') + 1]
    : CONFIG.base;
if (!baseValue || baseValue.startsWith('--')) {
  console.error('verify: --base needs a ref, such as --base main.');
  process.exit(1);
}
const base = baseValue;

/**
 * The root of the checkout. Every command starts here, so a run from a
 * subfolder starts the same commands, and a glob such as the script tests'
 * matches the same files.
 */
const TOP =
  spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).stdout?.trim() ||
  process.cwd();

const run = ([cmd, ...args]) => spawnSync(cmd, args, { cwd: TOP, stdio: 'inherit' }).status ?? 1;

// Take the snapshot before verify reads the changes. holdHeavyLock below starts
// this script again under the lock. That run takes its own snapshot under the
// lock. The tree can change while a run waits.
const before = snapshot(process.cwd(), base);

/** A git command from the root, with room for a large output. */
const gitRun = (args) => spawnSync('git', args, { cwd: TOP, encoding: 'utf8', maxBuffer: 1 << 28 });

/**
 * Fails the run on a git command that verify needs and that failed, and names
 * it with git's reason. `what` says which part of verify needs it.
 */
function gitFailed(args, result, what) {
  const why =
    result.error?.message ??
    (result.stderr ?? '').trim().split('\n').filter(Boolean).pop() ??
    `exit status ${result.status ?? result.signal}`;
  console.error(`verify: ${what}: git ${args.join(' ')} failed: ${why}. verify needs that command, so the run fails.`);
  process.exit(1);
}

/**
 * The output of a git command that verify needs. A failure, or an output
 * larger than the buffer, fails the run: a failed read is no missing file and
 * no change.
 */
function mustGit(args, what) {
  const result = gitRun(args);
  if (result.status === 0 && !result.error) return result.stdout;
  return gitFailed(args, result, what);
}

/**
 * The merge base with `base`. Every run needs it, as the protected configs
 * compare with it. Without it, as in a shallow clone, the run fails. git says
 * "none" by exit status 1, and any other failure fails the run with its
 * command.
 */
function mergeBaseOf() {
  const none = () => {
    console.error(
      `verify: found no common commit with ${base}. Fetch it, or pass --base <ref>. In CI, fetch the whole history, such as with fetch-depth: 0.`,
    );
    process.exit(1);
  };
  const resolve = ['rev-parse', '--verify', '--quiet', `${base}^{commit}`];
  const resolved = gitRun(resolve);
  if (resolved.status === 1 && !resolved.error) none();
  if (resolved.status !== 0 || resolved.error) gitFailed(resolve, resolved, 'the merge base');
  const args = ['merge-base', base, 'HEAD'];
  const merged = gitRun(args);
  if (merged.status === 0 && !merged.error) return merged.stdout.trim();
  if (merged.status === 1 && !merged.error) none();
  return gitFailed(args, merged, 'the merge base');
}

/**
 * The check of the protected configs, as the merge base holds it, loaded from
 * a temporary copy. The branch's own copy runs only when the base has none, on
 * the branch that adopts the check. `ls-tree` lists nothing for a path that the
 * merge base lacks, and fails only when git cannot read it.
 */
async function loadGuard(mergeBase) {
  const folder = join(import.meta.dirname, 'verify');
  const own = relative(TOP, join(folder, 'protected-configs.mjs')).split('\\').join('/');
  const entry = mustGit(['ls-tree', '-z', '--full-tree', mergeBase, '--', own], 'protected configs')
    .split('\0')
    .find((line) => line.slice(line.indexOf('\t') + 1) === own);
  const [, type, blob] = entry ? entry.slice(0, entry.indexOf('\t')).split(' ') : [];
  if (type !== 'blob') return { folder, module: await import('./verify/protected-configs.mjs') };
  const text = mustGit(['cat-file', 'blob', blob], 'protected configs');
  const copy = mkdtempSync(join(tmpdir(), 'verify-guard-'));
  try {
    writeFileSync(join(copy, 'protected-configs.mjs'), text);
    return { folder, module: await import(pathToFileURL(join(copy, 'protected-configs.mjs')).href) };
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

/**
 * The merge base with `base`, and the files changed since it: committed or
 * not, and untracked files too.
 */
function changes() {
  // From the root, with -z: each path is relative to the root and unquoted, also
  // when verify runs in a subfolder or a name holds a character outside ASCII.
  // A failed or cut-short list would test too little, so it fails the run.
  const paths = (cmd) => mustGit([...cmd, '-z'], 'the affected files').split('\0').filter(Boolean);
  const mergeBase = mergeBaseOf();
  // --no-renames lists a moved file at both paths, so the package it left still runs its tests.
  const files = [
    ...new Set([
      ...paths(['diff', '--name-only', '--no-renames', mergeBase]),
      ...paths(['ls-files', '--others', '--exclude-standard']),
    ]),
  ];
  return { mergeBase, files };
}

/** One line that says what an affected run tests. */
function describeScope(scope, files) {
  if (PROJECTS) {
    const projects =
      scope.packages === 'all'
        ? 'every project'
        : scope.extra.length
          ? `the projects ${scope.extra.join(', ')}`
          : 'no project';
    return `verify: affected since ${base}: ${projects}. Script tests: ${scope.scripts ? 'yes' : 'no'}.`;
  }
  const changed = [...new Set(files.map((file) => packageOf(file)).filter(Boolean))];
  const packages =
    scope.packages === 'all'
      ? 'every package'
      : scope.packages === 'changed'
        ? `${changed.join(', ')} and their dependents`
        : 'no package';
  const extra = scope.extra.length ? `, plus ${scope.extra.join(', ')}` : '';
  return `verify: affected since ${base}: ${packages}${extra}. Script tests: ${scope.scripts ? 'yes' : 'no'}.`;
}

/** What one changed file runs, in words, from `ruleOf`. */
function describeFile(file, found) {
  if (found.rule === 'root') {
    const where = PROJECTS ? 'the project folders' : 'the packages';
    return `${file}: every test, as a file outside ${where} can change any of them`;
  }
  const added = [
    ...found.extra.map((name) => `the tests of ${name}`),
    ...(found.scripts && found.rule !== 'scripts' ? ['the script tests'] : []),
  ];
  const own =
    found.rule === 'package'
      ? `the tests of ${found.package} and of each package that depends on it`
      : found.rule === 'project' && found.projects.length > 0
        ? `the tests of the projects ${found.projects.join(', ')}`
        : found.rule === 'scripts'
          ? 'the script tests'
          : null;
  const plus = added.length ? `, plus ${added.join(', ')}, from EXTRA_TESTS` : '';
  if (own) return `${file}: ${own}${plus}`;
  const none =
    found.rule === 'project' ? `PROJECTS runs none for ${found.folder}` : 'NO_TESTS matches it';
  return added.length
    ? `${file}: ${added.join(', ')}, from EXTRA_TESTS`
    : `${file}: no tests, as ${none}`;
}

/** A command as one shell line. An argument that a shell would change goes in quotes. */
const shellLine = (command) =>
  command
    .map((arg) => (/^[\w./:=@%+,-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`))
    .join(' ');

let scope = { packages: 'all', extra: [], scripts: SCRIPTS_DIR !== null };
let mergeBase;
let files = [];
if (affected) {
  const found = changes();
  mergeBase = found.mergeBase;
  files = found.files;
  scope = scopeOf(files);
}

/**
 * The vendored spec-checks CLI, from the root. A copy without it and without
 * openspec/checks.json, such as the scratch repository of
 * verify/record.test.mjs, runs no spec checks.
 */
const SPEC_CHECKS = 'tools/spec-checks/bin/spec-checks';
const hasSpecChecks = existsSync(join(TOP, SPEC_CHECKS));
/** The project opted in to the spec checks, but the CLI is gone, so the run fails. */
const lacksSpecChecks = !hasSpecChecks && existsSync(join(TOP, 'openspec', 'checks.json'));
/** An older copy can run the spec checks from CONFIG.checks. They run once. */
const checksRunSpecChecks = CONFIG.checks.some((command) =>
  command.some((arg) => arg.replace(/^\.\//, '') === SPEC_CHECKS),
);

/**
 * The checks, the spec checks when the project has them, then the tests that
 * the scope selects, in the order they run. The first that fails stops the run.
 */
const commands = [...CONFIG.checks];
if (hasSpecChecks && !checksRunSpecChecks) commands.push(['node', SPEC_CHECKS, 'verify']);
if (scope.packages !== 'none') {
  commands.push(
    scope.packages === 'all'
      ? CONFIG.testAll
      : // The merge base, not `base`: a base that moved on would add the files it changed.
        CONFIG.testFiltered([`...[${mergeBase}]`, ...scope.extra]),
  );
} else if (scope.extra.length > 0) {
  // With PROJECTS set, the projects to test.
  commands.push(CONFIG.testFiltered(scope.extra));
}
if (scope.scripts) commands.push(CONFIG.testScripts);

/** The protected configs, checked in the full and the affected run, with the base's code. */
const protectedBase = affected ? mergeBase : mergeBaseOf();
const { folder: guardFolder, module: protectedConfigs } = await loadGuard(protectedBase);
const guard = protectedConfigs.guardPaths(TOP, guardFolder);
// A check that throws fails the run: a GitFailed with its one line, any other error with its stack.
let configs;
try {
  // With the base, a branch that forked before the base adopted the check fails instead of adopting it.
  configs = protectedConfigs.checkProtectedConfigs({ root: TOP, mergeBase: protectedBase, paths: guard, base });
} catch (error) {
  if (error.name === 'GitFailed') {
    console.error(`verify: protected configs: ${error.message}. The check needs that command, so the run fails.`);
  } else {
    console.error(`verify: protected configs: the check threw, so the run fails.\n${error.stack}`);
  }
  process.exit(1);
}

/** The frozen tests, checked in the full and the affected run, after the protected configs. */
let frozen;
try {
  frozen = checkFrozenTests({ root: TOP, mergeBase: protectedBase, approvals: guard.approvals });
} catch (error) {
  if (error.name === 'GitFailed') {
    console.error(`verify: frozen tests: ${error.message}. The check needs that command, so the run fails.`);
  } else {
    console.error(`verify: frozen tests: the check threw, so the run fails.\n${error.stack}`);
  }
  process.exit(1);
}

/** The source of the merge hook, from the root. */
const MERGE_HOOK = relative(TOP, join(import.meta.dirname, 'verify', 'merge-hook.sh')).split('\\').join('/');

/**
 * Installs the base's copy of the merge hook with its own --install, and
 * prints what the install says. The copy of CONFIG.base, not the branch's,
 * and not that of another --base, such as a stacked task's: the hook guards
 * the merges into CONFIG.base. A base without the hook installs nothing. A
 * failed install fails no run: it says so, and names the command. One process
 * of a run calls it: the one that holds the heavy lock, or the one that needs
 * no lock.
 */
function placeMergeHook() {
  if (base !== CONFIG.base) return;
  const source = gitRun(['cat-file', 'blob', `${base}:${MERGE_HOOK}`]);
  if (source.status !== 0 || source.error) return;
  if (!/^if \[ "\$1" = --install \]; then$/m.test(source.stdout)) {
    console.log(
      `verify: the merge hook of ${base} is older than --install, so verify installs nothing. Merge the template's newer ${MERGE_HOOK} into ${base}, then run \`sh ${MERGE_HOOK} --install\` in the main checkout.`,
    );
    return;
  }
  const copy = mkdtempSync(join(tmpdir(), 'verify-hook-'));
  try {
    writeFileSync(join(copy, 'merge-hook.sh'), source.stdout);
    const installed = spawnSync('sh', [join(copy, 'merge-hook.sh'), '--install'], { cwd: TOP, encoding: 'utf8' });
    const said = `${installed.stdout ?? ''}${installed.stderr ?? ''}`.split('\n').filter(Boolean);
    for (const line of said) console.log(`verify: ${line}`);
    if (installed.status !== 0) {
      console.log(
        `verify: the merge hook is not in place, so a merge into ${base} runs no protected-config check. Run \`sh ${MERGE_HOOK} --install\` in the main checkout, and do what it says.`,
      );
    }
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}
const script = relative(process.cwd(), process.argv[1]);
/** The affected list's command, which an affected run needs again after any change to the branch. */
const LIST_COMMAND = shellLine([
  'node',
  script,
  '--affected',
  '--list',
  ...(base === CONFIG.base ? [] : ['--base', base]),
]);

// The list. An agent reads it before the run, and puts it in its report.
const list = [];
if (affected) {
  list.push(describeScope(scope, files));
  const since = `since the merge base ${mergeBase.slice(0, 12)}`;
  const count = `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
  list.push(
    files.length === 0 ? `verify: no file changed ${since}.` : `verify: ${count} changed ${since}:`,
  );
  for (const file of files) list.push(`  ${describeFile(file, ruleOf(file))}`);
} else {
  list.push('verify: full run: every check and every test.');
}
// After a merge, an affected run needs its list again before it runs.
const again = affected ? `run \`${LIST_COMMAND}\` and then verify again` : 'run verify again';
list.push(...protectedConfigs.describeProtected(configs, guard, { again }));
list.push(...describeFrozen(frozen, guard.approvals));
if (lacksSpecChecks) {
  list.push(
    `verify: spec checks: openspec/checks.json exists, but ${SPEC_CHECKS} does not, so the run fails. Run \`spec-checks vendor\` and commit the copy.`,
  );
}
if (commands.length === 0) list.push('verify: this run starts no command.');
else {
  list.push('verify: this run starts, in order:');
  for (const command of commands) list.push(`  ${shellLine(command)}`);
}

/**
 * The gate: `--list` keeps a hash of the affected list, and `--affected` runs
 * only when its own list has the same hash. The file sits in the checkout's git
 * folder, one for each worktree, so the tree stays clean.
 */
function listedFile() {
  const found = spawnSync('git', ['rev-parse', '--absolute-git-dir'], { encoding: 'utf8' });
  return found.status === 0 ? join(found.stdout.trim(), 'verify-list') : null;
}
const hash = createHash('sha256').update(list.join('\n')).digest('hex');

/** Keeps the hash of the list for the gate. False when it cannot. */
function keepList() {
  const file = listedFile();
  try {
    if (!file) throw new Error('found no git folder');
    writeFileSync(`${file}.tmp`, `${hash}\n`);
    renameSync(`${file}.tmp`, file);
    return true;
  } catch (error) {
    const why = `could not keep the list, so --affected refuses to run: ${error.message}`;
    console.error(`verify: ${why}`);
    return false;
  }
}

/** Whether `--list` printed this list last. Says why not, when it did not. */
function isListed() {
  let listed = null;
  try {
    listed = readFileSync(listedFile() ?? '', 'utf8').trim();
  } catch {
    // No list yet.
  }
  if (listed === hash) return true;
  const why =
    listed === null
      ? 'an affected verify runs only after its list.'
      : 'the changed files, the base or the commands differ from the last list.';
  const next = `Run \`${LIST_COMMAND}\`, read the list, then run this command again.`;
  console.error(`verify: ${why} ${next}`);
  return false;
}

/** Runs the commands in order, and records a pass. Returns the exit status. */
function verifyAll() {
  for (const line of list) console.log(line);

  let status = 0;
  for (const command of commands) {
    status = run(command);
    if (status !== 0) break;
  }

  // Last, so a run that fails or is stopped leaves no record.
  const record = recordOf({
    before,
    after: snapshot(process.cwd(), base),
    status,
    scope: affected ? 'affected' : 'full',
  });
  if (record) {
    try {
      console.log(`verify: recorded the pass in ${writeRecord(record)}`);
    } catch (error) {
      console.log(`verify: could not record the pass: ${error.message}`);
    }
  } else if (status === 0 && before && !before.upToDate) {
    const why = `the branch lacks the newest commit of ${base}, so the merge would hold code that this run did not test`;
    console.log(`verify: recorded nothing, as ${why}. Merge ${base} in, then ${again}.`);
  } else if (status === 0) {
    console.log('verify: recorded nothing, as the tree was not clean or moved during the run');
  }
  return status;
}

// process.exitCode, not process.exit: output to a pipe can still be in a buffer.
if (isListOnly) {
  placeMergeHook();
  for (const line of list) console.log(line);
  if (!configs.ok) {
    // The run would fail on the protected configs, so the list fails too.
    console.log('verify: --list ran nothing. A run starts none of these until the protected configs pass.');
    process.exitCode = 1;
  } else if (!frozen.ok) {
    // The run would fail on a changed frozen test, so the list fails too.
    console.log('verify: --list ran nothing. A run starts none of these until the frozen tests pass.');
    process.exitCode = 1;
  } else if (lacksSpecChecks) {
    // The run would fail on the missing spec-checks CLI, so the list fails too.
    console.log('verify: --list ran nothing. A run starts none of these until the spec-checks CLI is back.');
    process.exitCode = 1;
  } else if (!affected || keepList()) {
    console.log('verify: --list ran nothing. Run the same command without --list to run these.');
  } else {
    process.exitCode = 1;
  }
} else if (affected && !isListed()) {
  placeMergeHook();
  process.exitCode = 1;
} else if (!configs.ok || !frozen.ok || lacksSpecChecks) {
  // A refused config change or frozen test, or a missing spec-checks CLI, fails the run before it waits for the lock.
  placeMergeHook();
  for (const line of list) console.log(line);
  process.exitCode = 1;
} else {
  // After the gate, so a refused run does not wait for the lock. Under the lock
  // this script runs again from the top, so the gate also checks the list of
  // the tree that the run tests.
  holdHeavyLock();
  // Under the lock, so the run that holdHeavyLock starts places the hook, and this one does not.
  placeMergeHook();
  process.exitCode = verifyAll();
}
