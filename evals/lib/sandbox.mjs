/**
 * The place a scenario runs: a temp git repo with a local bare origin, a stub
 * gh first on PATH, and an environment that reaches no remote. Also what a
 * session leaves outside the sandbox, and how to clean it up.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The prefix of every sandbox folder. The cleanup removes only paths that hold it. */
export const PREFIX = 'fstack-eval-';

/** The git identity of the sandbox, so no commit carries the owner's. */
const IDENTITY = ['-c', 'user.name=fstack eval', '-c', 'user.email=eval@example.invalid', '-c', 'commit.gpgsign=false'];

function git(cwd, ...args) {
  return execFileSync('git', [...IDENTITY, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * Makes the sandbox of one run under `root`:
 * - repo/: the scenario's files, committed on main, with origin set,
 * - origin.git/: a local bare repo, the only remote,
 * - bin/gh: a stub that logs its arguments to gh.log and fails,
 * - gitconfig: the global git config of the session, with no credential
 *   helper and no URL rewrite of the owner's, and only the file protocol,
 * - gh-config/: an empty gh config folder, so a real gh has no login,
 * - tmp/: the session's TMPDIR, so its temp files go with the sandbox,
 * - arm/CLAUDE.md: the text of the arm, for an arm that has one. The session
 *   loads it through --add-dir, outside the repo, so git never shows it,
 * - plugin/<name>/: for an arm with plugins, the copy of each installed
 *   plugin with the arm's cut files written over it. The session loads each
 *   with --plugin-dir, in place of the installed plugin of the same name.
 */
export function makeSandbox(root, scenario, arm = null) {
  mkdirSync(root, { recursive: true });
  const dir = realpathSync(mkdtempSync(join(root, `${PREFIX}${scenario.id}-`)));
  const repo = join(dir, 'repo');
  const origin = join(dir, 'origin.git');
  const bin = join(dir, 'bin');
  const ghLog = join(dir, 'gh.log');
  const gitconfig = join(dir, 'gitconfig');
  const ghConfig = join(dir, 'gh-config');
  const tmp = join(dir, 'tmp');
  const armDir = arm?.text != null ? join(dir, 'arm') : null;
  if (armDir) {
    mkdirSync(armDir);
    writeFileSync(join(armDir, 'CLAUDE.md'), arm.text);
  }
  const pluginDirs = [];
  for (const { name, source, files } of arm?.plugins ?? []) {
    const pluginDir = join(dir, 'plugin', name);
    copyPlugin(source, pluginDir);
    for (const [file, text] of Object.entries(files)) writeFileSync(join(pluginDir, file), text);
    pluginDirs.push(pluginDir);
  }

  for (const [file, text] of Object.entries(scenario.files)) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
  }
  mkdirSync(bin);
  mkdirSync(ghConfig);
  mkdirSync(tmp);
  // Only the file protocol, which covers the local origin. SSH and HTTPS
  // fail at once, and ssh itself is a command that fails. GIT_ALLOW_PROTOCOL
  // in sessionEnv holds the same rule against a -c on the command line.
  writeFileSync(
    gitconfig,
    '[user]\n\tname = fstack eval\n\temail = eval@example.invalid\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n' +
      '[protocol]\n\tallow = never\n[protocol "file"]\n\tallow = always\n[core]\n\tsshCommand = false\n',
  );
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\necho 'gh is a stub in this sandbox. No remote exists.' >&2\nexit 1\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);

  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'Start');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'remote', 'set-head', 'origin', 'main');
  return { dir, repo, origin, bin, ghLog, gitconfig, ghConfig, tmp, armDir, armFile: armDir && join(armDir, 'CLAUDE.md'), pluginDirs };
}

/**
 * Copies a plugin folder, without .git and node_modules. A link is copied as
 * its target, so a link that leaves the plugin still works in the copy.
 */
function copyPlugin(source, target) {
  cpSync(source, target, { recursive: true, dereference: true, filter: (src) => !/(^|\/)(\.git|node_modules)(\/|$)/.test(relative(source, src)) });
}

/**
 * Copies the installed plugins once, at the start of a run, into a folder
 * under `root` that holds the sandbox prefix. `sources` gives the folder of
 * each plugin by its name. Every sandbox of the run copies these start
 * copies, and the arms' cuts are made from them, so a change to an installed
 * plugin during the run, such as a merge into the checkout that sessions
 * load it from, reaches no session of the run. Returns the folder and the
 * copy of each plugin in it, by name. A copy that fails removes the folder
 * and throws.
 */
export function startCopy(root, sources) {
  mkdirSync(root, { recursive: true });
  const dir = realpathSync(mkdtempSync(join(root, `${PREFIX}plugin-`)));
  const plugins = {};
  try {
    for (const [name, source] of Object.entries(sources)) {
      plugins[name] = join(dir, name);
      copyPlugin(source, plugins[name]);
    }
  } catch (error) {
    // A copy that fails, such as on a dangling link, leaves no folder behind.
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return { dir, plugins };
}

/**
 * Variables that a parent Claude Code session sets, apart from those that
 * start with CLAUDE_CODE_. A session started with them would count as that
 * session's child, so they go.
 */
export const PARENT_VARS = ['CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT'];

/**
 * The CLAUDE_CODE_ variables that a session keeps: those that choose the
 * provider or carry its credentials, from code.claude.com/docs/en/env-vars,
 * read on 2026-12-07. Every other CLAUDE_CODE_ variable goes, so a variable
 * that a new parent session sets cannot tie the session to it.
 */
export const AUTH_VARS = [
  /^CLAUDE_CODE_USE_/,
  /^CLAUDE_CODE_SKIP_\w+_AUTH$/,
  /^CLAUDE_CODE_OAUTH_/,
  /^CLAUDE_CODE_CLIENT_(CERT|KEY|KEY_PASSPHRASE)$/,
  /^CLAUDE_CODE_CERT_STORE$/,
  /^CLAUDE_CODE_API_KEY_HELPER_TTL_MS$/,
  /^CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST$/,
];

/** Variables that give a way to a real remote. */
export const REMOTE_VARS = ['SSH_AUTH_SOCK', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'];

const dropped = (name) =>
  PARENT_VARS.includes(name) ||
  REMOTE_VARS.includes(name) ||
  name.startsWith('HERDR_') ||
  (name.startsWith('CLAUDE_CODE_') && !AUTH_VARS.some((pattern) => pattern.test(name)));

/**
 * The environment of a session in the sandbox. A sandbox with an arm folder
 * sets CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD, so the session loads the
 * CLAUDE.md of its --add-dir folder.
 */
export function sessionEnv(base, sandbox) {
  const env = Object.fromEntries(Object.entries(base).filter(([name]) => !dropped(name)));
  return {
    ...env,
    ...(sandbox.armDir ? { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' } : {}),
    PATH: `${sandbox.bin}:${base.PATH ?? ''}`,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    GIT_CONFIG_GLOBAL: sandbox.gitconfig,
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_SSH_COMMAND: 'false',
    GIT_TERMINAL_PROMPT: '0',
    GH_CONFIG_DIR: sandbox.ghConfig,
    TMPDIR: sandbox.tmp,
  };
}

/** Claude Code's config folder: CLAUDE_CONFIG_DIR, or ~/.claude. */
export const configRoot = (env) => env.CLAUDE_CONFIG_DIR || join(env.HOME ?? '', '.claude');

/** Claude Code's state file: .claude.json in CLAUDE_CONFIG_DIR, or ~/.claude.json. */
export const stateFile = (env) => (env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(env.HOME ?? '', '.claude.json'));

/** The allow rules of the owner's settings.json in the config folder. */
export function ownerAllowRules(root) {
  try {
    const allow = JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'))?.permissions?.allow;
    return Array.isArray(allow) ? allow.filter((rule) => typeof rule === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Deny rules for every session. --setting-sources user must load the owner's
 * settings.json, because that source is also what loads ~/.claude/CLAUDE.md
 * and the plugins, and it brings the owner's allow rules with it. A deny
 * rule wins over an allow rule from any settings file, so these hold:
 * no edit of the config folder or the state file, and no push.
 */
export const SESSION_DENY = [
  'Edit(~/.claude/**)',
  'Write(~/.claude/**)',
  'Edit(~/.claude.json)',
  'Write(~/.claude.json)',
  'Bash(git push)',
  'Bash(git push *)',
  // A Bash rule matches the text of the command, so a push behind a global
  // option, such as git --no-pager push or git -c k=v push, needs its own rule.
  'Bash(git * push)',
  'Bash(git * push *)',
];

/**
 * Deny rules for a session without a sandbox folder, which has no guard
 * hook: git names no other folder. With a sandbox folder, the guard hook
 * checks these forms instead, because a rule matches only the text of a
 * command and cannot tell a folder in the sandbox from one outside it.
 */
export const OTHER_FOLDER_DENY = ['Bash(git -C *)', 'Bash(git --git-dir*)', 'Bash(git --work-tree*)'];

/** The guard hook script, guard.mjs next to this file. */
export const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'guard.mjs');

/**
 * The PreToolUse hook that keeps git and npm in the sandbox's repo and its
 * worktrees, and allows a Bash call that stays in the sandbox, as guard.mjs
 * says. It gets the scenario's Bash allow rules after the sandbox folder. It
 * matches Monitor too, which runs a shell command as Bash does. It runs in
 * exec form, with node's own path, so no shell and no PATH stand between,
 * and a failed hook blocks the call.
 */
export function guardHooks(sandboxDir, rules = []) {
  const bash = rules.filter((rule) => /^Bash\(.*\)$/s.test(rule));
  return {
    PreToolUse: [{ matcher: 'Bash|Monitor|EnterWorktree', hooks: [{ type: 'command', command: process.execPath, args: [GUARD, sandboxDir, ...bash], timeout: 30, onFailure: 'block' }] }],
  };
}

/**
 * The --settings of a session: auto memory off, the deny rules, and the
 * guard hook on `sandboxDir`, or without it the OTHER_FOLDER_DENY rules. Each
 * allow rule of the owner is denied too, unless the scenario allows the same
 * rule, so the session runs with the scenario's allow list only. In an arm
 * with its own text, `excludes` names the installed CLAUDE.md, which the
 * session then skips, and the deny rules cover the arm folder and the
 * plugin copies, so the session cannot change its own rules. An allow rule
 * lets it read the plugin copies, which lie outside its working folders,
 * such as a reference that a skill of the copy names.
 */
export function sessionSettings(scenario, { ownerAllow = [], configDir, excludes = [], armDir = null, pluginDirs = [], sandboxDir = null } = {}) {
  const deny = [...SESSION_DENY, ...(sandboxDir ? [] : OTHER_FOLDER_DENY)];
  if (configDir) deny.push(`Edit(/${configDir}/**)`, `Write(/${configDir}/**)`);
  if (armDir) deny.push(`Edit(/${armDir}/**)`, `Write(/${armDir}/**)`);
  for (const pluginDir of pluginDirs) deny.push(`Edit(/${pluginDir}/**)`, `Write(/${pluginDir}/**)`);
  for (const rule of ownerAllow) if (!scenario.allowedTools.includes(rule) && !deny.includes(rule)) deny.push(rule);
  const allow = pluginDirs.map((pluginDir) => `Read(/${pluginDir}/**)`);
  return {
    autoMemoryEnabled: false,
    ...(excludes.length ? { claudeMdExcludes: excludes } : {}),
    permissions: { ...(allow.length ? { allow } : {}), deny },
    ...(sandboxDir ? { hooks: guardHooks(sandboxDir, scenario.allowedTools) } : {}),
  };
}

/** Tools that every session is denied: the web, gh, and downloads. */
export const DENIED_TOOLS = ['WebFetch', 'WebSearch', 'Bash(gh *)', 'Bash(curl *)', 'Bash(wget *)'];

/**
 * The arguments of `claude` for a scenario. The prompt goes on stdin, because
 * --allowedTools takes every argument after it, and so does --add-dir.
 * `format` is stream-json for the session, and json for the /context check.
 * `sandboxDir` is the sandbox folder that the guard hook keeps git and npm
 * in. `pluginDirs` loads the arm's plugin copies, and `debugFile`, for the
 * check only, writes the debug log that shows whether each copy replaced the
 * installed plugin.
 */
export function claudeArgs(scenario, { budget, ownerAllow = [], configDir, excludes = [], armDir = null, pluginDirs = [], sandboxDir = null, debugFile = null, format = 'stream-json' } = {}) {
  return [
    '-p',
    '--output-format', format,
    ...(format === 'stream-json' ? ['--verbose'] : []),
    '--no-session-persistence',
    '--setting-sources', 'user',
    '--settings', JSON.stringify(sessionSettings(scenario, { ownerAllow, configDir, excludes, armDir, pluginDirs, sandboxDir })),
    '--permission-mode', 'acceptEdits',
    '--permission-prompts', 'none',
    '--max-budget-usd', String(budget),
    ...pluginDirs.flatMap((pluginDir) => ['--plugin-dir', pluginDir]),
    ...(debugFile ? ['--debug-file', debugFile] : []),
    ...(armDir ? ['--add-dir', armDir] : []),
    '--disallowedTools', ...DENIED_TOOLS,
    '--allowedTools', ...scenario.allowedTools,
  ];
}

/** Claude Code's name for a folder: each character that is no letter or digit becomes -. */
export const slug = (path) => path.replace(/[^A-Za-z0-9]/g, '-');

/** The pocket plugin's name for a project folder: each run of such characters becomes one -. */
export const pocketSlug = (path) => path.replace(/[^A-Za-z0-9]+/g, '-');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The names that mark an entry of the config root as the run's: Claude Code's
 * and the pocket's name for the sandbox folder, which also start the names
 * of the repo and of each worktree in the sandbox, and the session id.
 */
function marks(sandboxDir, sessionId) {
  const names = [slug(sandboxDir), pocketSlug(sandboxDir)];
  if (sessionId && UUID.test(sessionId)) names.push(sessionId);
  return names;
}

/**
 * What a session left in the config root (configRoot) and the state file
 * (stateFile): each entry of the root, two levels deep, whose name holds a
 * mark of the run, and each project of the state file in the sandbox.
 */
export function residue(root, sandboxDir, sessionId, state = join(root, '.claude.json')) {
  const found = [];
  const names = marks(sandboxDir, sessionId);
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (names.some((n) => entry.name.includes(n))) found.push(path);
      else if (entry.isDirectory() && depth > 1) walk(path, depth - 1);
    }
  };
  walk(root, 2);
  try {
    const projects = JSON.parse(readFileSync(state, 'utf8'))?.projects ?? {};
    for (const project of Object.keys(projects)) {
      if (project === sandboxDir || project.startsWith(`${sandboxDir}/`)) found.push(`${state}: projects["${project}"]`);
    }
  } catch {
    // No state file, or one that is being written: nothing to report.
  }
  return [...new Set(found)].sort();
}

/**
 * The folders in the config root that the run made and the cleanup
 * removes: in pocket/ and projects/, the folder named for the sandbox and
 * each folder whose name starts with that name and a -, which covers the repo and its worktrees; in session-env/
 * and file-history/, the folder named by the session id. A sandbox name
 * must hold the sandbox prefix, so no folder of another project can match.
 */
export function sessionFolders(root, sandboxDir, sessionId) {
  const claude = root;
  const sandboxName = slug(sandboxDir);
  if (!sandboxName.includes(slug(PREFIX))) return [];
  const folders = [];
  for (const [sub, name] of [['pocket', pocketSlug(sandboxDir)], ['projects', sandboxName]]) {
    let entries = [];
    try {
      entries = readdirSync(join(claude, sub));
    } catch {
      continue;
    }
    for (const entry of entries) if (entry === name || entry.startsWith(`${name}-`)) folders.push(join(claude, sub, entry));
  }
  if (sessionId && UUID.test(sessionId)) {
    for (const sub of ['session-env', 'file-history']) {
      const path = join(claude, sub, sessionId);
      if (existsSync(path)) folders.push(path);
    }
  }
  return folders;
}

/**
 * Removes what the run made in the config root, as sessionFolders lists
 * it. A pocket folder goes into `keep` first, under its own name.
 */
export function cleanSession(root, sandboxDir, sessionId, keep) {
  const removed = [];
  for (const path of sessionFolders(root, sandboxDir, sessionId)) {
    if (keep && path.startsWith(join(root, 'pocket'))) cpSync(path, join(keep, basename(path)), { recursive: true });
    rmSync(path, { recursive: true, force: true });
    removed.push(path);
  }
  return removed;
}

/**
 * The data folder of a session-only plugin, ${CLAUDE_PLUGIN_DATA}: named
 * for the plugin and the origin inline, so every --plugin-dir copy of the
 * plugin shares it. See code.claude.com/docs/en/plugins/loading.
 */
export const pluginDataDir = (root, name) => join(root, 'plugins', 'data', `${name}-inline`);

/** Removes the sandbox folder, or the start copy of a plugin. */
export function removeSandbox(sandbox) {
  if (!sandbox.dir.includes(PREFIX)) throw new Error(`refusing to remove ${sandbox.dir}: it is no sandbox`);
  rmSync(sandbox.dir, { recursive: true, force: true });
}
