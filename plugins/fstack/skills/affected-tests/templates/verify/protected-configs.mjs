/**
 * The protected configs: verify fails when a branch changes a lint, format or
 * compiler config, or the guard itself, without the owner's approval. An agent
 * whose change fails lint or typecheck could otherwise loosen the config
 * instead of fixing the code.
 *
 * protected-configs.txt lists the protected files. verify reads the list as it
 * is at the merge base, so a branch that shortens the list changes nothing for
 * its own run. The list names itself, so a change to it waits for the owner
 * too. A merge base without the list checks nothing: that branch adopts the
 * check.
 *
 * The check refuses every edit, delete, rename or mode change of a protected
 * file that exists at the merge base, a tightening too. A new protected file
 * passes only while the merge base holds no protected file other than the
 * guard's own files: those are the repo's first configs. Later, a new config
 * waits too, because a nearer config replaces or extends the one above it.
 *
 * The owner approves a change with a line in config-approvals.txt that this
 * branch adds:
 *
 *   <blob hash> <path> <date> <reason>
 *
 * The hash is `git hash-object <path>` of the approved content, or `deleted`
 * for a deleted file. A later edit of the file voids the approval. Only lines
 * that the branch adds count, so an old approval cannot pass a return to old
 * content. Only the session that talks with the owner writes a line, after the
 * owner said yes to that file.
 *
 * The project edits protected-configs.txt and config-approvals.txt. It keeps
 * this file as it is: the fstack audit compares it with the template.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The paths of the guard's files from the root of the checkout: the list, the
 * approvals, this module and verify.mjs. A new file among them never counts as
 * a config of the repo.
 */
export function guardPaths(root) {
  const from = (file) => relative(root, join(HERE, file)).split('\\').join('/');
  return {
    list: from('protected-configs.txt'),
    approvals: from('config-approvals.txt'),
    guard: [from('protected-configs.mjs'), from('protected-configs.txt'), from('../verify.mjs')],
  };
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  return result.status === 0 ? result.stdout : null;
}

/** A file's text at a commit, or null when the commit lacks it. */
const textAt = (root, commit, path) => git(root, ['show', `${commit}:${path}`]);

/**
 * A glob as a RegExp on a path from the root. `*` matches within one folder,
 * `**` across folders, `?` one character. A glob without a `/` matches the
 * file's name at any depth, as in .gitignore. A glob with one matches from the
 * root.
 */
export function globToRegExp(glob) {
  const anchored = glob.includes('/');
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') {
        i++;
        out += '(?:.*/)?';
      } else out += '.*';
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  const body = anchored ? out.replace(/^\//, '') : out;
  return new RegExp(anchored ? `^${body}$` : `(?:^|/)${body}$`);
}

/**
 * The entries of protected-configs.txt. A line is a glob, and may name keys
 * after it, such as `package.json scripts.lint`: then only those keys of the
 * JSON file are protected. `#` starts a comment.
 */
export function parseList(text) {
  return text
    .split('\n')
    .map((line) => line.replace(/(^|\s)#.*$/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const [glob, ...keys] = line.split(/\s+/);
      return { glob, keys, test: globToRegExp(glob) };
    });
}

/** The approvals of config-approvals.txt, one for each line `<hash> <path> <date> <reason>`. */
export function parseApprovals(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [hash, path, date = '', ...reason] = line.split(/\s+/);
      return { hash, path, date, reason: reason.join(' '), line };
    })
    .filter(({ hash, path }) => hash && path);
}

/** The value at a dotted key such as `scripts.lint`, as JSON text, or undefined. */
function valueAt(json, key) {
  let at = json;
  for (const part of key.split('.')) {
    if (at === null || typeof at !== 'object' || !Object.hasOwn(at, part)) return undefined;
    at = at[part];
  }
  return JSON.stringify(at);
}

function parseJson(text) {
  if (text == null) return {};
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The keys of `keys` whose values differ between two texts of a JSON file. A
 * file that is missing counts as one without the keys. A file that does not
 * parse changes every key.
 */
export function changedKeys(before, now, keys) {
  const a = parseJson(before);
  const b = parseJson(now);
  if (a === null || b === null) return keys;
  return keys.filter((key) => valueAt(a, key) !== valueAt(b, key));
}

/** The keys of `keys` that a JSON text holds. */
const heldKeys = (text, keys) => {
  const json = parseJson(text);
  return json === null ? keys : keys.filter((key) => valueAt(json, key) !== undefined);
};

/**
 * The files changed since `mergeBase` in the checkout at `root`: committed,
 * uncommitted and untracked, each with its mode at the base and now. A moved
 * file shows at both paths.
 */
export function changesSince(root, mergeBase) {
  const raw = git(root, ['diff', '--raw', '--no-renames', '-z', mergeBase]) ?? '';
  const parts = raw.split('\0');
  const changes = [];
  for (let i = 0; i < parts.length - 1; i += 2) {
    const [oldMode, newMode, , , status] = parts[i].slice(1).split(' ');
    changes.push({ path: parts[i + 1], status, oldMode, newMode });
  }
  const untracked = (git(root, ['ls-files', '--others', '--exclude-standard', '-z']) ?? '')
    .split('\0')
    .filter(Boolean);
  for (const path of untracked) changes.push({ path, status: 'A', oldMode: '000000', newMode: null });
  return changes;
}

/**
 * Checks the changes since `mergeBase` against the list and the approvals.
 * Returns `{ adopting, ok, changes }`. `adopting` is true when the merge base
 * has no list. Each change has `path`, `kind` (`changed`, `deleted`, `new` or
 * `mode`), `keys` for a keyed entry, `hash`, and `verdict`: `approved` with
 * its `approval`, `first` for a first config, or `refused`.
 */
export function checkProtectedConfigs({ root, mergeBase, paths = guardPaths(root) }) {
  const listText = textAt(root, mergeBase, paths.list);
  if (listText === null) return { adopting: true, ok: true, changes: [] };
  const list = parseList(listText);
  const entryOf = (path) => list.find((entry) => entry.test.test(path));

  // Whether the merge base holds a config of the repo, apart from the guard's own files.
  const atBase = (git(root, ['ls-tree', '-r', '-z', '--name-only', mergeBase]) ?? '')
    .split('\0')
    .filter((path) => path && !paths.guard.includes(path));
  const hasConfig = atBase.some((path) => {
    const entry = entryOf(path);
    if (!entry) return false;
    return entry.keys.length === 0 || heldKeys(textAt(root, mergeBase, path), entry.keys).length > 0;
  });

  // Only the approvals that this branch adds count.
  const approvalsNow = existsSync(join(root, paths.approvals))
    ? readFileSync(join(root, paths.approvals), 'utf8')
    : '';
  const atBaseApprovals = parseApprovals(textAt(root, mergeBase, paths.approvals) ?? '');
  const before = new Set(atBaseApprovals.map((a) => a.line));
  const approvals = parseApprovals(approvalsNow).filter((a) => !before.has(a.line));

  const changes = [];
  for (const { path, status, oldMode, newMode } of changesSince(root, mergeBase)) {
    const entry = entryOf(path);
    if (!entry) continue;
    const exists = existsSync(join(root, path));
    let keys;
    if (entry.keys.length > 0) {
      const now = exists ? readFileSync(join(root, path), 'utf8') : null;
      keys = changedKeys(textAt(root, mergeBase, path), now, entry.keys);
      if (keys.length === 0) continue;
    }
    const wasThere = status !== 'A';
    const onlyMode =
      status === 'M' && oldMode !== newMode && sameContent(root, mergeBase, path);
    const kind = !exists ? 'deleted' : !wasThere ? 'new' : onlyMode ? 'mode' : 'changed';
    const hash = exists ? git(root, ['hash-object', '--', path])?.trim() : 'deleted';
    const change = { path, kind, hash, ...(keys ? { keys } : {}) };
    const approval = approvals.find((a) => a.path === path && a.hash === hash);
    if (approval) change.verdict = 'approved';
    else if (kind === 'new' && !hasConfig) change.verdict = 'first';
    else change.verdict = 'refused';
    if (approval) change.approval = approval;
    changes.push(change);
  }
  return { adopting: false, ok: changes.every((c) => c.verdict !== 'refused'), changes };
}

function sameContent(root, mergeBase, path) {
  const was = git(root, ['rev-parse', `${mergeBase}:${path}`])?.trim();
  const now = git(root, ['hash-object', '--', path])?.trim();
  return was != null && was === now;
}

/** The lines that verify prints for a result, in its list. */
export function describeProtected(result, paths) {
  if (result.adopting) {
    return [
      `verify: protected configs: the merge base has no ${paths.list}, so this branch adopts the check and no config change is checked.`,
    ];
  }
  if (result.changes.length === 0) return ['verify: protected configs: no protected file changed.'];
  const lines = ['verify: protected configs changed since the merge base:'];
  for (const change of result.changes) {
    const what = change.keys ? `${change.kind} keys ${change.keys.join(', ')}` : change.kind;
    if (change.verdict === 'approved') {
      const { date, reason } = change.approval;
      lines.push(`  ${change.path}: ${what}, approved on this branch${date ? ` on ${date}` : ''}${reason ? `: ${reason}` : ''}`);
    } else if (change.verdict === 'first') {
      lines.push(`  ${change.path}: ${what}, passes as a first config of the repo`);
    } else {
      lines.push(`  ${change.path}: ${what}, not approved. Fix the code instead, or ask the owner. The approval line: ${change.hash} ${change.path} <date> <reason>`);
    }
  }
  if (!result.ok) {
    lines.push(
      `verify: a protected config changed without the owner's approval, so verify fails. Only the session that talks with the owner adds an approval to ${paths.approvals}, after the owner said yes to that file.`,
    );
  }
  return lines;
}
