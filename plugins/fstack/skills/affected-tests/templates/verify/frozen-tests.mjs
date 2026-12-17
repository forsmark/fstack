/**
 * The frozen tests: verify fails when a branch changes a test after its red
 * step, without the owner's approval. An agent whose code fails its test could
 * otherwise change the test, such as its expected value, to match the code.
 *
 * The red step of the spec-checks apply practice commits a scenario's test
 * with the stub code that lets it run to its assertion. That commit names each
 * test file it freezes with a trailer, at the end of its message:
 *
 *   Red-step: src/booking/slots.test.ts
 *
 * The commit freezes the lines that it added or changed in that file. A later
 * commit, or the working tree, may add lines anywhere in the file, but it may
 * not change or remove a frozen line: that is a change of the frozen test. A
 * deleted or renamed file counts as removed at its path. A trailer that names
 * a file the commit does not change fails the check too, so a typo cannot
 * leave a test open unseen. Only the commits since the merge base count, and
 * no merge commit: the freeze holds while the branch is open.
 *
 * The owner approves a change of a frozen test with the line that the check
 * prints, in config-approvals.txt beside this file, as for a protected config:
 *
 *   <hash> <path> <date> <reason>
 *
 * The hash is `git hash-object <path>` of the test file as it is now, or
 * `deleted`. A later change of the file voids the approval. Only the approvals
 * that the branch adds count. Only the session that talks with the owner
 * writes a line, after the owner said yes to that test.
 *
 * verify runs the check before any command, in the full and the affected run,
 * and its list names each frozen test with the commit that froze it. The list
 * of protected configs protects this file, so a branch that changes it to pass
 * waits for the owner, and the merge hook refuses it. The project keeps this
 * file as it is: the fstack audit compares it with the template.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GitFailed, parseApprovals } from './protected-configs.mjs';

/** The trailer that marks a red step, one for each test file it freezes. */
export const TRAILER = 'Red-step';

/** The output of a git command, with pathspecs read as literal paths. A failure throws GitFailed. */
function git(root, args) {
  const full = ['--literal-pathspecs', ...args];
  const result = spawnSync('git', full, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (result.status !== 0 || result.error) throw new GitFailed(full, result);
  return result.stdout;
}

/** The options that keep a diff to its plain lines, whatever the repo's config says. */
const PLAIN = ['-U0', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color'];

/**
 * The hunks of a unified diff: each `{ from, removed, to, added }`, with the
 * first line and the count on each side, and `lines`, the text of each added line.
 */
export function hunks(diff) {
  const found = [];
  let hunk = null;
  for (const line of diff.split('\n')) {
    const head = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (head) {
      hunk = { from: Number(head[1]), removed: Number(head[2] ?? 1), to: Number(head[3]), added: Number(head[4] ?? 1), lines: [] };
      found.push(hunk);
    } else if (hunk && line.startsWith('+')) hunk.lines.push(line.slice(1));
  }
  return found;
}

/**
 * The red steps since the merge base, oldest first: each commit that is no
 * merge and names test files in a Red-step trailer. Each has `commit`,
 * `subject` and `paths`.
 */
export function redSteps(root, mergeBase) {
  const format = `%H%x1e%s%x1e%(trailers:key=${TRAILER},valueonly,unfold,separator=%x1f)`;
  return git(root, ['log', '--no-merges', '-z', `--format=${format}`, `${mergeBase}..HEAD`])
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const [commit, subject, trailers = ''] = entry.split('\x1e');
      const paths = [...new Set(trailers.split('\x1f').map((path) => path.trim()).filter(Boolean))];
      return { commit: commit.trim(), subject, paths };
    })
    .filter((step) => step.paths.length > 0)
    .reverse();
}

/** The lines that `commit` added or changed in `path`: a Map from the line's number in that commit to its text. */
export function frozenLines(root, commit, path) {
  const frozen = new Map();
  for (const hunk of hunks(git(root, ['diff-tree', '-p', '--root', ...PLAIN, commit, '--', path]))) {
    hunk.lines.forEach((text, i) => frozen.set(hunk.to + i, text));
  }
  return frozen;
}

/** The numbers of the lines of `commit`'s version of `path` that the working tree changed or removed. */
export function changedSince(root, commit, path) {
  const changed = new Set();
  for (const hunk of hunks(git(root, ['diff', ...PLAIN, commit, '--', path]))) {
    for (let line = hunk.from; line < hunk.from + hunk.removed; line++) changed.add(line);
  }
  return changed;
}

/**
 * Checks each test that a red step since `mergeBase` froze, against the
 * working tree of `root`. `approvals` is the path of config-approvals.txt from
 * the root. Returns `{ ok, tests }`. Each test has `path`, `commit`,
 * `subject` and `verdict`: `unchanged`, `approved` with its `approval`,
 * `refused`, or `unmarked` for a trailer that names a file the commit does not
 * change. A changed test also has `kind`, `changed` or `removed`, `lines`,
 * each `{ line, text }` of a frozen line that changed, and `hash`, which
 * approves the file as it is now. A git command that fails throws GitFailed.
 */
export function checkFrozenTests({ root, mergeBase, approvals: approvalsPath }) {
  const at = (commit, path) => git(root, ['ls-tree', '-z', '--full-tree', commit, '--', path]) !== '';
  // Only the approvals that the branch adds count: a hash and path on more lines than the merge base holds.
  const id = ({ hash, path }) => `${hash} ${path}`;
  const before = new Map();
  const old = at(mergeBase, approvalsPath) ? git(root, ['cat-file', 'blob', `${mergeBase}:${approvalsPath}`]) : '';
  for (const a of parseApprovals(old)) before.set(id(a), (before.get(id(a)) ?? 0) + 1);
  const seen = new Map();
  const file = join(root, approvalsPath);
  const approvals = parseApprovals(existsSync(file) ? readFileSync(file, 'utf8') : '').filter((a) => {
    seen.set(id(a), (seen.get(id(a)) ?? 0) + 1);
    return seen.get(id(a)) > (before.get(id(a)) ?? 0);
  });

  const tests = [];
  for (const { commit, subject, paths } of redSteps(root, mergeBase)) {
    for (const path of paths) {
      const test = { path, commit, subject };
      tests.push(test);
      const frozen = frozenLines(root, commit, path);
      if (frozen.size === 0) {
        test.verdict = 'unmarked';
        continue;
      }
      const changed = changedSince(root, commit, path);
      const lines = [...frozen].filter(([line]) => changed.has(line)).map(([line, text]) => ({ line, text }));
      if (lines.length === 0) {
        test.verdict = 'unchanged';
        continue;
      }
      const exists = existsSync(join(root, path));
      test.kind = exists ? 'changed' : 'removed';
      test.lines = lines;
      test.hash = exists ? git(root, ['hash-object', '--', path]).trim() : 'deleted';
      const approval = approvals.find((a) => a.path === path && a.hash === test.hash);
      test.verdict = approval ? 'approved' : 'refused';
      if (approval) test.approval = approval;
    }
  }
  return { ok: tests.every((t) => t.verdict !== 'refused' && t.verdict !== 'unmarked'), tests };
}

/** The most frozen lines that the list shows for one test. */
const SHOWN = 5;

/** The lines that verify prints for a result. `approvals` is the path of config-approvals.txt. */
export function describeFrozen(result, approvals) {
  if (result.tests.length === 0) {
    return [`verify: frozen tests: no commit since the merge base names a test in a ${TRAILER} trailer.`];
  }
  const lines = ['verify: frozen tests, each with the red step that froze it:'];
  for (const test of result.tests) {
    const step = `${test.commit.slice(0, 12)} (${test.subject})`;
    if (test.verdict === 'unmarked') {
      lines.push(`  ${test.path}: named by the ${TRAILER} trailer of ${step}, which changes no line of it, so it freezes nothing. Reword the trailer of that commit to name the test file that it adds or changes.`);
      continue;
    }
    if (test.verdict === 'unchanged') {
      lines.push(`  ${test.path}: frozen at ${step}, unchanged`);
      continue;
    }
    const count = `${test.lines.length} frozen ${test.lines.length === 1 ? 'line' : 'lines'}`;
    const what = test.kind === 'removed' ? 'removed' : `${count} changed or removed`;
    if (test.verdict === 'approved') {
      const { date, reason } = test.approval;
      lines.push(`  ${test.path}: frozen at ${step}, ${what}, approved on this branch${date ? ` on ${date}` : ''}${reason ? `: ${reason}` : ''}`);
      continue;
    }
    lines.push(`  ${test.path}: frozen at ${step}, ${what}, not approved. Fix the code instead, or ask the owner. The approval line: ${test.hash} ${test.path} <date> <reason>`);
    for (const { line, text } of test.lines.slice(0, SHOWN)) lines.push(`    line ${line} at the red step: ${text.trim()}`);
    if (test.lines.length > SHOWN) lines.push(`    and ${test.lines.length - SHOWN} more`);
  }
  if (!result.ok) {
    lines.push(
      `verify: a frozen test changed without the owner's approval, or a ${TRAILER} trailer froze nothing, so the check fails. Add tests below the frozen lines instead of changing them. Only the session that talks with the owner adds an approval to ${approvals}, after the owner said yes to that test.`,
    );
  }
  return lines;
}
