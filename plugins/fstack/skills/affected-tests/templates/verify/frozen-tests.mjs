/**
 * The frozen tests: verify fails when a branch changes a test after its red
 * step, without the owner's approval. An agent whose code fails its test could
 * otherwise change the test, such as its expected value, to match the code.
 *
 * The red step of the spec-checks apply practice commits a scenario's test
 * with the stub code that lets it run to its assertion. That commit names each
 * test file it freezes with a trailer, in the last paragraph of its message,
 * in one block with any other trailers:
 *
 *   Red: a booked slot leaves the free list
 *
 *   Red-step: src/booking/slots.test.ts
 *   Co-Authored-By: ...
 *
 * The commit freezes the lines that it added or changed in that file. A later
 * commit, or the working tree, may add lines anywhere in the file, but it may
 * not change or remove a frozen line: that is a change of the frozen test. A
 * deleted or renamed file counts as removed at its path. A trailer that names
 * a file the commit does not change, or no file, fails the check too, so a
 * typo cannot leave a test open unseen. git reads trailers only from the last
 * paragraph of the message, so a Red-step line that a blank line parts from
 * the other trailers is no trailer: the check fails on it and says so. Only
 * the commits since the merge base count, and no merge commit: the freeze
 * holds while the branch is open.
 *
 * Two removed lines count as unchanged: a last line that had no newline and
 * comes back with one, as a line added below it does, and an import on one
 * line that an import from the same module with each of its bindings
 * replaces, as a lint fix that merges two imports does. A binding pairs the
 * imported name with the local one, so `foo` from the default export and
 * `{ foo }` differ.
 *
 * The owner approves a change of a frozen test with the line that the check
 * prints, in config-approvals.txt beside this file, as for a protected config:
 *
 *   <hash> <path> <date> <reason>
 *
 * The hash is `git hash-object <path>` of the test file as it is now, or
 * `deleted`. Once a commit holds the approved version, it is the new base of
 * the file: later lines added to it pass, and a change of a frozen line, or of
 * a line that replaced one, waits for a new approval. Before that commit, a
 * later change of the file voids the approval. Only the approvals that the
 * branch adds count. Only the session that talks with the owner
 * writes a line, after the owner said yes to that test.
 *
 * verify runs the check before any command, in the full and the affected run,
 * and its list names each frozen test with the commit that froze it. The list
 * of protected configs protects this file, so a branch that changes it to pass
 * waits for the owner, and the merge hook refuses it. The project keeps this
 * file as it is: the fstack audit compares it with the template.
 * The next line names the version of the template for the audit: a hash of
 * its code, without its comments.
 * fstack template 4ecbc242cdc5
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitFailed, parseApprovals } from './protected-configs.mjs';

/** The trailer that marks a red step, one for each test file it freezes. */
export const TRAILER = 'Red-step';

/**
 * The output of a git command, with pathspecs read as literal paths. An exit
 * status outside `ok` throws GitFailed.
 */
function git(root, args, ok = [0]) {
  const full = ['--literal-pathspecs', ...args];
  const result = spawnSync('git', full, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (!ok.includes(result.status) || result.error) throw new GitFailed(full, result);
  return result.stdout;
}

/** The options that keep a diff to its plain lines, whatever the repo's config says. */
const PLAIN = ['-U0', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color'];

/**
 * The hunks of a unified diff: each `{ from, removed, to, added }`, with the
 * first line and the count on each side, `lines`, the text of each added
 * line, and `gone`, each removed line as `{ line, text, noNewline }`, where
 * `noNewline` marks a last line that had no newline. A `diff --git` line ends
 * the hunks of a file, so the headers of the next file count as no lines.
 */
export function hunks(diff) {
  const found = [];
  let hunk = null;
  let last = null;
  for (const line of diff.split('\n')) {
    const head = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (line.startsWith('diff --git ')) hunk = null;
    else if (head) {
      hunk = { from: Number(head[1]), removed: Number(head[2] ?? 1), to: Number(head[3]), added: Number(head[4] ?? 1), lines: [], gone: [] };
      found.push(hunk);
      last = null;
    } else if (!hunk) continue;
    else if (line.startsWith('+')) {
      hunk.lines.push(line.slice(1));
      last = null;
    } else if (line.startsWith('-')) {
      last = { line: hunk.from + hunk.gone.length, text: line.slice(1), noNewline: false };
      hunk.gone.push(last);
    } else if (line.startsWith('\\') && last) last.noNewline = true;
  }
  return found;
}

/**
 * The module and the bindings of a JavaScript or TypeScript import on one
 * line, such as `import foo, { a, b as c, type D } from './x.js';`, or null
 * for another line. Each binding pairs the imported name with the local one:
 * `default as foo`, `a as a`, `b as c`, `* as ns`, with `type ` before it for
 * a type import. So a name that moves between the default export and a named
 * one is another binding.
 */
export function importOf(text) {
  const match = /^\s*import\s+(type\s+)?(.*?)\s+from\s+(['"])([^'"]+)\3\s*;?\s*$/.exec(text);
  if (!match) return null;
  const tidy = (part) => part.trim().replace(/\s+/g, ' ');
  const binding = (part, inBraces) => {
    let rest = part;
    let typed = Boolean(match[1]);
    if (inBraces && /^type\s/.test(rest)) {
      typed = true;
      rest = rest.slice(5).trim();
    }
    let pair;
    if (rest.startsWith('*')) pair = `* as ${rest.replace(/^\*\s*as\s*/, '')}`;
    else if (!inBraces) pair = `default as ${rest}`;
    else {
      const [imported, local = imported] = rest.split(/\s+as\s+/);
      pair = `${imported} as ${local}`;
    }
    return `${typed ? 'type ' : ''}${pair}`;
  };
  const braces = /\{([^}]*)\}/.exec(match[2]);
  const bindings = [
    ...match[2].replace(/\{[^}]*\}/, '').split(',').map(tidy).filter(Boolean).map((part) => binding(part, false)),
    ...(braces ? braces[1].split(',').map(tidy).filter(Boolean).map((part) => binding(part, true)) : []),
  ];
  return bindings.length > 0 ? { module: match[4], names: bindings } : null;
}

/**
 * The numbers of the removed lines of a diff that count as changed. Two kinds
 * count as unchanged: a last line that had no newline, when the same hunk adds
 * it again with one, as a line added below it does; and an import on one
 * line, when the diff adds an import from the same module that holds each of
 * its bindings, as a lint fix that merges two imports does.
 */
export function changedLines(diff) {
  const all = hunks(diff);
  const imports = all.flatMap((hunk) => hunk.lines.map(importOf).filter(Boolean));
  const changed = new Set();
  for (const hunk of all) {
    for (const { line, text, noNewline } of hunk.gone) {
      if (noNewline && hunk.lines.includes(text)) continue;
      const old = importOf(text);
      if (old && imports.some((now) => now.module === old.module && old.names.every((name) => now.names.includes(name)))) continue;
      changed.add(line);
    }
  }
  return changed;
}

/**
 * The red steps since the merge base, oldest first: each commit that is no
 * merge and names test files in a Red-step trailer, or in a Red-step line
 * that git does not read as a trailer. Each has `commit`, `subject`, `paths`,
 * which the trailers name, and `stray`, which only such a line names.
 */
export function redSteps(root, mergeBase) {
  const format = `%H%x1e%s%x1e%(trailers:key=${TRAILER},valueonly,unfold,separator=%x1f)%x1e%B`;
  const line = new RegExp(`^\\s*${TRAILER}\\s*:\\s*(.*?)\\s*$`, 'gim');
  return git(root, ['log', '--no-merges', '-z', `--format=${format}`, `${mergeBase}..HEAD`])
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const [commit, subject, trailers = '', body = ''] = entry.split('\x1e');
      const paths = [...new Set(trailers.split('\x1f').map((path) => path.trim()).filter(Boolean))];
      const named = [...new Set([...body.matchAll(line)].map((match) => match[1]).filter(Boolean))];
      return { commit: commit.trim(), subject, paths, stray: named.filter((path) => !paths.includes(path)) };
    })
    .filter((step) => step.paths.length > 0 || step.stray.length > 0)
    .reverse();
}

/** Whether `path` is a file in `commit`. */
function isFile(root, commit, path) {
  return git(root, ['ls-tree', '-z', '--full-tree', commit, '--', path])
    .split('\0')
    .some((entry) => entry.slice(entry.indexOf('\t') + 1) === path && entry.split(' ')[1] === 'blob');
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
  return changedLines(git(root, ['diff', ...PLAIN, commit, '--', path]));
}

/**
 * The frozen lines of `path` in the approved version `blob`, from the frozen
 * lines of the red step `commit`: each frozen line that the approved version
 * keeps, at its new number, and each line that replaced a frozen line.
 */
function frozenAt(root, commit, path, frozen, blob) {
  const all = hunks(git(root, ['diff', ...PLAIN, `${commit}:${path}`, blob]));
  const gone = (hunk, line) => hunk.removed > 0 && line >= hunk.from && line < hunk.from + hunk.removed;
  const before = (hunk, line) => (hunk.removed > 0 ? hunk.from + hunk.removed - 1 < line : hunk.from < line);
  const moved = new Map();
  for (const [line, text] of frozen) {
    if (all.some((hunk) => gone(hunk, line))) continue;
    const shift = all.filter((hunk) => before(hunk, line)).reduce((sum, hunk) => sum + hunk.added - hunk.removed, 0);
    moved.set(line + shift, text);
  }
  for (const hunk of all) {
    if (![...frozen.keys()].some((line) => gone(hunk, line))) continue;
    hunk.lines.forEach((text, i) => moved.set(hunk.to + i, text));
  }
  return moved;
}

/** The numbers of the lines of the version `blob` of `path` that the working tree changed or removed. */
function changedSinceBlob(root, blob, path) {
  const folder = mkdtempSync(join(tmpdir(), 'frozen-tests-'));
  try {
    const copy = join(folder, 'approved');
    writeFileSync(copy, git(root, ['cat-file', 'blob', blob]));
    return changedLines(git(root, ['diff', '--no-index', ...PLAIN, copy, join(root, path)], [0, 1]));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The blobs of `path` at each commit after `commit` up to HEAD. */
function versionsAfter(root, commit, path) {
  const raw = git(root, ['log', '--format=', '--raw', '--no-abbrev', '--no-renames', `${commit}..HEAD`, '--', path]);
  return new Set(raw.split('\n').filter((line) => line.startsWith(':')).map((line) => line.split(' ')[3]));
}

/**
 * Checks each test that a red step since `mergeBase` froze, against the
 * working tree of `root`. `approvals` is the path of config-approvals.txt from
 * the root. Returns `{ ok, tests }`. Each test has `path`, `commit`,
 * `subject` and `verdict`: `unchanged`, `approved` with its `approval`,
 * `refused`, or `unmarked` with `why`: `not-a-trailer` for a Red-step line
 * that git does not read as a trailer, `no-file` for a path that is no file
 * of the commit, and `no-change` for a file whose lines the commit adds or
 * changes none of. A changed test also has `kind`, `changed` or `removed`,
 * `lines`, each `{ line, text }` of a frozen line that changed, and `hash`,
 * which approves the file as it is now.
 *
 * A committed version that the owner approved is the new base of its file:
 * its frozen lines are the red step's that it kept, and the lines that
 * replaced them. A test changed again since then is refused with `since`, that
 * approval, and its lines as numbered in the approved version. A git command
 * that fails throws GitFailed.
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
  for (const { commit, subject, paths, stray } of redSteps(root, mergeBase)) {
    for (const path of stray) tests.push({ path, commit, subject, verdict: 'unmarked', why: 'not-a-trailer' });
    for (const path of paths) {
      const test = { path, commit, subject };
      tests.push(test);
      if (!isFile(root, commit, path)) {
        Object.assign(test, { verdict: 'unmarked', why: 'no-file' });
        continue;
      }
      const frozen = frozenLines(root, commit, path);
      if (frozen.size === 0) {
        Object.assign(test, { verdict: 'unmarked', why: 'no-change' });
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
      if (approval) {
        Object.assign(test, { verdict: 'approved', approval });
        continue;
      }
      test.verdict = 'refused';
      if (!exists) continue;
      // The newest approval of a version that a commit since the red step holds is the new base.
      const versions = versionsAfter(root, commit, path);
      const base = approvals.findLast((a) => a.path === path && versions.has(a.hash));
      if (!base) continue;
      const moved = frozenAt(root, commit, path, frozen, base.hash);
      const again = changedSinceBlob(root, base.hash, path);
      const since = [...moved].filter(([line]) => again.has(line)).map(([line, text]) => ({ line, text }));
      if (since.length === 0) Object.assign(test, { verdict: 'approved', approval: base });
      else Object.assign(test, { lines: since, since: base });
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
      const why = {
        'not-a-trailer': `named by a ${TRAILER} line of ${step} that git does not read as a trailer, as a blank line parts it from the last paragraph of the message, so it freezes nothing. Reword that commit: put the ${TRAILER} lines in the last paragraph, in one block with the other trailers, with no blank line. Then \`git log -1 --format='%(trailers:key=${TRAILER},valueonly)' <commit>\` prints the path.`,
        'no-file': `named by the ${TRAILER} trailer of ${step}, but it is no file of that commit, so it freezes nothing. Reword the trailer of that commit to name each test file, one line for each.`,
        'no-change': `named by the ${TRAILER} trailer of ${step}, which adds or changes no line of it, so it freezes nothing. Reword the trailer of that commit to name the test file that it adds or changes.`,
      }[test.why];
      lines.push(`  ${test.path}: ${why}`);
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
    const since = test.since ? `, changed again since the version approved${test.since.date ? ` on ${test.since.date}` : ''}` : '';
    const label = test.since ? 'of the approved version' : 'at the red step';
    lines.push(`  ${test.path}: frozen at ${step}, ${what}${since}, not approved. Fix the code instead, or ask the owner. The approval line: ${test.hash} ${test.path} <date> <reason>`);
    for (const { line, text } of test.lines.slice(0, SHOWN)) lines.push(`    line ${line} ${label}: ${text.trim()}`);
    if (test.lines.length > SHOWN) lines.push(`    and ${test.lines.length - SHOWN} more`);
  }
  if (!result.ok) {
    lines.push(
      `verify: a frozen test changed without the owner's approval, or a ${TRAILER} trailer froze nothing, so the check fails. Add tests below the frozen lines instead of changing them. Only the session that talks with the owner adds an approval to ${approvals}, after the owner said yes to that test.`,
    );
  }
  return lines;
}
