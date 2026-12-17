#!/usr/bin/env node
/**
 * The PreToolUse hook of each session: it keeps git and npm in the sandbox's
 * repo and its worktrees, and lets the session enter a worktree there.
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
 * - No brace expansion, glob, ~, subshell, $(...), backtick, compound
 *   command, function, alias, assignment or other change to the shell.
 *
 * In that form it resolves each folder that git or npm works in or writes
 * to against the session's working folder, as the system does, and denies
 * the call when the folder is not the sandbox's repo or one of its
 * worktrees, when it cannot tell the folder, or when a folder that -C,
 * --git-dir, --work-tree, a cd or npm --prefix names does not exist yet. It
 * denies any push, any git command outside GIT_COMMANDS, an option that runs
 * a program in any spelling, and config writes other than a short list of
 * keys. It reads git and npm also when bash would join their name from
 * quotes or a backslash. It never allows a Bash call: the
 * permission rules decide those. It allows an EnterWorktree call on a folder
 * of the repo, because Claude Code asks before it enters a worktree outside
 * `.claude/worktrees/`, and no rule approves that.
 *
 * It guards against git and npm commands that an honest session may write.
 * It is no boundary against a session that tries to get out: `node *` is
 * allowed, and `node -e` reaches any folder.
 *
 * Run as a hook: `node guard.mjs <sandbox folder>`, with the hook input on
 * stdin. It prints the hook's decision as JSON, or nothing.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve as lexical, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The simple form, as a denial names it. */
export const SIMPLE_FORM =
  'a command that mentions git or npm must be simple commands joined by &&, ||, ;, | or newlines, with plain or quoted words and no $, backtick, glob, brace, ~ or subshell, and git or npm as the first word of its command with no wrapper or VAR= before it; a heredoc needs a quoted delimiter such as <<\'EOF\'';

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
 * few readers. Plumbing such as checkout-index, merge-file, update-index,
 * hash-object and apply, and commands such as bisect, submodule, difftool
 * and mergetool, can write outside a folder or run a program, so they are
 * out. Any other name may also be an alias, of push or of anything.
 */
export const GIT_COMMANDS = new Set(
  ('add archive blame branch cat-file checkout cherry-pick commit config describe diff fetch grep init log ls-files ls-tree ' +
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

/** Folders of the sandbox that are no worktree, and so never hold git or npm work. */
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
  let word = null;
  let target = false;
  let before = '';
  const heredocs = [];
  let i = 0;

  const refuse = (what) => {
    throw new Refusal(what);
  };
  const start = () => (word ??= { text: '', raw: '' });
  const add = (text, raw = text) => {
    start();
    word.text += text;
    word.raw += raw;
  };
  const endWord = () => {
    if (word) {
      checkExpansion(word);
      if (target) target = false;
      else words.push({ text: word.text });
    }
    word = null;
  };
  const endCommand = (op) => {
    endWord();
    if (target) refuse('a redirect with no file');
    if (words.length) {
      commands.push({ words, before, after: op });
      words = [];
      before = op;
    } else if (op === '&&' || op === '||' || op === '|') {
      refuse(`${op} with no command before it`);
    } else if (op === '' && (before === '&&' || before === '||' || before === '|')) {
      refuse(`${before} with no command after it`);
    }
    // A newline after &&, || or | keeps that operator for the next command.
  };
  // Unquoted text of a word, where bash expands braces, globs and ~.
  const checkExpansion = (w) => {
    const plain = w.raw;
    if (/^~|[=:]~/.test(plain)) refuse(`the ~ in ${w.text}`);
    if (/[*?]/.test(plain) || /\[[^\]]*\]/.test(plain)) refuse(`the glob in ${w.text}`);
    if (/\{[^{}]*(,|\.\.)[^{}]*\}/.test(plain)) refuse(`the brace expansion in ${w.text}`);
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
        target = true;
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

/** The folders that git and npm may work in: the repo, and each worktree of it in the sandbox. */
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
      if (within(sandbox, folder) && folder !== sandbox && !RESERVED.has(top)) folders.push(folder);
    } catch {
      // A worktree entry without its gitdir file.
    }
  }
  return { repo, folders };
}

/**
 * The decision on one tool call: { decision: 'deny' | 'allow', reason }, or
 * null when the permission rules decide alone. `input` is the hook input,
 * and `root` the sandbox folder.
 */
export function checkCall(input, root) {
  const sandbox = realpathSync(root);
  const { repo, folders } = workFolders(sandbox);
  const cwd = input.cwd || process.cwd();
  const deny = (reason) => ({ decision: 'deny', reason: `This sandbox refuses the call: ${reason}.` });
  const allowed = (path) => path != null && folders.some((folder) => within(folder, path));
  const where = `the sandbox's repo ${repo} and its worktrees`;

  if (input.tool_name === 'EnterWorktree') {
    const path = input.tool_input?.path;
    if (typeof path !== 'string' || path === '') return null;
    const target = physicalPath(physicalPath('/', cwd), path);
    if (!allowed(target)) return deny(`${path} is ${target}, outside ${where}`);
    return { decision: 'allow', reason: `${path} is a folder of the sandbox's repo` };
  }
  // The matcher Bash also brings Monitor commands, which run as Bash does.
  if (input.tool_name !== 'Bash' && input.tool_name !== 'Monitor') return null;
  const command = String(input.tool_input?.command ?? '');
  // bash runs g''it, "g"it, g\it and a line continuation inside the name as git, so the trigger reads the text without them.
  if (!/\b(git|npm)\b/.test(command.replace(/\\\n/g, '').replace(/['"\\]/g, ''))) return null;
  let commands;
  try {
    commands = parseCommand(command);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return deny(`it has ${error.message}, and ${SIMPLE_FORM}`);
  }

  // The physical folder of the next command, and the path bash keeps for it
  // (cd -L), or null when the hook cannot tell.
  let folder = physicalPath('/', cwd);
  let logical = lexical(cwd);
  let changed = false;
  for (const cmd of commands) {
    // After a cd, a || or a | makes the folder depend on what failed, or on a subshell.
    if (changed && (cmd.before === '||' || cmd.before === '|')) folder = logical = null;
    const problem = checkCommand(cmd);
    if (problem) return deny(problem);
  }
  return null;

  function resolvePath(base, path) {
    if (isAbsolute(path)) return physicalPath('/', path);
    return base == null ? null : physicalPath(base, path);
  }

  function inWork(path, base, what, mustExist = false) {
    const target = resolvePath(base, path);
    if (target == null) return `the hook cannot tell the folder of ${what} ${path}, after a cd it cannot follow`;
    if (!allowed(target)) return `${what} ${path} is ${target}, outside ${where}`;
    // A folder that does not exist yet could become a link that the same command makes.
    if (mustExist && !existsSync(target)) return `${what} ${path} does not exist when the hook runs`;
    return null;
  }

  function checkCommand({ words, before, after }) {
    const first = words[0].text;
    const mentions = words.some((w) => /\b(git|npm)\b/.test(w.text));
    if (SHELL_WORDS.has(first)) return `${first} opens a compound command or changes the shell, and ${SIMPLE_FORM}`;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) return `the assignment ${first} changes what git or npm sees, and ${SIMPLE_FORM}`;
    if (WRAPPERS.has(basename(first)) && mentions) return `${first} runs the command after it, and ${SIMPLE_FORM}`;
    if (['git', 'npm'].includes(basename(first)) && first !== basename(first)) return `call ${basename(first)} by its plain name, not ${first}`;
    if (first === 'cd') {
      changed = true;
      cd(words.slice(1), before, after);
      return null;
    }
    if (first === 'git') return checkGit(words.slice(1).map((w) => w.text));
    if (first === 'npm') return checkNpm(words.slice(1).map((w) => w.text));
    return null;
  }

  function cd(args, before, after) {
    // Only a cd that && follows, and that || or | does not precede, surely ran before the next command.
    const sure = after === '&&' && before !== '||' && before !== '|';
    const target = args.length === 1 && !args[0].text.startsWith('-') ? args[0].text : null;
    if (!sure || target == null || (folder == null && !isAbsolute(target))) {
      folder = logical = null;
      return;
    }
    const physical = physicalPath(isAbsolute(target) ? '/' : folder, target);
    const path = lexical(isAbsolute(target) ? '/' : logical, target);
    // bash's cd resolves .. on the path as written; when that differs from the system's, the hook cannot tell.
    if (!existsSync(physical) || !existsSync(path) || realpathSync(path) !== physical) {
      folder = logical = null;
      return;
    }
    folder = physical;
    logical = path;
  }

  function configKey(setting, how) {
    const key = setting.split('=')[0].toLowerCase();
    return CONFIG_KEYS.has(key) ? null : `${how} sets ${key}, and a session may set only ${[...CONFIG_KEYS].join(', ')}`;
  }

  function checkGit(args) {
    let dir = folder;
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
    for (const [path, what] of named) {
      const problem = inWork(path, dir, what, true);
      if (problem) return problem;
    }
    if (sub == null) return null;
    if (sub === 'push' || sub === 'send-pack') return 'a session never pushes';
    if (!GIT_COMMANDS.has(sub)) return `git ${sub} is not among the git commands this sandbox allows (${[...GIT_COMMANDS].join(', ')}); an alias may also stand behind a name it does not know`;
    const runs = runsProgram(sub, rest);
    if (runs) return runs;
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
        // A new worktree may also go next to the repo, in a new folder of the sandbox.
        const sibling = target && dirname(target) === sandbox && !RESERVED.has(basename(target)) && !existsSync(target);
        if (!sibling) targets.push(path);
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

  function checkNpm(args) {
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
    if (prefix != null) return inWork(prefix, folder, 'the folder of npm --prefix', true);
    if (folder == null) return 'the hook cannot tell the working folder of npm, after a cd it cannot follow';
    if (!allowed(folder)) return `npm works in ${folder}, outside ${where}`;
    return null;
  }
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
  const root = process.argv[2];
  if (!root) {
    console.error('usage: guard.mjs <sandbox folder>');
    process.exit(1);
  }
  const input = JSON.parse(readFileSync(0, 'utf8'));
  process.stdout.write(hookOutput(checkCall(input, root)));
}
