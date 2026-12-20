#!/usr/bin/env node
/**
 * The protected configs: verify fails when a branch changes a lint, format or
 * compiler config, the vendored spec-checks CLI, the keys of
 * openspec/checks.json that turn spec checks off or move their base, or the
 * guard itself with the modules that verify.mjs runs before any check, without
 * the owner's approval. An agent whose change fails a check could otherwise
 * loosen the check instead of fixing the code.
 *
 *   node scripts/verify/protected-configs.mjs --branch <branch> [--base <ref>]
 *
 * checks a branch from a clean checkout of the base, with the base's copy of
 * this code and of the list. The base defaults to HEAD. It runs before each
 * merge, also when a pass record exists: the branch's own verify runs the
 * branch's own code, and a branch can change it. The merge hook,
 * verify/merge-hook.sh, runs it on each merge commit in the main checkout,
 * from a copy of HEAD's file outside the checkout, with
 * `--as scripts/verify/protected-configs.mjs`: a copy that `--as` names runs
 * only when its text equals the base's copy at that path.
 * It exits 0 when the branch passes, 1 when it changes a protected config
 * without approval, and 2 when it cannot check, such as when a git command
 * that it needs fails, when the check itself throws, or when the branch forked
 * before the base adopted the check. Then it names the command to run.
 *
 * protected-configs.txt lists the protected files. The check reads the list as
 * it is at the merge base, so a branch that shortens the list changes nothing
 * for its own run. The list names itself, so a change to it waits for the
 * owner too. A merge base without the list checks nothing: that branch adopts
 * the check, but only while the base lacks the list too, and, for the
 * command, the HEAD of the checkout that runs it. A branch that forked before
 * the repo adopted the check has a merge base without the list, and the check
 * cannot see what it changes. Then the command exits 2 and says to merge the
 * base into the branch first, which moves the merge base onto a commit that
 * holds the list. The branch's own verify fails the same way only once the
 * branch carries a verify.mjs that checks the protected configs: an older one
 * checks nothing, and the command before the merge is the only stop. Only a
 * list that the merge base lacks counts as missing: when git fails to read
 * the list, the diff or another file, the check throws GitFailed, and verify
 * and the command fail.
 *
 * The check refuses every edit, delete, rename or mode change of a protected
 * file that exists at the merge base, a tightening too. A new protected file
 * passes only while the merge base holds no protected file other than the
 * guard's own files, the vendored spec-checks CLI, openspec/checks.json and
 * .gitignore, which a repo holds from its first commit: those are the repo's
 * first configs. An edit of .gitignore still waits, because it exists at the
 * merge base. Later, a new config waits too, because a nearer config replaces
 * or extends the one above it. A new file of the vendored CLI never passes as
 * a first config.
 *
 * The owner approves a change with a line in config-approvals.txt that the
 * branch adds:
 *
 *   <hash> <path> <date> <reason>
 *
 * For a whole file the hash is `git hash-object <path>` of the approved
 * content. For a file that the list protects by key, such as package.json, it
 * is a hash of the protected keys' values, so a change to another key keeps
 * the approval. It is `deleted` for a deleted file. The check prints the line
 * to fill in. A later change voids the approval. Only the approvals that the
 * branch adds count: a hash and path on more lines than the merge base holds.
 * So an old approval cannot pass a return to old content, and the owner
 * approves such a return with the same line again. Only the session that talks
 * with the owner writes a line, after the owner said yes to that file.
 *
 * The project edits protected-configs.txt and config-approvals.txt. It keeps
 * this file as it is: the fstack audit compares it with the template.
 * The next line names the version of the template for the audit: a hash of
 * its code, without its comments.
 * fstack template 18d92ee240bd
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The paths of the guard's files from the root of the checkout, for the guard
 * in `folder`: the list, the approvals, this module, and verify.mjs with
 * heavy-lock.mjs in the folder above. record.mjs beside this module counts too:
 * verify.mjs runs it and heavy-lock.mjs before any check, so the list protects
 * them, and frozen-tests.mjs, the check of the frozen tests that verify.mjs
 * runs before any command. So does merge-hook.sh, the merge hook that runs
 * this check. A file
 * among them never counts as a config of the repo, so a new project that holds
 * them still adds its first configs without approval.
 */
export function guardPaths(root, folder = HERE) {
  const from = (file) => relative(root, join(folder, file)).split('\\').join('/');
  return {
    list: from('protected-configs.txt'),
    approvals: from('config-approvals.txt'),
    guard: [
      from('protected-configs.mjs'),
      from('protected-configs.txt'),
      from('../verify.mjs'),
      from('../heavy-lock.mjs'),
      from('record.mjs'),
      from('frozen-tests.mjs'),
      from('merge-hook.sh'),
    ],
  };
}

/**
 * A git command that the check needs and that failed, such as on a broken
 * object or an output larger than the buffer. Its message names the command,
 * so verify and the command fail and say which. A failed read never counts as
 * a missing file or as no change.
 */
export class GitFailed extends Error {
  constructor(args, result) {
    const said = (result.stderr ?? '').trim().split('\n').filter(Boolean).pop();
    const why = result.error?.message ?? said ?? `exit status ${result.status ?? result.signal}`;
    super(`git ${args.join(' ')} failed: ${why}`);
    this.name = 'GitFailed';
  }
}

const spawnGit = (root, args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });

/** The output of a git command. A failure throws GitFailed. */
function git(root, args) {
  const result = spawnGit(root, args);
  if (result.status !== 0) throw new GitFailed(args, result);
  return result.stdout;
}

/**
 * The output of a git command whose exit status 1 means "none", such as
 * `rev-parse --verify --quiet` of a ref that does not exist, or `merge-base`
 * of two commits without a common one: null then. Any other failure throws.
 */
function gitOrNone(root, args) {
  const result = spawnGit(root, args);
  if (result.status === 1 && !result.error) return null;
  if (result.status !== 0) throw new GitFailed(args, result);
  return result.stdout;
}

/**
 * The blob of the file at `path` in a commit, or null when the commit holds
 * no file there. `ls-tree` lists nothing for a path that the commit lacks and
 * fails only when git cannot read the commit, so a missing file and a failed
 * read stay apart.
 */
function blobAt(root, commit, path) {
  for (const entry of git(root, ['ls-tree', '-z', '--full-tree', commit, '--', path]).split('\0')) {
    const tab = entry.indexOf('\t');
    if (tab < 0 || entry.slice(tab + 1) !== path) continue;
    const [, type, blob] = entry.slice(0, tab).split(' ');
    return type === 'blob' ? blob : null;
  }
  return null;
}

/** A file's text at a commit, or null when the commit lacks it. A failed read throws GitFailed. */
function textAt(root, commit, path) {
  const blob = blobAt(root, commit, path);
  return blob === null ? null : git(root, ['cat-file', 'blob', blob]);
}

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

/**
 * What the list protects of one path, from every entry that matches it:
 * `{ keys: [] }` for the whole file, when any matching entry names no keys;
 * otherwise the union of their keys, sorted. Null when no entry matches.
 */
export function protectionOf(list, path) {
  const entries = list.filter((entry) => entry.test.test(path));
  if (entries.length === 0) return null;
  if (entries.some((entry) => entry.keys.length === 0)) return { keys: [] };
  return { keys: [...new Set(entries.flatMap((entry) => entry.keys))].sort() };
}

/** The approvals of config-approvals.txt, one for each line `<hash> <path> <date> <reason>`. */
export function parseApprovals(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [hash, path, date = '', ...reason] = line.split(/\s+/);
      return { hash, path, date, reason: reason.join(' ') };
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

/**
 * The hash that approves the protected keys of a JSON text: a hash of each
 * key's value, so a change to another key keeps it. A text that does not
 * parse hashes as a whole.
 */
export function keysHash(text, keys) {
  const json = parseJson(text);
  const values = json === null ? text : JSON.stringify(keys.map((key) => [key, valueAt(json, key) ?? null]));
  return createHash('sha256').update(values).digest('hex').slice(0, 40);
}

/** The keys of `keys` that a JSON text holds. */
const heldKeys = (text, keys) => {
  const json = parseJson(text);
  return json === null ? keys : keys.filter((key) => valueAt(json, key) !== undefined);
};

/** The changes of a `git diff --raw -z` output, each with its modes and its blob at the base. */
function rawChanges(raw) {
  const parts = raw.split('\0');
  const changes = [];
  for (let i = 0; i < parts.length - 1; i += 2) {
    const [oldMode, newMode, oldBlob, , status] = parts[i].slice(1).split(' ');
    changes.push({ path: parts[i + 1], status, oldMode, newMode, oldBlob });
  }
  return changes;
}

/**
 * How the check reads the branch: from the working tree of `root`, or, with
 * `commit`, from that commit. `changes` lists the files changed since the
 * merge base, a moved file at both paths. The working tree adds its untracked
 * files.
 */
export function branchReader(root, commit = null) {
  if (commit) {
    return {
      text: (path) => textAt(root, commit, path),
      blob: (path) => blobAt(root, commit, path),
      changes: (mergeBase) =>
        rawChanges(git(root, ['diff', '--raw', '--no-abbrev', '--no-renames', '-z', mergeBase, commit])),
    };
  }
  const exists = (path) => existsSync(join(root, path));
  return {
    text: (path) => (exists(path) ? readFileSync(join(root, path), 'utf8') : null),
    blob: (path) => (exists(path) ? git(root, ['hash-object', '--', path]).trim() : null),
    changes: (mergeBase) => {
      const tracked = rawChanges(git(root, ['diff', '--raw', '--no-abbrev', '--no-renames', '-z', mergeBase]));
      const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z'])
        .split('\0')
        .filter(Boolean)
        .map((path) => ({ path, status: 'A', oldMode: '000000', newMode: null, oldBlob: null }));
      return [...tracked, ...untracked];
    },
  };
}

/**
 * The folder of the vendored spec-checks CLI, and the config of the spec
 * checks. The list protects them, but they configure no other tool, so a new
 * project that holds them before its stack still adds its first configs
 * without approval.
 */
const VENDORED_SPEC_CHECKS = 'tools/spec-checks/';
const SPEC_CHECKS_CONFIG = 'openspec/checks.json';

/**
 * Whether a path is a .gitignore, at any depth. The list protects it, because
 * Prettier skips each file that it lists. But a repo holds one from its first
 * commit, so it counts as no config, and the first configs still pass.
 */
const isGitignore = (path) => path === '.gitignore' || path.endsWith('/.gitignore');

/**
 * Checks the changes since `mergeBase` against the list and the approvals.
 * The branch is the working tree of `root`, or `commit` when given. `base` is
 * the commit or ref that the branch merges into, and `baseName` names it in
 * the lines, `base` itself by default. `adoptedAt` lists other commits, each
 * `{ commit, name }`, whose list also shows that the repo adopted the check,
 * such as the HEAD of the checkout that runs the command. Returns
 * `{ adopting, ok, changes }`. `adopting` is true when the merge base has no
 * list, and neither `base` nor a commit of `adoptedAt` has one: the branch
 * adopts the check. When one of them holds the list and the merge base lacks
 * it, the branch forked before the repo adopted the check. Then the result is
 * `{ behind: true, base, holder, ok: false }` with no changes, as the check
 * cannot see them until the branch merges a base that holds the list. `base`
 * is then the base's name, and `holder` the name of the first commit that
 * holds the list. Without `base` and `adoptedAt`, a merge base without the
 * list counts as adopting.
 * Each change has `path`, `kind` (`changed`, `deleted`, `new` or
 * `mode`), `keys` for a file protected by key, `hash`, and `verdict`:
 * `approved` with its `approval`, `first` for a first config, or `refused`.
 * A git command that fails throws GitFailed.
 */
export function checkProtectedConfigs({
  root,
  mergeBase,
  paths = guardPaths(root),
  commit = null,
  base = null,
  baseName = base,
  adoptedAt = [],
}) {
  const listText = textAt(root, mergeBase, paths.list);
  if (listText === null) {
    // Only a repo whose base and other named commits all lack the list lets the branch adopt the
    // check. Each reads the committed tree, so an untracked list counts for nothing. A failed read throws.
    const holders = [...(base === null ? [] : [{ commit: base, name: baseName }]), ...adoptedAt];
    const holder = holders.find((at) => blobAt(root, at.commit, paths.list) !== null);
    if (holder) return { adopting: false, behind: true, base: baseName, holder: holder.name, ok: false, changes: [] };
    return { adopting: true, ok: true, changes: [] };
  }
  const list = parseList(listText);
  const branch = branchReader(root, commit);

  // Whether the merge base holds a config of the repo, apart from the guard's own files,
  // the vendored spec-checks CLI, the config of the spec checks and .gitignore.
  const atBase = git(root, ['ls-tree', '-r', '-z', '--name-only', mergeBase])
    .split('\0')
    .filter(
      (path) =>
        path &&
        !paths.guard.includes(path) &&
        !path.startsWith(VENDORED_SPEC_CHECKS) &&
        path !== SPEC_CHECKS_CONFIG &&
        !isGitignore(path),
    );
  const hasConfig = atBase.some((path) => {
    const protection = protectionOf(list, path);
    if (!protection) return false;
    return protection.keys.length === 0 || heldKeys(textAt(root, mergeBase, path), protection.keys).length > 0;
  });

  // Only the approvals that the branch adds count: a hash and path on more lines than the
  // merge base holds. So a line that the base holds can be added again for a return to old content.
  const id = ({ hash, path }) => `${hash} ${path}`;
  const before = new Map();
  for (const a of parseApprovals(textAt(root, mergeBase, paths.approvals) ?? '')) before.set(id(a), (before.get(id(a)) ?? 0) + 1);
  const seen = new Map();
  const approvals = parseApprovals(branch.text(paths.approvals) ?? '').filter((a) => {
    seen.set(id(a), (seen.get(id(a)) ?? 0) + 1);
    return seen.get(id(a)) > (before.get(id(a)) ?? 0);
  });

  const changes = [];
  for (const { path, status, oldMode, newMode, oldBlob } of branch.changes(mergeBase)) {
    const protection = protectionOf(list, path);
    if (!protection) continue;
    const now = branch.text(path);
    const byKey = protection.keys.length > 0;
    let keys;
    if (byKey) {
      keys = changedKeys(textAt(root, mergeBase, path), now, protection.keys);
      if (keys.length === 0) continue;
    }
    const exists = now !== null;
    const blob = exists ? branch.blob(path) : null;
    const onlyMode = status === 'M' && oldMode !== newMode && oldBlob === blob;
    const kind = !exists ? 'deleted' : status === 'A' ? 'new' : onlyMode ? 'mode' : 'changed';
    const hash = !exists ? 'deleted' : byKey ? keysHash(now, protection.keys) : blob;
    const change = { path, kind, hash, ...(keys ? { keys } : {}) };
    const approval = approvals.find((a) => a.path === path && a.hash === hash);
    if (approval) change.verdict = 'approved';
    // A new file in the vendored CLI is no config of the stack: it waits for the owner.
    else if (kind === 'new' && !hasConfig && !path.startsWith(VENDORED_SPEC_CHECKS)) change.verdict = 'first';
    else change.verdict = 'refused';
    if (approval) change.approval = approval;
    changes.push(change);
  }
  return { adopting: false, ok: changes.every((c) => c.verdict !== 'refused'), changes };
}

/**
 * The lines that verify and the command print for a result. `branch` names
 * the branch that the command checks. Without it, the lines speak of the
 * branch that verify runs on. `again` says how verify runs again after a
 * merge, such as the affected list first.
 */
export function describeProtected(result, paths, { branch = null, again = 'run verify again' } = {}) {
  if (result.behind) {
    const { base, holder } = result;
    const which = branch ?? 'this branch';
    const where = branch ? `in the checkout of ${branch}, ` : '';
    const rerun = branch ? 'run this command again' : again;
    const lines = [
      `verify: protected configs: ${holder} holds ${paths.list}, but the merge base of ${which} with ${base} does not: ${which} forked before the repo adopted the check, so the check cannot see what ${which} changes, and it fails.`,
    ];
    if (holder === base) {
      lines.push(
        `verify: merge ${base} into ${which} first: ${where}run \`git merge ${base}\`, then ${rerun}. The merge base then holds the list, and the check reads what ${which} changes.`,
      );
    } else {
      lines.push(
        `verify: ${base} lacks the list too. Bring ${base} up to ${holder} first, such as by pushing ${holder}, or check against --base ${holder}. Then ${where}run \`git merge ${base}\`, and ${rerun}.`,
      );
    }
    return lines;
  }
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
      `verify: a protected config changed without the owner's approval, so the check fails. Only the session that talks with the owner adds an approval to ${paths.approvals}, after the owner said yes to that file.`,
    );
  }
  return lines;
}

/**
 * The command: checks `--branch` against `--base` with this checkout's copy
 * of the code and the list. A git command that fails exits 2 and names the
 * command, as the check cannot tell what the branch changed. Any other error
 * exits 2 too and prints its stack: it is a bug in the check, and exit 1 would
 * read as a refused config.
 */
function main(args) {
  try {
    return checkBranch(args);
  } catch (error) {
    if (error instanceof GitFailed) {
      console.error(`protected-configs: ${error.message}. The check needs that command, so it cannot check the branch.`);
    } else {
      console.error(`protected-configs: the check threw, so it cannot check the branch.\n${error?.stack ?? error}`);
    }
    return 2;
  }
}

function checkBranch(args) {
  const valueOf = (flag) => {
    const joined = args.find((arg) => arg.startsWith(`${flag}=`));
    return joined ? joined.slice(flag.length + 1) : args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  };
  const branchRef = valueOf('--branch');
  const baseRef = valueOf('--base') ?? 'HEAD';
  const fail = (message) => {
    console.error(`protected-configs: ${message}`);
    return 2;
  };
  if (!branchRef || branchRef.startsWith('--')) return fail('--branch needs a branch, such as --branch task-12.');
  const top = spawnGit(process.cwd(), ['rev-parse', '--show-toplevel']);
  const root = top.status === 0 ? top.stdout.trim() : null;
  if (!root) return fail('run it in the checkout of the base.');
  const commit = gitOrNone(root, ['rev-parse', '--verify', '--quiet', `${branchRef}^{commit}`])?.trim();
  const baseCommit = gitOrNone(root, ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`])?.trim();
  if (!commit) return fail(`found no branch ${branchRef}.`);
  if (!baseCommit) return fail(`found no base ${baseRef}.`);
  // In the branch's own checkout, HEAD is the branch, and the check would compare the branch with itself.
  const head = gitOrNone(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])?.trim();
  if (commit === baseCommit || commit === head) {
    return fail(`${branchRef} is the checked-out HEAD or the base. Run it in the main checkout, on the base, before the merge.`);
  }
  // This file must be the base's copy, so the code that checks is code the branch did not change.
  // `--as` names the path of the base's copy for a copy outside the checkout, such as the one that
  // the merge hook takes from HEAD: its text must equal that copy's, and the list beside that copy counts.
  // merge-hook.sh finds the next call in HEAD's copy to tell a copy that takes --as from an older one.
  const as = valueOf('--as');
  const asGiven = args.some((arg) => arg === '--as' || arg.startsWith('--as='));
  if (asGiven && (!as || as.startsWith('--'))) return fail('--as needs the path of the check, such as --as scripts/verify/protected-configs.mjs.');
  const self = as ?? relative(realpathSync(root), realpathSync(fileURLToPath(import.meta.url))).split('\\').join('/');
  const atBase = self.startsWith('../') ? null : textAt(root, baseCommit, self);
  if (atBase === null) {
    // A copy that the base does not hold, such as a worktree's, could be any code. The base's own copy decides.
    const copies = git(root, ['ls-tree', '-r', '-z', '--name-only', baseCommit])
      .split('\0')
      .filter((path) => path === 'protected-configs.mjs' || path.endsWith('/protected-configs.mjs'));
    if (copies.length > 0) {
      return fail(`${self} is not at ${baseRef}. Run the base's copy, ${copies.join(' or ')}, in the main checkout.`);
    }
  } else if (atBase !== readFileSync(fileURLToPath(import.meta.url), 'utf8')) {
    return fail(`${self} differs from its copy at ${baseRef}. Run it from a clean checkout of the base.`);
  }
  const mergeBase = gitOrNone(root, ['merge-base', baseCommit, commit])?.trim();
  if (!mergeBase) return fail(`${branchRef} has no common commit with ${baseRef}.`);
  const folder = as ? join(realpathSync(root), dirname(as)) : dirname(realpathSync(fileURLToPath(import.meta.url)));
  const paths = guardPaths(realpathSync(root), folder);
  // HEAD by a name that a merge can take: the checked-out branch, or the short commit when HEAD is detached.
  const headName = head ? gitOrNone(root, ['symbolic-ref', '--short', '--quiet', 'HEAD'])?.trim() || head.slice(0, 12) : null;
  const baseName = baseRef === 'HEAD' ? headName : baseRef;
  // The checkout's HEAD counts too: a base such as origin/main can lag behind the main checkout that adopted the check.
  const adoptedAt = head ? [{ commit: head, name: headName }] : [];
  const result = checkProtectedConfigs({ root, mergeBase, paths, commit, base: baseCommit, baseName, adoptedAt });
  console.log(`protected-configs: ${branchRef} against ${baseRef}, from the merge base ${mergeBase.slice(0, 12)}:`);
  for (const line of describeProtected(result, paths, { branch: branchRef })) console.log(line);
  // A branch that forked before the base adopted the check cannot be checked until it merges the base in.
  if (result.behind) return 2;
  return result.ok ? 0 : 1;
}

/** Whether node runs this file as the command, not as a module that verify imports. */
function invoked() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
if (invoked()) process.exitCode = main(process.argv.slice(2));
