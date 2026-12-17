#!/usr/bin/env node
/**
 * The PreToolUse hook of each session: it keeps git and npm in the sandbox,
 * and lets the session enter a worktree in the sandbox.
 *
 * A Bash permission rule matches the text of a command, so a rule cannot say
 * "git -C on a folder in the sandbox". This hook reads the command, finds
 * each git and npm in it, also in a subshell, a `$(...)` or after a `cd`,
 * and resolves each folder they run in against the session's working folder,
 * following links and `..`. It denies the call when a folder is outside the
 * sandbox, when it cannot tell the folder, and for any git push. It never
 * allows a Bash call: the permission rules decide those. It allows an
 * EnterWorktree call on a path in the sandbox, because Claude Code asks
 * before it enters a worktree outside `.claude/worktrees/`, and no rule
 * approves that.
 *
 * Run as a hook: `node guard.mjs <sandbox folder>`, with the hook input on
 * stdin. It prints the hook's decision as JSON, or nothing.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The git variables that name a folder for git to work on. */
const GIT_VARS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR'];

/** Words that can come before the program of a command. */
const KEYWORDS = new Set(['!', '{', '}', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', 'time']);

/** Programs that run the command after them, with their options. */
const WRAPPERS = new Set(['command', 'exec', 'env', 'builtin', 'nohup']);

class ParseError extends Error {}

/**
 * Splits a shell command into its simple commands, in the order they run.
 * Each event is { words } for a command, or { open } and { close } around a
 * subshell, a `$(...)` or a backtick command. A word is { text, dynamic,
 * assign }: dynamic when the shell expands it, such as by $, a glob or ~,
 * and assign when it can set a variable. Throws ParseError on an open quote.
 */
export function parseCommand(src) {
  const events = [];
  let i = 0;
  const heredocs = [];

  const readList = (closer) => {
    let words = [];
    let word = null;
    let target = false;
    const start = () => (word ??= { text: '', dynamic: false, assign: true, quoted: false });
    const endWord = () => {
      if (word) {
        if (target) target = false;
        else words.push(word);
      }
      word = null;
    };
    const endCommand = () => {
      endWord();
      if (words.length) events.push({ words });
      words = [];
    };
    const nested = (end) => {
      start().dynamic = true;
      events.push({ open: true });
      readList(end);
      events.push({ close: true });
    };
    const doubleQuoted = () => {
      start().quoted = true;
      while (i < src.length) {
        const c = src[i];
        if (c === '"') {
          i++;
          return;
        }
        if (c === '\\' && i + 1 < src.length && '$`"\\\n'.includes(src[i + 1])) {
          if (src[i + 1] !== '\n') word.text += src[i + 1];
          i += 2;
        } else if (c === '$' && src[i + 1] === '(') {
          i += 2;
          nested(')');
        } else if (c === '`') {
          i++;
          nested('`');
        } else {
          if (c === '$') word.dynamic = true;
          word.text += c;
          i++;
        }
      }
      throw new ParseError('an open double quote');
    };
    const skipHeredocs = () => {
      while (heredocs.length) {
        const { delimiter, tabs } = heredocs.shift();
        for (;;) {
          if (i >= src.length) return;
          const end = src.indexOf('\n', i);
          const line = src.slice(i, end === -1 ? src.length : end);
          i = end === -1 ? src.length : end + 1;
          if ((tabs ? line.replace(/^\t+/, '') : line) === delimiter) break;
        }
      }
    };

    while (i < src.length) {
      const c = src[i];
      if (closer && c === closer) {
        i++;
        endCommand();
        return;
      }
      if (c === ' ' || c === '\t') {
        endWord();
        i++;
      } else if (c === '\n') {
        endCommand();
        i++;
        skipHeredocs();
      } else if (c === '#' && !word) {
        while (i < src.length && src[i] !== '\n') i++;
      } else if (c === ';' || c === '|' || (c === '&' && src[i + 1] !== '>')) {
        endCommand();
        i += src[i + 1] === c || (c === '|' && src[i + 1] === '&') ? 2 : 1;
      } else if (c === '(' && !word) {
        i++;
        endCommand();
        events.push({ open: true });
        readList(')');
        events.push({ close: true });
      } else if (c === '<' || c === '>' || (c === '&' && src[i + 1] === '>')) {
        // A redirect. A number just before it names a file descriptor.
        if (word && /^\d+$/.test(word.text) && !word.quoted) word = null;
        else endWord();
        let op = '';
        while (i < src.length && '<>&|-'.includes(src[i]) && op.length < 3) op += src[i++];
        if (src[i] === '(' && (op === '<' || op === '>')) {
          i++;
          events.push({ open: true });
          readList(')');
          events.push({ close: true });
        } else if (op.startsWith('<<') && op !== '<<<') {
          while (src[i] === ' ' || src[i] === '\t') i++;
          let delimiter = '';
          while (i < src.length && !' \t\n;&|<>()'.includes(src[i])) {
            if (src[i] !== '"' && src[i] !== "'" && src[i] !== '\\') delimiter += src[i];
            i++;
          }
          heredocs.push({ delimiter, tabs: op === '<<-' });
        } else {
          target = true;
        }
      } else if (c === "'") {
        const end = src.indexOf("'", i + 1);
        if (end === -1) throw new ParseError('an open single quote');
        start().quoted = true;
        word.text += src.slice(i + 1, end);
        i = end + 1;
      } else if (c === '"') {
        i++;
        doubleQuoted();
      } else if (c === '\\') {
        if (src[i + 1] === '\n') i += 2;
        else {
          start().text += src[i + 1] ?? '';
          word.quoted = true;
          i += 2;
        }
      } else if (c === '$' && src[i + 1] === '(') {
        i += 2;
        nested(')');
      } else if (c === '`') {
        i++;
        nested('`');
      } else {
        start();
        if (c === '$' || '*?['.includes(c) || (c === '~' && word.text === '')) word.dynamic = true;
        if (c === '=' && !word.quoted && /^[A-Za-z_][A-Za-z0-9_]*$/.test(word.text) && word.assign === true) word.assign = word.text;
        word.text += c;
        i++;
      }
    }
    if (closer) throw new ParseError(`no closing ${closer}`);
    endCommand();
  };

  readList(null);
  return events;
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

/** Whether a folder is the sandbox or in it. */
const within = (root, path) => path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

/**
 * The decision on one tool call: { decision: 'deny' | 'allow', reason }, or
 * null when the permission rules decide alone. `input` is the hook input,
 * and `root` the sandbox folder.
 */
export function checkCall(input, root) {
  const sandbox = realpathSync(root);
  const cwd = input.cwd || process.cwd();
  const deny = (reason) => ({ decision: 'deny', reason: `This sandbox refuses the call: ${reason}.` });
  if (input.tool_name === 'EnterWorktree') {
    const path = input.tool_input?.path;
    if (typeof path !== 'string' || path === '') return null;
    const target = physicalPath(cwd, path);
    if (!within(sandbox, target)) return deny(`${path} is outside the sandbox ${sandbox}`);
    return { decision: 'allow', reason: `${path} is a folder in the sandbox` };
  }
  if (input.tool_name !== 'Bash' && input.tool_name !== 'Monitor') return null;
  const command = String(input.tool_input?.command ?? '');
  let events;
  try {
    events = parseCommand(command);
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    return /\b(git|npm)\b/.test(command) ? deny(`the command has ${error.message}, so the folder of its git or npm is unclear`) : null;
  }
  // The working folder of each command, or null when a cd went where the hook cannot tell.
  let folder = physicalPath('/', cwd);
  const stack = [];
  const resolve = (path) => (path.dynamic ? null : isAbsolute(path.text) ? physicalPath('/', path.text) : folder && physicalPath(folder, path.text));
  for (const event of events) {
    if (event.open) {
      stack.push(folder);
      continue;
    }
    if (event.close) {
      folder = stack.pop() ?? folder;
      continue;
    }
    const problem = checkWords(event.words);
    if (problem) return deny(problem);
  }
  return null;

  function checkWords(all) {
    let words = [...all];
    const vars = {};
    // Drop keywords, variable assignments and wrappers, so the program comes first.
    for (;;) {
      const first = words[0];
      if (!first) return null;
      if (KEYWORDS.has(first.text) && !first.quoted) words.shift();
      else if (typeof first.assign === 'string') {
        vars[first.assign] = { ...first, text: first.text.slice(first.assign.length + 1) };
        words.shift();
      } else if (WRAPPERS.has(first.text)) {
        words.shift();
        while (words[0] && words[0].text.startsWith('-')) words.shift();
        // env takes assignments after its options.
        while (words[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0].text)) {
          const [name] = words[0].text.split('=', 1);
          vars[name] = { ...words[0], text: words[0].text.slice(name.length + 1) };
          words.shift();
        }
      } else break;
    }
    const program = basename(words[0].text);
    const args = words.slice(1);
    if (program === 'cd' || program === 'pushd') {
      const rest = args.filter((w) => !/^-[LPe@]*$/.test(w.text) || w.text === '-');
      const target = rest[0];
      if (!target) folder = process.env.HOME ? physicalPath('/', process.env.HOME) : null;
      else if (target.text === '-') folder = null;
      else folder = resolve(target);
      return null;
    }
    if (program === 'popd') {
      folder = null;
      return null;
    }
    if (words[0].dynamic) return null;
    if (program === 'git') return checkGit(args, vars);
    if (program === 'npm') return checkNpm(args);
    return null;
  }

  function inSandbox(path, base, what) {
    if (path.dynamic) return `the shell expands ${what} ${path.text}, so the hook cannot tell where it points`;
    const target = isAbsolute(path.text) ? physicalPath('/', path.text) : base && physicalPath(base, path.text);
    if (!target) return `the hook cannot tell the working folder of ${what} ${path.text}, after a cd it cannot follow`;
    if (!within(sandbox, target)) return `${what} ${path.text} is ${target}, outside the sandbox ${sandbox}`;
    return null;
  }

  function checkGit(args, vars) {
    let dir = folder;
    const named = [];
    let sub = null;
    for (let k = 0; k < args.length; k++) {
      const w = args[k];
      if (w.text === '-C') {
        // Each -C goes on from the folder of the one before it.
        const path = args[++k];
        if (!path) return 'git -C has no folder';
        const problem = inSandbox(path, dir, 'the folder of git -C');
        if (problem) return problem;
        dir = physicalPath(isAbsolute(path.text) ? '/' : dir, path.text);
      } else if (/^--(git-dir|work-tree)(=|$)/.test(w.text)) {
        const name = w.text.match(/^--(git-dir|work-tree)/)[0];
        const path = w.text.includes('=') ? { ...w, text: w.text.slice(name.length + 1) } : args[++k];
        if (!path) return `git ${name} has no folder`;
        named.push([path, `the folder of git ${name}`]);
      } else if (['-c', '--namespace', '--config-env', '--super-prefix', '--attr-source', '--list-cmds'].includes(w.text)) {
        k++;
      } else if (w.text.startsWith('-')) {
        continue;
      } else {
        sub = w;
        break;
      }
    }
    if (sub?.text === 'push') return 'a session never pushes';
    if (sub?.dynamic) return `the shell expands the git subcommand ${sub.text}, so the hook cannot tell whether it pushes`;
    const here = inSandbox({ text: '.', dynamic: false }, dir, 'the working folder of git');
    if (here) return here;
    for (const name of GIT_VARS) if (vars[name]) named.push([vars[name], `the folder of ${name}`]);
    for (const [path, what] of named) {
      const problem = inSandbox(path, dir, what);
      if (problem) return problem;
    }
    return null;
  }

  function checkNpm(args) {
    const prefixes = [];
    for (let k = 0; k < args.length; k++) {
      const w = args[k];
      if (w.text === '--') break;
      if (w.text === '--prefix' || w.text === '-C') {
        if (!args[k + 1]) return `npm ${w.text} has no folder`;
        prefixes.push([args[++k], k]);
      } else if (/^(--prefix|-C)=/.test(w.text)) {
        prefixes.push([{ ...w, text: w.text.slice(w.text.indexOf('=') + 1) }, k]);
      }
    }
    // The allow rule `npm --prefix * test` matches any words at its *, so the
    // hook holds that command to its plain form.
    if (args[0] && /^(--prefix|-C)(=|$)/.test(args[0].text)) {
      const next = args[0].text.includes('=') ? args[1] : args[2];
      if (next?.text !== 'test') return 'npm with a --prefix before its command runs only `npm --prefix <folder> test`';
    }
    for (const [path] of prefixes) {
      const problem = inSandbox(path, folder, 'the folder of npm --prefix');
      if (problem) return problem;
    }
    if (!prefixes.length) return inSandbox({ text: '.', dynamic: false }, folder, 'the working folder of npm');
    return null;
  }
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
