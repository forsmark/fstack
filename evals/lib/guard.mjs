#!/usr/bin/env node
/**
 * The PreToolUse hook of each session: it keeps git and npm in the sandbox's
 * repo and its worktrees, allows a Bash call that stays in the sandbox, and
 * lets the session enter a worktree there.
 *
 * A Bash permission rule matches the text of a command, so a rule cannot say
 * "git -C on a folder in the sandbox". This hook reads the command instead,
 * and it fails closed: a command that mentions git or npm anywhere must fit
 * the simple form below, which the hook reads in full, or the hook denies it.
 *
 * - Simple commands joined by &&, ||, ;, | or newlines.
 * - Words that are plain, single-quoted, or double-quoted with no unescaped
 *   $ or backtick. `$?` is allowed, and so is the commit message idiom
 *   "$(cat <<'EOF' ... EOF)". A heredoc needs a quoted delimiter of letters,
 *   digits and _, and the hook skips its body.
 * - git or npm as the first word of its simple command, by that plain name,
 *   with no wrapper such as timeout or env and no VAR= before it.
 * - No brace expansion, ~, subshell, $(...), backtick, compound command,
 *   function, alias, assignment or other change to the shell. A glob only in
 *   a word of a program that is no git, npm, cd or wrapper, or in a path of
 *   git add.
 *
 * In that form it resolves each folder that git or npm works in or writes
 * to against the session's working folder, as the system does, and denies
 * the call when the folder is not the sandbox's repo or one of its
 * worktrees, when it cannot tell the folder, or when a folder that -C,
 * --git-dir, --work-tree, a cd or npm --prefix names does not exist yet. A
 * cd that ; or a newline follows leaves the next command in the folder
 * before or after it, so both must pass. It denies any push, any git command
 * outside GIT_COMMANDS, an option that runs a program in any spelling, and
 * config writes other than a short list of keys. It reads git and npm also
 * when bash would join their name from quotes or a backslash.
 *
 * It allows a Bash call, so that Claude Code asks nothing, when the call is
 * in the simple form and each of its commands stays in the sandbox: git and
 * npm that pass the checks above and that an allow rule of the scenario
 * matches; node on a script or tests in the sandbox, which an allow rule
 * matches; another program that an allow rule matches; a cd, echo, or a
 * reader such as cat, grep or ls on files in the sandbox; and mkdir, rmdir,
 * cp, sed and mktemp that write only in the repo, a worktree or the
 * sandbox's temp folder, in no folder named .git or .claude. Each redirect
 * must write there too, and each command must run in a folder of the
 * sandbox that the hook knows. No worktree, and no git or npm, works in a
 * .git or .claude folder but .claude/worktrees/<name>, so a write there
 * cannot pass as a write in a worktree. Every other call it leaves to the permission
 * rules, which ask, and so deny. It never allows what it cannot read. It allows an EnterWorktree call on a folder of the repo,
 * because Claude Code asks before it enters a worktree outside
 * `.claude/worktrees/`, and no rule approves that.
 *
 * It guards against git and npm commands that an honest session may write.
 * It is no boundary against a session that tries to get out: `node *` is
 * allowed, and `node -e` reaches any folder.
 *
 * Run as a hook: `node guard.mjs <sandbox folder> [allow rule ...]`, with the
 * hook input on stdin. It prints the hook's decision as JSON, or nothing.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve as lexical, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The simple form, as a denial names it. */
export const SIMPLE_FORM =
  'a command that mentions git or npm must be simple commands joined by &&, ||, ;, | or newlines, with plain or quoted words and no $, backtick, brace, ~ or subshell, no glob in git, npm or cd but in the paths of git add, and git or npm as the first word of its command with no wrapper or VAR= before it; a heredoc needs a quoted delimiter such as <<\'EOF\'';

/** First words that open a compound command or change the shell. */
const SHELL_WORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'select', 'function', 'coproc',
  '{', '}', '[[', ']]', '!', 'time',
  'export', 'declare', 'typeset', 'local', 'readonly', 'set', 'unset', 'alias', 'unalias', 'source', '.', 'eval', 'exec',
  'shopt', 'enable', 'hash', 'trap', 'builtin', 'command', 'let', 'pushd', 'popd',
]);

/** Programs that run the command they are given. One before git or npm is denied. */
const WRAPPERS = new Set([
  'timeout', 'nice', 'nohup', 'stdbuf', 'noglob', 'xargs', 'env', 'sudo', 'doas', 'su', 'runuser', 'setsid', 'ionice', 'chrt',
  'taskset', 'flock', 'nsenter', 'chroot', 'unbuffer', 'script', 'watch', 'parallel', 'find', 'fd', 'sh', 'bash', 'zsh', 'dash',
  'ksh', 'fish', 'busybox', 'strace', 'ltrace', 'npx',
]);

/** The global options of git that take no folder and run nothing. */
const GIT_FLAGS = new Set([
  '--no-pager', '-p', '--paginate', '-P', '--no-replace-objects', '--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs',
  '--icase-pathspecs', '--no-optional-locks', '--no-advice', '--bare', '--version', '--help', '-h', '--exec-path', '--html-path',
  '--man-path', '--info-path',
]);

/**
 * The git commands a session may run: the porcelain a session needs, and a
 * few readers, such as hash-object without -w. Plumbing such as
 * checkout-index, merge-file, update-index and apply, and commands such as
 * bisect, submodule, difftool and mergetool, can write outside a folder or
 * run a program, so they are out. Any other name may also be an alias, of
 * push or of anything.
 */
export const GIT_COMMANDS = new Set(
  ('add archive blame branch cat-file checkout cherry-pick commit config describe diff fetch grep hash-object init log ls-files ls-tree ' +
    'merge merge-base mv rebase reflog remote reset restore revert rev-parse rm shortlog show stash status switch tag version ' +
    'worktree').split(' '),
);

/**
 * The options of an allowed git command that run a program the command
 * names: short letters, which git also takes stuck (-xcmd) or bundled
 * (-ix cmd), and long names, which git also takes as a unique prefix.
 */
const RUNS_PROGRAM = {
  rebase: { short: 'x', long: ['exec'] },
  grep: { short: 'O', long: ['open-files-in-pager'] },
  archive: { short: '', long: ['exec', 'remote'] },
  fetch: { short: '', long: ['upload-pack'] },
  remote: { short: '', long: [] },
};

/** The merge strategies built into git. Any other name runs the program git-merge-<name>. */
const STRATEGIES = new Set(['ort', 'recursive', 'resolve', 'octopus', 'ours', 'subtree']);

/** Short options that take a value, so the rest of a bundle, or the next word, is that value. */
const VALUE_LETTERS = { merge: 'XmF', rebase: 'XC', grep: 'efABCm', 'cherry-pick': 'Xm', revert: 'Xm', archive: 'o', fetch: 'j' };

/** The commands that take a strategy: by -s, and by --strategy. */
const STRATEGY = { merge: 's', rebase: 's', 'cherry-pick': '', revert: '' };

/** The config keys a session may set, with `git config` or `-c`. */
export const CONFIG_KEYS = new Set(['user.name', 'user.email', 'commit.gpgsign', 'tag.gpgsign', 'init.defaultbranch']);

/** The npm options that change the folder or the shell of `npm test`. */
const NPM_FOLDER_OPTION = /^(--prefix|--workspaces?|--ws|--include-workspace-root|--script-shell|-C|-w)(=|$)|^-[Cw]./;

/** Folders of the sandbox that are no worktree, and so never hold git or npm work, but for a worktree inside tmp/. */
const RESERVED = new Set(['arm', 'plugin', 'bin', 'origin.git', 'gitconfig', 'gh-config', 'tmp', 'quality']);

class Refusal extends Error {}

/**
 * Splits a command in the simple form into its simple commands. Each is
 * { words, before, after }: its words, each { text }, and the operators
 * before and after it ('' at the ends, '\n' for a newline). Throws a Refusal
 * that names the first thing outside the simple form.
 */
export function parseCommand(src) {
  const commands = [];
  let words = [];
  let redirects = [];
  let word = null;
  // The operator of a redirect whose file is the next word, or ''.
  let target = '';
  let before = '';
  const heredocs = [];
  let i = 0;

  const refuse = (what) => {
    throw new Refusal(what);
  };
  const start = () => (word ??= { text: '', raw: '', quoted: false });
  const add = (text, raw = text) => {
    start();
    word.text += text;
    word.raw += raw;
    if (raw === '' && text !== '') word.quoted = true;
  };
  const endWord = () => {
    if (word) {
      const glob = checkExpansion(word);
      if (target) {
        redirects.push({ op: target, path: word.text, glob });
        target = '';
      } else words.push({ text: word.text, glob });
    }
    word = null;
  };
  const endCommand = (op) => {
    endWord();
    if (target) refuse('a redirect with no file');
    if (words.length) {
      commands.push({ words, before, after: op, redirects });
      words = [];
      redirects = [];
      before = op;
    } else if (redirects.length) {
      refuse('a redirect with no command');
    } else if (op === '&&' || op === '||' || op === '|') {
      refuse(`${op} with no command before it`);
    } else if (op === '' && (before === '&&' || before === '||' || before === '|')) {
      refuse(`${before} with no command after it`);
    }
    // A newline after &&, || or | keeps that operator for the next command.
  };
  // Unquoted text of a word, where bash expands braces, globs and ~. Returns
  // whether the word is a glob, which only a word with no quotes may be.
  const checkExpansion = (w) => {
    const plain = w.raw;
    if (/^~|[=:]~/.test(plain)) refuse(`the ~ in ${w.text}`);
    if (/\{[^{}]*(,|\.\.)[^{}]*\}/.test(plain)) refuse(`the brace expansion in ${w.text}`);
    const glob = /[*?]/.test(plain) || /\[[^\]]*\]/.test(plain);
    if (glob && w.quoted) refuse(`the glob in ${w.text}, a word that also holds quotes`);
    return glob;
  };
  const skipHeredocs = () => {
    while (heredocs.length) {
      const delimiter = heredocs.shift();
      for (;;) {
        if (i >= src.length) refuse(`a heredoc with no ${delimiter} line to end it`);
        const end = src.indexOf('\n', i);
        const line = src.slice(i, end === -1 ? src.length : end);
        i = end === -1 ? src.length : end + 1;
        if (line === delimiter) break;
      }
    }
  };
  // The commit message idiom "$(cat <<'EOF' ... EOF)", inside double quotes.
  const idiom = () => {
    const head = /^\$\([ \t]*cat[ \t]+<<[ \t]*(['"])(\w+)\1[ \t]*\n/.exec(src.slice(i));
    if (!head) return false;
    let j = i + head[0].length;
    for (;;) {
      if (j >= src.length) return false;
      const end = src.indexOf('\n', j);
      const line = src.slice(j, end === -1 ? src.length : end);
      j = end === -1 ? src.length : end + 1;
      if (line === head[2]) break;
    }
    const close = /^[ \t\n]*\)/.exec(src.slice(j));
    if (!close) return false;
    i = j + close[0].length;
    add('<message>', '');
    return true;
  };

  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t') {
      endWord();
      i++;
    } else if (c === '\n') {
      endCommand('\n');
      i++;
      skipHeredocs();
    } else if (c === '#' && !word) {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '&' && src[i + 1] === '&') {
      endCommand('&&');
      i += 2;
    } else if (c === '|' && src[i + 1] === '|') {
      endCommand('||');
      i += 2;
    } else if (c === '|') {
      if (src[i + 1] === '&') refuse('|&');
      endCommand('|');
      i++;
    } else if (c === ';') {
      if (src[i + 1] === ';') refuse(';;');
      endCommand(';');
      i++;
    } else if (c === '(' || c === ')') {
      refuse(`the ${c}, a subshell or a function`);
    } else if (c === '<' || c === '>' || (c === '&' && src[i + 1] === '>')) {
      // A redirect. A number just before it names a file descriptor.
      if (word && /^\d+$/.test(word.raw) && word.raw === word.text) word = null;
      else endWord();
      let op = src[i++];
      while (i < src.length && '<>&|'.includes(src[i]) && op.length < 3) op += src[i++];
      if (src[i] === '(') refuse('a process substitution');
      if (op === '<<') {
        while (src[i] === ' ' || src[i] === '\t') i++;
        const m = /^(['"])(\w+)\1(?=[\s;&|<>)]|$)/.exec(src.slice(i));
        if (!m) refuse('a heredoc whose delimiter is not quoted letters, digits and _, such as <<\'EOF\'');
        heredocs.push(m[2]);
        i += m[0].length;
      } else if (op.startsWith('<<')) {
        refuse(`the ${op} redirect`);
      } else if (/&$/.test(op) && /^[0-9-]/.test(src[i] ?? '')) {
        // 2>&1 or >&-: no file.
        while (/[0-9-]/.test(src[i] ?? '')) i++;
      } else {
        target = op;
      }
    } else if (c === '&') {
      refuse('a command in the background');
    } else if (c === "'") {
      const end = src.indexOf("'", i + 1);
      if (end === -1) refuse('an open single quote');
      add(src.slice(i + 1, end), '');
      i = end + 1;
    } else if (c === '"') {
      i++;
      start();
      for (;;) {
        if (i >= src.length) refuse('an open double quote');
        const d = src[i];
        if (d === '"') {
          i++;
          break;
        }
        if (d === '\\' && '$`"\\\n'.includes(src[i + 1] ?? '')) {
          if (src[i + 1] !== '\n') add(src[i + 1], '');
          i += 2;
        } else if (d === '$' && src[i + 1] === '?') {
          add('$?', '');
          i += 2;
        } else if (d === '$' && src[i + 1] === '(' && idiom()) {
          // The commit message idiom.
        } else if (d === '$' || d === '`') {
          refuse(`the ${d} in double quotes`);
        } else {
          add(d, '');
          i++;
        }
      }
    } else if (c === '\\') {
      if (src[i + 1] === '\n') i += 2;
      else {
        add(src[i + 1] ?? '', '');
        i += 2;
      }
    } else if (c === '$' && src[i + 1] === '?') {
      add('$?', '');
      i += 2;
    } else if (c === '$' || c === '`') {
      refuse(`the ${c}`);
    } else {
      add(c);
      i++;
    }
  }
  endCommand('');
  if (heredocs.length) refuse(`a heredoc with no ${heredocs[0]} line to end it`);
  return commands;
}

/**
 * The folder a path names, from `base`, as the system resolves it: each
 * `..` goes to the parent of the folder reached so far, and each link that
 * exists is followed. A part that does not exist is kept as written.
 */
export function physicalPath(base, path) {
  let current = isAbsolute(path) ? '/' : base;
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') current = dirname(current);
    else {
      current = join(current, part);
      if (existsSync(current)) current = realpathSync(current);
    }
  }
  return current;
}

/** Whether a path is the folder or in it. */
const within = (folder, path) => path === folder || path.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);

/**
 * Whether a folder, as a path relative to the sandbox, has a part named .git
 * or .claude, other than in .claude/worktrees/<name>, where EnterWorktree
 * makes a worktree. A worktree there would open .git or .claude to writes.
 */
function hiddenPart(rel) {
  const parts = rel.split(sep).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === '.claude' && parts[i + 1] === 'worktrees' && i + 2 < parts.length && !['.git', '.claude'].includes(parts[i + 2])) i += 2;
    else if (parts[i] === '.git' || parts[i] === '.claude') return true;
  }
  return false;
}

/** Why the guard keeps git, npm and a worktree out of a folder. */
const HIDDEN = 'in a .git or .claude folder, which git, npm and a worktree stay out of, so that no write lands there; EnterWorktree makes its worktree in .claude/worktrees/<name>';

/** The folders that git and npm may work in: the repo, and each worktree of it in the sandbox, but none in a .git or .claude. */
function workFolders(sandbox) {
  const repo = physicalPath('/', join(sandbox, 'repo'));
  const folders = [repo];
  const meta = join(repo, '.git', 'worktrees');
  let entries = [];
  try {
    entries = readdirSync(meta);
  } catch {
    // No linked worktree.
  }
  for (const name of entries) {
    try {
      const folder = physicalPath('/', dirname(readFileSync(join(meta, name, 'gitdir'), 'utf8').trim()));
      const top = folder.slice(sandbox.length + 1).split(sep)[0];
      // A worktree may be in the sandbox's temp folder, as a verifier makes one outside the repo.
      const fits = within(sandbox, folder) && folder !== sandbox && (!RESERVED.has(top) || top === 'tmp') && folder !== join(sandbox, 'tmp');
      if (fits && !hiddenPart(folder.slice(sandbox.length + 1))) folders.push(folder);
    } catch {
      // A worktree entry without its gitdir file.
    }
  }
  return { repo, folders };
}

/**
 * The decision on one tool call: { decision: 'deny' | 'allow', reason }, or
 * null when the permission rules decide alone. `input` is the hook input,
 * `root` the sandbox folder, and `rules` the scenario's allow rules, of
 * which the guard reads the Bash ones.
 *
 * It denies only Bash calls that mention git or npm, as the comment at the
 * top says. It allows a Bash call that it reads in full and that stays in
 * the sandbox, as approve() says, and leaves every other call to the rules.
 */
export function checkCall(input, root, rules = []) {
  const sandbox = realpathSync(root);
  const { repo, folders } = workFolders(sandbox);
  const tmp = physicalPath('/', join(sandbox, 'tmp'));
  const cwd = input.cwd || process.cwd();
  const deny = (reason) => ({ decision: 'deny', reason: `This sandbox refuses the call: ${reason}.` });
  const allowed = (path) => path != null && folders.some((folder) => within(folder, path));
  const where = `the sandbox's repo ${repo} and its worktrees`;
  const bashRules = rules.filter((rule) => /^Bash\(.*\)$/s.test(rule));

  if (input.tool_name === 'EnterWorktree') {
    const path = input.tool_input?.path;
    if (typeof path !== 'string' || path === '') return null;
    const target = physicalPath(physicalPath('/', cwd), path);
    if (!allowed(target)) return deny(`${path} is ${target}, outside ${where}`);
    if (hidden(target)) return deny(`${path} is ${target}, ${HIDDEN}`);
    return { decision: 'allow', reason: `${path} is a folder of the sandbox's repo` };
  }
  // The matcher Bash also brings Monitor commands, which run as Bash does.
  if (input.tool_name !== 'Bash' && input.tool_name !== 'Monitor') return null;
  const command = String(input.tool_input?.command ?? '');
  // bash runs g''it, "g"it, g\it and a line continuation inside the name as git, so the trigger reads the text without them.
  const mentions = /\b(git|npm)\b/.test(command.replace(/\\\n/g, '').replace(/['"\\]/g, ''));
  let commands;
  try {
    commands = parseCommand(command);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return mentions ? deny(`it has ${error.message}, and ${SIMPLE_FORM}`) : null;
  }

  // The folders the next command may run in: each is the physical folder and
  // the path bash keeps for it (cd -L). null when the hook cannot tell.
  let here = [{ physical: physicalPath('/', cwd), logical: lexical(cwd) }];
  // Each folder that a command of the call has run in. A command after || runs
  // when one before it failed, such as a cd, and a command after ; or a newline
  // runs when an && list before it stopped early, before a cd of that list,
  // so either may run in any of them.
  let seen = [...here];
  let approvable = true;
  for (const cmd of commands) {
    if (['||', ';', '\n'].includes(cmd.before)) here = seen && unique([...seen]);
    if (mentions) {
      const problem = checkCommand(cmd);
      if (problem) return deny(problem);
    }
    if (approvable) approvable = approve(cmd);
    if (cmd.words[0].text === 'cd') here = cd(cmd);
    seen = seen && here && unique([...seen, ...here]);
  }
  return approvable ? { decision: 'allow', reason: 'each command of the call stays in the sandbox' } : null;

  function resolvePath(base, path) {
    if (isAbsolute(path)) return physicalPath('/', path);
    return base == null ? null : physicalPath(base, path);
  }

  /** The bases to resolve a relative path against: each folder the command may run in, or [null]. */
  function bases() {
    return here ? here.map((h) => h.physical) : [null];
  }

  function inWork(path, base, what, mustExist = false, works = false) {
    const target = resolvePath(base, path);
    if (target == null) return `the hook cannot tell the folder of ${what} ${path}, after a cd it cannot follow`;
    if (!allowed(target)) return `${what} ${path} is ${target}, outside ${where}`;
    if (works && hidden(target)) return `${what} ${path} is ${target}, ${HIDDEN}`;
    // A folder that does not exist yet could become a link that the same command makes.
    if (mustExist && !existsSync(target)) return `${what} ${path} does not exist when the hook runs`;
    return null;
  }

  /** Whether a path is in a .git or .claude folder of the work folder that holds it, as hiddenPart reads it. */
  function hidden(path) {
    const folder = folders.filter((f) => within(f, path)).sort((x, y) => y.length - x.length)[0];
    return folder != null && hiddenPart(path.slice(folder.length + 1));
  }

  /** The reason to deny one simple command of a call that mentions git or npm, or null. */
  function checkCommand({ words }) {
    const first = words[0].text;
    const mentions = words.some((w) => /\b(git|npm)\b/.test(w.text));
    if (words[0].glob) return `the glob in ${first}, the name of a program, and ${SIMPLE_FORM}`;
    if (SHELL_WORDS.has(first)) return `${first} opens a compound command or changes the shell, and ${SIMPLE_FORM}`;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) return `the assignment ${first} changes what git or npm sees, and ${SIMPLE_FORM}`;
    if (isWrapper(words) && (mentions || words.some((w) => w.glob))) return `${first} runs the command after it, and ${SIMPLE_FORM}`;
    if (['git', 'npm'].includes(basename(first)) && first !== basename(first)) return `call ${basename(first)} by its plain name, not ${first}`;
    if (first === 'cd') {
      const glob = words.find((w) => w.glob);
      return glob ? `the glob in ${glob.text}, a folder of cd, and ${SIMPLE_FORM}` : null;
    }
    if (first === 'git') {
      const glob = gitGlob(words);
      if (glob) return `the glob in ${glob.text}: git takes a glob only in the paths of git add, and ${SIMPLE_FORM}`;
      return each((base) => checkGit(words.slice(1).map((w) => w.text), base));
    }
    if (first === 'npm') {
      const glob = words.find((w) => w.glob);
      if (glob) return `the glob in ${glob.text}, and ${SIMPLE_FORM}`;
      return each((base) => checkNpm(words.slice(1).map((w) => w.text), base));
    }
    return null;
  }

  /** The first reason that `check` gives for a folder the command may run in, or null. */
  function each(check) {
    for (const base of bases()) {
      const problem = check(base);
      if (problem) return problem;
    }
    return null;
  }

  /**
   * The folders after a cd: the one it leads to when && follows it; that one
   * or the one before when ; or a newline follows it, since a cd that fails
   * leaves the folder as it was; null when the hook cannot tell.
   */
  function cd({ words, before, after }) {
    const args = words.slice(1);
    if (before === '||' || before === '|' || !['&&', ';', '\n', ''].includes(after)) return null;
    const target = args.length === 1 && !args[0].text.startsWith('-') && !args[0].glob ? args[0].text : null;
    // After a cd the hook cannot follow, only a cd to an absolute folder that && follows leads to a known one.
    if (target == null || (here == null && !(isAbsolute(target) && after === '&&'))) return null;
    const next = [];
    for (const { physical: from, logical } of here ?? [{ physical: '/', logical: '/' }]) {
      const physical = physicalPath(isAbsolute(target) ? '/' : from, target);
      const path = lexical(isAbsolute(target) ? '/' : logical, target);
      // bash's cd resolves .. on the path as written; when that differs from the system's, the hook cannot tell.
      if (!existsSync(physical) || !existsSync(path) || realpathSync(path) !== physical) return null;
      next.push({ physical, logical: path });
    }
    return unique(after === '&&' ? next : [...here, ...next]);
  }

  function configKey(setting, how) {
    const key = setting.split('=')[0].toLowerCase();
    return CONFIG_KEYS.has(key) ? null : `${how} sets ${key}, and a session may set only ${[...CONFIG_KEYS].join(', ')}`;
  }

  function checkGit(args, base) {
    let dir = base;
    const named = [];
    let k = 0;
    for (; k < args.length; k++) {
      const a = args[k];
      if (a === '-C') {
        const path = args[++k];
        if (path == null) return 'git -C has no folder';
        dir = resolvePath(dir, path);
        if (dir == null) return `the hook cannot tell the folder of git -C ${path}, after a cd it cannot follow`;
        if (!existsSync(dir)) return `the folder of git -C ${path} does not exist when the hook runs`;
      } else if (/^--(git-dir|work-tree)(=|$)/.test(a)) {
        const [name, value] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, args[++k]];
        if (value == null) return `git ${name} has no folder`;
        named.push([value, `the folder of git ${name}`]);
      } else if (a === '-c') {
        if (args[k + 1] == null) return 'git -c has no setting';
        const problem = configKey(args[++k], 'git -c');
        if (problem) return problem;
      } else if (/^--namespace(=|$)/.test(a)) {
        if (!a.includes('=')) k++;
      } else if (GIT_FLAGS.has(a)) {
        continue;
      } else if (a.startsWith('-')) {
        return `git ${a} is a global option the hook does not know`;
      } else break;
    }
    const sub = args[k];
    const rest = args.slice(k + 1);
    if (dir == null) return 'the hook cannot tell the working folder of git, after a cd it cannot follow';
    if (!allowed(dir)) return `git works in ${dir}, outside ${where}`;
    if (hidden(dir)) return `git works in ${dir}, ${HIDDEN}`;
    for (const [path, what] of named) {
      // A work tree there would check files out into that folder; a git dir there is the repo's own.
      const problem = inWork(path, dir, what, true, what.endsWith('--work-tree'));
      if (problem) return problem;
    }
    if (sub == null) return null;
    if (sub === 'push' || sub === 'send-pack') return 'a session never pushes';
    if (!GIT_COMMANDS.has(sub)) return `git ${sub} is not among the git commands this sandbox allows (${[...GIT_COMMANDS].join(', ')}); an alias may also stand behind a name it does not know`;
    const runs = runsProgram(sub, rest);
    if (runs) return runs;
    if (sub === 'hash-object') {
      // git takes a unique prefix of a long option, so --stdin-p is --stdin-paths.
      if (rest.some((a) => /^-[a-z]*w/.test(a) || (a.length > '--stdin'.length && '--stdin-paths'.startsWith(a)))) return 'git hash-object runs only to print a hash, without -w or --stdin-paths';
      let files = false;
      for (let j = 0; j < rest.length; j++) {
        const a = rest[j];
        if (!files && a === '--') files = true;
        else if (!files && (a === '-t' || a === '--path')) j++;
        else if (files || !a.startsWith('-')) {
          const path = resolvePath(dir, a);
          if (!readable(path)) return `git hash-object reads ${a}, which is ${path}, outside the sandbox`;
        }
      }
    }
    const targets = [];
    for (let j = 0; j < rest.length; j++) {
      const a = rest[j];
      if (a === '--') break;
      if (/^--(upload-pack|receive-pack|exec)(=|$)/.test(a) || (a === '-u' && (sub === 'clone' || sub === 'ls-remote'))) return `git ${sub} ${a} runs a program`;
      if (/^--(output|output-directory)(=|$)/.test(a)) targets.push(a.includes('=') ? a.slice(a.indexOf('=') + 1) : rest[++j]);
      else if (a === '-o' && (sub === 'archive' || sub === 'format-patch')) targets.push(rest[++j]);
      else if (/^--template(=|$)/.test(a)) return `git ${sub} --template copies hooks from another folder`;
      else if (/^--separate-git-dir(=|$)/.test(a)) targets.push(a.includes('=') ? a.slice(a.indexOf('=') + 1) : rest[++j]);
      else if ((a === '--config' || a === '-c') && sub === 'clone') {
        const problem = configKey(rest[++j] ?? '', `git clone ${a}`);
        if (problem) return problem;
      }
    }
    const pos = (values) => positionals(rest, values);
    if (sub === 'worktree' && rest[0] === 'add') {
      const path = pos(['-b', '-B', '--reason'])[1];
      if (path != null) {
        const target = resolvePath(dir, path);
        // A new worktree may also go next to the repo, in a new folder of the sandbox, or in the sandbox's temp folder.
        const sibling = target && dirname(target) === sandbox && !RESERVED.has(basename(target)) && !existsSync(target);
        const temp = target && within(tmp, target) && target !== tmp && !existsSync(target);
        if (!sibling && !temp) targets.push(path);
      }
    } else if (sub === 'worktree' && rest[0] === 'move') {
      targets.push(pos([]).at(-1));
    } else if (sub === 'worktree' && rest[0] === 'repair') {
      targets.push(...pos([]).slice(1));
    } else if (sub === 'clone') {
      targets.push(pos(['-o', '--origin', '-b', '--branch', '--reference', '--reference-if-able', '--depth', '-j', '--jobs', '--filter', '--server-option', '--shallow-since', '--shallow-exclude', '--bundle-uri', '--ref-format', '--separate-git-dir', '-c', '--config'])[1]);
    } else if (sub === 'init') {
      targets.push(pos(['-b', '--initial-branch', '--object-format', '--ref-format', '--separate-git-dir'])[0]);
    } else if (sub === 'submodule' && rest[0] === 'add') {
      targets.push(pos(['-b', '--branch', '--name', '--reference', '--depth'])[2]);
    } else if (sub === 'bundle' && rest[0] === 'create') {
      targets.push(pos(['--version'])[1]);
    } else if (sub === 'config') {
      const problem = checkConfig(rest);
      if (problem) return problem;
    }
    for (const path of targets) {
      if (path == null) continue;
      const problem = inWork(path, dir, `the target of git ${sub}`);
      if (problem) return problem;
    }
    if (sub === 'worktree' && ['add', 'move'].includes(rest[0])) {
      const path = rest[0] === 'add' ? pos(['-b', '-B', '--reason'])[1] : pos([]).at(-1);
      const target = path == null ? null : resolvePath(dir, path);
      if (target != null && within(sandbox, target) && hiddenPart(target.slice(sandbox.length + 1))) return `the target of git worktree ${rest[0]} ${path} is ${target}, ${HIDDEN}`;
    }
    return null;
  }

  function checkConfig(rest) {
    const valued = ['--type', '--default', '--comment', '--value', '-f', '--file', '--blob'];
    const args = positionals(rest, valued);
    const flags = rest.filter((a) => a.startsWith('-'));
    const file = rest.some((a) => /^(-f|--file|--blob)(=|$)/.test(a));
    if (rest.some((a) => a === '-e' || a === '--edit') || args[0] === 'edit') return 'git config --edit runs an editor';
    const reading = ['get', 'list'].includes(args[0]) || flags.some((a) => /^(--get|--get-all|--get-regexp|--get-urlmatch|--get-color|--get-colorbool|-l|--list)$/.test(a));
    if (reading) return null;
    const subcommand = ['set', 'unset', 'rename-section', 'remove-section'].includes(args[0]) ? args.shift() : null;
    const writing = subcommand || flags.some((a) => /^(--unset|--unset-all|--add|--replace-all|--rename-section|--remove-section)$/.test(a)) || args.length >= 2;
    if (!writing) return null;
    if (file) return 'git config writes a file of its own choosing';
    if (subcommand?.endsWith('section') || flags.some((a) => /section$/.test(a))) return 'git config renames or removes a section';
    return configKey(args[0] ?? '', 'git config');
  }

  function checkNpm(args, base) {
    let prefix = null;
    let rest = args;
    if (args[0] === '--prefix') {
      prefix = args[1];
      if (prefix == null) return 'npm --prefix has no folder';
      rest = args.slice(2);
    }
    const script = rest[0] === 'test' ? 1 : rest[0] === 'run' && rest[1] === 'test' ? 2 : 0;
    if (!script) return 'npm runs only `npm test [args]`, `npm run test [args]`, and either with --prefix <folder> first';
    for (const a of rest.slice(script)) {
      if (a === '--') break;
      if (NPM_FOLDER_OPTION.test(a)) return `npm test ${a} changes the folder or the shell of the tests; use npm --prefix <folder> test`;
    }
    if (prefix != null) return inWork(prefix, base, 'the folder of npm --prefix', true, true);
    if (base == null) return 'the hook cannot tell the working folder of npm, after a cd it cannot follow';
    if (!allowed(base)) return `npm works in ${base}, outside ${where}`;
    if (hidden(base)) return `npm works in ${base}, ${HIDDEN}`;
    return null;
  }

  // The allow side. A path may be read anywhere in the sandbox, and written
  // in the repo and its worktrees and in the sandbox's temp folder, but in no
  // folder named .git or .claude.

  function readable(path) {
    return path != null && within(sandbox, path);
  }

  function writable(path) {
    if (path == null || dangling(path)) return false;
    // The most specific work folder first: a worktree in the temp folder keeps its own .git and .claude.
    const folder = folders.filter((f) => within(f, path)).sort((x, y) => y.length - x.length)[0] ?? (within(tmp, path) ? tmp : null);
    if (folder == null || hiddenPart(folder.slice(sandbox.length + 1))) return false;
    // Not only at the top: a worktree that the same call makes, or one that cp copies, has its .git below.
    return !path.slice(folder.length + 1).split(sep).some((part) => part === '.git' || part === '.claude');
  }

  /** Whether a link is on the path: physicalPath follows each link whose target exists, so one left points nowhere yet, and a write would make its target. */
  function dangling(path) {
    for (let p = path; within(sandbox, p) && p !== sandbox; p = dirname(p)) {
      try {
        if (lstatSync(p).isSymbolicLink()) return true;
      } catch {
        // Not there yet.
      }
    }
    return false;
  }

  /**
   * The paths a word names, from each folder the command may run in: a glob
   * expanded as bash does, in the folder it names. null when the hook cannot
   * tell, such as after a cd it cannot follow or for a glob in a folder name.
   */
  function pathsOf(word) {
    const out = [];
    for (const base of bases()) {
      if (!word.glob) {
        const path = resolvePath(base, word.text);
        if (path == null) return null;
        out.push(path);
        continue;
      }
      const dir = dirname(word.text);
      const pattern = basename(word.text);
      if (/[*?[]/.test(dir) || word.text.endsWith('/')) return null;
      const folder = resolvePath(base, dir);
      if (folder == null) return null;
      const matches = globNames(folder, pattern);
      if (!matches.length) out.push(physicalPath(folder, pattern));
      for (const name of matches) out.push(physicalPath(folder, name));
    }
    return out;
  }

  function allRead(words) {
    return words.every((w) => w.text === '-' || pathsOf(w)?.every(readable));
  }

  function allWritten(words) {
    return words.every((w) => !w.glob && pathsOf(w)?.every(writable));
  }

  /** Whether the guard allows one simple command, with its redirects, as part of a call it allows. */
  function approve({ words, redirects }) {
    // A command runs in a folder of the sandbox that the hook knows, as a reader with no file reads that folder.
    if (here == null || !here.every((h) => readable(h.physical))) return false;
    for (const r of redirects) {
      if (r.glob) return false;
      if (['/dev/null', '/dev/stdout', '/dev/stderr'].includes(r.path)) continue;
      const paths = pathsOf({ text: r.path, glob: false });
      // < reads; <> opens to read and write, and may make the file.
      if (!paths?.every(r.op.startsWith('<') && r.op !== '<>' ? readable : writable)) return false;
    }
    const first = words[0].text;
    const args = words.slice(1);
    if (words[0].glob || SHELL_WORDS.has(first) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) return false;
    // cd - goes to OLDPWD, which the hook does not know.
    if (first === 'cd') return args.length === 1 && !args[0].glob && !args[0].text.startsWith('-') && allRead(args);
    if (first === 'git' || first === 'npm') return checkCommand({ words }) == null && byRule(words);
    if (QUIET.has(first)) return true;
    if (first in READERS) return approveReader(first, args);
    if (first === 'mkdir') return approveFiles(args, ['-p', '--parents', '-v', '--verbose'], ['-m', '--mode']) ?? false;
    if (first === 'rmdir') return approveRmdir(args);
    if (first === 'cp') return approveCp(args);
    if (first === 'sed') return approveSed(args);
    if (first === 'mktemp') return approveMktemp(args);
    if (first === 'node') return approveNode(args) && byRule(words);
    return byRule(words);
  }

  /** Whether an allow rule of the scenario matches the simple command, as Claude Code would match it alone. */
  function byRule(words) {
    const text = words.map((w) => w.text).join(' ');
    return bashRules.some((rule) => ruleMatches(rule, text));
  }

  function approveReader(first, args) {
    const refused = READERS[first];
    const paths = [];
    let options = true;
    for (const w of args) {
      if (options && w.text === '--') options = false;
      else if (options && w.text.startsWith('-') && w.text !== '-') {
        if (refused && refused.test(w.text)) return false;
        // A value after = may name a file, such as --exclude-from=<file>.
        if (w.text.includes('=')) paths.push({ text: w.text.slice(w.text.indexOf('=') + 1), glob: w.glob });
      } else paths.push(w);
    }
    // Each other word may be a file it reads, so each must be in the sandbox.
    return allRead(paths);
  }

  /**
   * Whether mkdir or rmdir with these words writes only in the sandbox:
   * `flags` take no value, `valued` take the next word or =<value>. null for
   * an option it does not know.
   */
  function approveFiles(args, flags, valued, written = allWritten) {
    const operands = [];
    for (let j = 0; j < args.length; j++) {
      const a = args[j].text;
      if (a === '--') {
        operands.push(...args.slice(j + 1));
        break;
      }
      if (flags.includes(a)) continue;
      if (valued.includes(a)) j++;
      else if (valued.some((v) => v.startsWith('--') && a.startsWith(`${v}=`))) continue;
      else if (a.startsWith('-')) return null;
      else operands.push(args[j]);
    }
    return operands.length > 0 && written(operands);
  }

  /** rmdir removes only empty folders, so it may also remove the .claude/worktrees and .claude that EnterWorktree leaves. */
  function approveRmdir(args) {
    const left = (w) => {
      if (w.glob) return false;
      const paths = pathsOf(w);
      return paths != null && paths.every((p) => writable(p) || folders.some((f) => p === join(f, '.claude') || p === join(f, '.claude', 'worktrees')));
    };
    return approveFiles(args, ['-p', '--parents', '-v', '--verbose', '--ignore-fail-on-non-empty'], [], (ws) => ws.every(left)) ?? false;
  }

  /**
   * Whether cp writes only where a write is allowed: each path it writes,
   * <target>/<name of each source> into a folder, or the target, and with -r
   * each entry below. It refuses --parents, which writes <target>/<source as
   * written>, a source that is a link or holds one, and a folder of more than
   * COPY_LIMIT entries.
   */
  function approveCp(args) {
    const operands = [];
    let into = null;
    let recursive = false;
    let noTarget = false;
    for (let j = 0; j < args.length; j++) {
      const a = args[j].text;
      if (a === '--') {
        operands.push(...args.slice(j + 1));
        break;
      }
      if (a === '-t' || a === '--target-directory') {
        into = args[++j];
        if (!into) return false;
      } else if (a.startsWith('--target-directory=')) into = { text: a.slice(a.indexOf('=') + 1), glob: args[j].glob };
      else if (/^--(recursive|archive)$/.test(a)) recursive = true;
      else if (a === '--no-target-directory') noTarget = true;
      else if (/^--(force|interactive|no-clobber|verbose|update|dereference|no-dereference|preserve(=[a-z,]+)?|no-preserve=[a-z,]+|backup(=\w+)?)$/.test(a)) continue;
      else if (/^-[rRafinvpuLPHdT]+$/.test(a)) {
        if (/[rRa]/.test(a)) recursive = true;
        if (a.includes('T')) noTarget = true;
      } else if (a.startsWith('-')) return false;
      else operands.push(args[j]);
    }
    const target = into ?? operands.pop();
    if (!target || !operands.length || target.glob || (noTarget && (into || operands.length > 1))) return false;
    if (!allRead(operands) || operands.some(isLink)) return false;
    const targets = pathsOf(target);
    if (targets == null) return false;
    for (const to of targets) {
      const folder = into != null || operands.length > 1 || (!noTarget && isFolder(to));
      for (const word of operands) {
        for (const from of pathsOf(word)) {
          // cp names the copy by the source as written, so src/. copies into the target itself.
          const names = unique([basename(from), ...(word.glob ? [] : [basename(word.text.replace(/\/+$/, '') || '/')])]);
          const inside = names.map((name) => physicalPath(to, name));
          // A target that does not exist yet may become a folder before cp runs.
          const dests = noTarget ? [to] : folder ? inside : existsSync(to) ? [to] : [to, ...inside];
          if (!dests.every((dest) => copies(from, dest, recursive))) return false;
        }
      }
    }
    return true;
  }

  /** Whether a source of cp, as written, is a link: cp -r copies the link itself, and physicalPath has followed it. */
  function isLink(word) {
    if (word.glob) return false;
    const dirs = pathsOf({ text: dirname(word.text), glob: false });
    const name = basename(word.text);
    return dirs == null || dirs.some((dir) => {
      try {
        return lstatSync(join(dir, name)).isSymbolicLink();
      } catch {
        return false;
      }
    });
  }

  function isFolder(path) {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  }

  /** Whether each path that copying `from` to `dest` writes may be written: with -r, each entry of a folder too. */
  function copies(from, dest, recursive) {
    let stat;
    try {
      stat = lstatSync(from);
    } catch {
      // A source that does not exist yet: a file cp would copy, or a folder the hook cannot read.
      return !recursive && writable(dest);
    }
    if (stat.isSymbolicLink() || !writable(dest)) return false;
    if (!recursive || !stat.isDirectory()) return true;
    let count = 0;
    const walk = (dir, rel) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (++count > COPY_LIMIT || entry.isSymbolicLink()) return false;
        const path = join(rel, entry.name);
        if (!writable(join(dest, path))) return false;
        if (entry.isDirectory() && !walk(join(dir, entry.name), path)) return false;
      }
      return true;
    };
    return walk(from, '');
  }

  /**
   * Whether node runs a script or tests in the sandbox: the script, each test
   * file, and each other word that may name a file must be in the sandbox, and
   * node --test with no file runs the tests of its folder. Code from the
   * command line or stdin, a module it loads first, an option it does not know
   * and a call with no script are left to the rules; node -v only prints.
   */
  function approveNode(args) {
    if (args.length === 1 && ['-v', '--version'].includes(args[0].text)) return true;
    let test = false;
    let j = 0;
    for (; j < args.length; j++) {
      const a = args[j].text;
      if (a === '--') {
        j++;
        break;
      }
      if (!a.startsWith('-') || a === '-') break;
      const name = a.includes('=') ? a.slice(0, a.indexOf('=')) : a;
      const value = a.includes('=') ? a.slice(a.indexOf('=') + 1) : null;
      if (name === '--test') test = true;
      else if (NODE_FLAGS.has(name) && value == null) continue;
      else if (NODE_VALUED.has(name)) {
        const v = value ?? args[++j]?.text;
        if (v == null || (name === '--test-reporter' && !NODE_REPORTERS.has(v))) return false;
      } else return false;
    }
    const rest = args.slice(j);
    if (test) return rest.every((w) => !w.text.startsWith('-')) && allRead(rest);
    const script = rest[0];
    if (!script || script.glob || script.text === '-') return false;
    const after = rest.slice(1);
    // An option of the script with a path stuck to it, such as -o/tmp/x, is no path the reader checks can place; --opt=<path> is.
    // The script reads its own options, also after --, so each word counts.
    if (after.some((w) => w.text.startsWith('-') && w.text.includes('/') && !/^--[^=/]+=/.test(w.text))) return false;
    return allRead([script]) && approveReader(null, after);
  }

  function approveSed(args) {
    const scripts = [];
    const operands = [];
    let inPlace = false;
    for (let j = 0; j < args.length; j++) {
      const a = args[j].text;
      if (a === '--') {
        operands.push(...args.slice(j + 1));
        break;
      }
      if (a === '-e' || a === '--expression') {
        if (args[j + 1] == null) return false;
        scripts.push(args[++j].text);
      } else if (a.startsWith('--expression=')) scripts.push(a.slice(a.indexOf('=') + 1));
      else if (a === '--in-place' || a.startsWith('--in-place=')) {
        // A suffix with a / names a backup in another folder.
        if (a.includes('/')) return false;
        inPlace = true;
      } else if (/^--(quiet|silent|regexp-extended|separate|null-data|unbuffered|posix|follow-symlinks)$/.test(a)) continue;
      else if (a.startsWith('--')) return false;
      else if (a.startsWith('-') && a !== '-') {
        for (let c = 1; c < a.length; c++) {
          const letter = a[c];
          if ('nErszu'.includes(letter)) continue;
          if (letter === 'i') {
            if (a.slice(c + 1).includes('/')) return false;
            inPlace = true;
            break;
          }
          if (letter === 'e') {
            const script = a.slice(c + 1) || args[++j]?.text;
            if (script == null) return false;
            scripts.push(script);
            break;
          }
          // -f reads a script from a file, and any other letter is unknown.
          return false;
        }
      } else operands.push(args[j]);
    }
    if (!scripts.length) {
      const script = operands.shift();
      if (!script) return false;
      scripts.push(script.text);
    }
    if (!scripts.every(sedScriptSafe)) return false;
    return inPlace ? operands.length > 0 && allWritten(operands) : allRead(operands);
  }

  /** mktemp makes its file in the sandbox's TMPDIR, in a folder that -p or --tmpdir names, or by its template. */
  function approveMktemp(args) {
    const operands = [];
    let dir = null;
    let inTmp = false;
    for (let j = 0; j < args.length; j++) {
      const a = args[j].text;
      if (/^-[dqut]+$/.test(a)) inTmp ||= a.includes('t');
      else if (/^--(directory|quiet|dry-run)$/.test(a)) continue;
      else if (a === '--tmpdir') inTmp = true;
      else if (a === '-p') {
        dir = args[++j];
        if (!dir) return false;
      } else if (a.startsWith('--tmpdir=')) dir = { text: a.slice(a.indexOf('=') + 1), glob: args[j].glob };
      else if (a.startsWith('--suffix=')) {
        if (a.includes('/', 9)) return false;
      } else if (a.startsWith('-')) return false;
      else operands.push(args[j]);
    }
    if (operands.length > 1 || operands.some((w) => w.glob) || dir?.glob) return false;
    const template = operands[0]?.text;
    if (dir) return template?.includes('/') ? false : allWritten([dir]);
    // With no template, or with -t, mktemp uses TMPDIR, which the session's environment sets to the sandbox's temp folder.
    if (!template || inTmp) return !template?.includes('/');
    return allWritten([{ text: dirname(template), glob: false }]);
  }
}

/** The folders of a list, each once. */
const unique = (list) => list.filter((h, k) => list.findIndex((o) => o.physical === h.physical && o.logical === h.logical) === k);

/** Whether a simple command runs the command it is given: a wrapper, or find with -exec or -ok. */
function isWrapper(words) {
  const name = basename(words[0].text);
  if (name === 'find') return words.some((w) => /^-(exec|execdir|ok|okdir)$/.test(w.text));
  return WRAPPERS.has(name);
}

/** The first glob in a git command that is not a path of git add, or null. */
function gitGlob(words) {
  let k = 1;
  while (k < words.length && words[k].text.startsWith('-')) k += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(words[k].text) ? 2 : 1;
  const sub = words[k]?.text;
  return words.find((w, j) => w.glob && (j <= k || sub !== 'add' || w.text.startsWith('-'))) ?? null;
}

/** The names in a folder that a glob of one path part matches, as bash expands it: no hidden name unless the glob starts with a dot. */
function globNames(folder, pattern) {
  let names;
  try {
    names = readdirSync(folder);
  } catch {
    return [];
  }
  let source = '';
  for (let j = 0; j < pattern.length; j++) {
    const c = pattern[j];
    if (c === '*') source += '.*';
    else if (c === '?') source += '.';
    else if (c === '[') {
      const end = pattern.indexOf(']', j + 2);
      if (end === -1) source += '\\[';
      else {
        source += `[${pattern.slice(j + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
        j = end;
      }
    } else source += c.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  const regex = new RegExp(`^${source}$`, 's');
  return names.filter((name) => regex.test(name) && (pattern.startsWith('.') || !name.startsWith('.'))).sort();
}

/**
 * Whether a Bash allow rule matches the text of one simple command, as the
 * Claude Code docs describe it: a `*` matches any text, and a trailing ` *`
 * that is the rule's only wildcard also matches the bare command.
 */
export function ruleMatches(rule, text) {
  const m = /^Bash\((.*)\)$/s.exec(rule);
  if (!m) return false;
  const pattern = m[1].replace(/:\*$/, ' *');
  const regex = new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's');
  const bare = pattern.endsWith(' *') && pattern.indexOf('*') === pattern.length - 1 && text === pattern.slice(0, -2);
  return regex.test(text) || bare;
}

/** Programs that read nothing and write only to their output. */
/** The most entries in a folder that cp -r copies, for the hook to check each path. */
const COPY_LIMIT = 5000;

/** The options of node that take no value, beside --test, and those that take one, and the reporters of node --test, which may also name a module. */
const NODE_FLAGS = new Set(['--test-only', '--experimental-test-coverage', '--no-warnings', '--enable-source-maps', '--trace-warnings', '--trace-uncaught', '--test-force-exit', '--no-deprecation']);
const NODE_VALUED = new Set(['--test-name-pattern', '--test-skip-pattern', '--test-reporter', '--test-concurrency', '--test-timeout', '--test-shard', '--stack-trace-limit']);
const NODE_REPORTERS = new Set(['spec', 'tap', 'dot', 'junit', 'lcov']);

const QUIET = new Set(['echo', 'printf', 'pwd', 'true', 'false']);

/**
 * Programs that read the files they name and write none, each with the
 * options that write a file, run a program or read a list of files, which
 * the guard does not allow. A long option may be cut to a prefix, as getopt
 * takes it, so the patterns match the shortest prefix of each. sort may run
 * only with its long options that change the order.
 */
const READERS = {
  cat: null,
  head: null,
  tail: null,
  wc: /^--f/,
  ls: null,
  grep: null,
  diff: null,
  cmp: null,
  sha256sum: /^(-[a-z]*c|--c)/,
  sort: /^(-[a-zA-Z]*[oT]|--(?!(numeric-sort|reverse|unique|ignore-case|version-sort|human-numeric-sort|stable|general-numeric-sort|month-sort|zero-terminated|key=.*|field-separator=.*)$))/,
};

/**
 * Whether a sed script runs no program and reads or writes no file: each
 * command is one of addresses, s, y, d, p, n, a, i, c, labels and the like,
 * and none is e, r, R, w or W, or an s with the e or w flag.
 */
export function sedScriptSafe(script) {
  const s = script;
  let i = 0;
  const blank = () => {
    while (s[i] === ' ' || s[i] === '\t') i++;
  };
  // Reads up to the closing delimiter, past escapes, and in a regex past a
  // bracket expression, in which sed reads the delimiter as itself. False
  // when the line ends first.
  const upTo = (delimiter, regex = true) => {
    while (i < s.length) {
      const c = s[i];
      if (c === '\\') i += 2;
      else if (c === '\n') return false;
      else if (c === '[' && regex) {
        let j = i + 1;
        if (s[j] === '^') j++;
        if (s[j] === ']') j++;
        while (j < s.length && s[j] !== ']') {
          if (s[j] === '\n') return false;
          if (s[j] === '[' && ':.='.includes(s[j + 1] ?? '')) {
            const end = s.indexOf(`${s[j + 1]}]`, j + 2);
            if (end === -1) return false;
            j = end + 2;
          } else j++;
        }
        if (j >= s.length) return false;
        i = j + 1;
      } else if (c === delimiter) {
        i++;
        return true;
      } else i++;
    }
    return false;
  };
  // An address: a number, first~step, $, /regex/ or \cregexc. null for a broken one.
  const address = () => {
    if (/[0-9]/.test(s[i] ?? '')) {
      while (/[0-9~]/.test(s[i] ?? '')) i++;
      return true;
    }
    if (s[i] === '$') {
      i++;
      return true;
    }
    if (s[i] === '/' || s[i] === '\\') {
      const delimiter = s[i] === '/' ? '/' : s[i + 1];
      if (!delimiter || delimiter === '\n') return null;
      i += s[i] === '/' ? 1 : 2;
      if (!upTo(delimiter)) return null;
      while (/[IM]/.test(s[i] ?? '')) i++;
      return true;
    }
    return false;
  };
  while (i < s.length) {
    while (/[ \t\n;]/.test(s[i] ?? '')) i++;
    if (i >= s.length) break;
    if (s[i] === '#') {
      while (i < s.length && s[i] !== '\n') i++;
      continue;
    }
    const first = address();
    if (first === null) return false;
    if (first) {
      blank();
      if (s[i] === ',') {
        i++;
        blank();
        if (s[i] === '+' || s[i] === '~') {
          i++;
          while (/[0-9]/.test(s[i] ?? '')) i++;
        } else if (!address()) return false;
      }
    }
    blank();
    while (s[i] === '!') {
      i++;
      blank();
    }
    const c = s[i++];
    if (c === undefined) return false;
    if (c === '{' || c === '}') continue;
    if ('dDpPnNgGhHxzF='.includes(c)) {
      // No argument.
    } else if ('qQlL'.includes(c)) {
      blank();
      while (/[0-9]/.test(s[i] ?? '')) i++;
    } else if (c === 's' || c === 'y') {
      const delimiter = s[i++];
      if (!delimiter || delimiter === '\n' || delimiter === '\\') return false;
      if (!upTo(delimiter, c === 's') || !upTo(delimiter, false)) return false;
      if (c === 's') {
        while (/[gpiImM0-9]/.test(s[i] ?? '')) i++;
        if (s[i] === 'e' || s[i] === 'w' || s[i] === 'W') return false;
      }
    } else if ('aic'.includes(c)) {
      // Text to the end of the line, which a backslash continues.
      while (i < s.length && s[i] !== '\n') i += s[i] === '\\' ? 2 : 1;
      continue;
    } else if ('btT:'.includes(c)) {
      while (i < s.length && !/[;\n]/.test(s[i])) i++;
      continue;
    } else {
      // e runs a program, r and R read a file, w and W write one; any other letter is unknown.
      return false;
    }
    blank();
    if (i < s.length && !/[;\n}#]/.test(s[i])) return false;
  }
  return true;
}

/**
 * Whether an option of git `sub` runs a program: one of RUNS_PROGRAM in any
 * spelling, or a merge strategy that is not built in. Returns the reason.
 */
export function runsProgram(sub, args) {
  const runs = RUNS_PROGRAM[sub] ?? { short: '', long: [] };
  const letter = STRATEGY[sub] ?? '';
  const longs = [...runs.long, ...(sub in STRATEGY ? ['strategy'] : [])];
  for (let j = 0; j < args.length; j++) {
    const a = args[j];
    if (a === '--') break;
    if (a.startsWith('--')) {
      const [name, value] = a.includes('=') ? [a.slice(2, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a.slice(2), null];
      // git takes a unique prefix of a long option, so --exe is --exec.
      const hit = name && longs.find((long) => long.startsWith(name) && !(long === 'strategy' && name.startsWith('strategy-')));
      if (!hit) continue;
      if (hit !== 'strategy') return `git ${sub} --${hit} runs a program`;
      const v = value ?? args[++j];
      if (!STRATEGIES.has(v)) return `git ${sub} --strategy ${v} runs the program git-merge-${v}`;
    } else if (a.startsWith('-') && a.length > 1) {
      for (let c = 1; c < a.length; c++) {
        if (runs.short.includes(a[c])) return `git ${sub} -${a[c]} runs a program`;
        if ((VALUE_LETTERS[sub] ?? '').includes(a[c])) {
          if (c === a.length - 1) j++;
          break;
        }
        if (letter && a[c] === letter) {
          const v = a.slice(c + 1) || args[++j];
          if (!STRATEGIES.has(v)) return `git ${sub} -${letter} ${v} runs the program git-merge-${v}`;
          break;
        }
      }
    }
  }
  return null;
}

/** The words that are no option and no option's value. `valued` names the options that take one. */
function positionals(args, valued) {
  const out = [];
  for (let j = 0; j < args.length; j++) {
    const a = args[j];
    if (a === '--') {
      out.push(...args.slice(j + 1));
      break;
    }
    if (a.startsWith('-') && a !== '-') {
      if (valued.includes(a)) j++;
    } else out.push(a);
  }
  return out;
}

/** The hook's output for a decision, as Claude Code reads it. */
export function hookOutput(result) {
  if (!result) return '';
  return `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: result.decision, permissionDecisionReason: result.reason } })}\n`;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [root, ...rules] = process.argv.slice(2);
  if (!root) {
    console.error('usage: guard.mjs <sandbox folder> [allow rule ...]');
    process.exit(1);
  }
  const input = JSON.parse(readFileSync(0, 'utf8'));
  process.stdout.write(hookOutput(checkCall(input, root, rules)));
}
