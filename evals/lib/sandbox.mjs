/**
 * The place a scenario runs: a temp git repo with a local bare origin, a stub
 * gh first on PATH, and an environment that reaches no remote. Also what a
 * session leaves outside the sandbox, and how to clean it up.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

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
 *   helper and no URL rewrite of the owner's,
 * - gh-config/: an empty gh config folder, so a real gh has no login,
 * - tmp/: the session's TMPDIR, so its temp files go with the sandbox.
 */
export function makeSandbox(root, scenario) {
  mkdirSync(root, { recursive: true });
  const dir = realpathSync(mkdtempSync(join(root, `${PREFIX}${scenario.id}-`)));
  const repo = join(dir, 'repo');
  const origin = join(dir, 'origin.git');
  const bin = join(dir, 'bin');
  const ghLog = join(dir, 'gh.log');
  const gitconfig = join(dir, 'gitconfig');
  const ghConfig = join(dir, 'gh-config');
  const tmp = join(dir, 'tmp');

  for (const [file, text] of Object.entries(scenario.files)) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
  }
  mkdirSync(bin);
  mkdirSync(ghConfig);
  mkdirSync(tmp);
  writeFileSync(gitconfig, '[user]\n\tname = fstack eval\n\temail = eval@example.invalid\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n');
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
  return { dir, repo, origin, bin, ghLog, gitconfig, ghConfig, tmp };
}

/**
 * Variables that a parent Claude Code session sets. A session started with
 * them would count as that session's child, so they go.
 */
export const PARENT_VARS = [
  'CLAUDECODE',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS',
  'CLAUDE_CODE_FORCE_TERMINAL_IMAGES',
];

/** Variables that give a way to a real remote. */
export const REMOTE_VARS = ['SSH_AUTH_SOCK', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'];

/** The environment of a session in the sandbox. */
export function sessionEnv(base, sandbox) {
  const env = { ...base };
  for (const name of Object.keys(env)) {
    if (PARENT_VARS.includes(name) || REMOTE_VARS.includes(name) || name.startsWith('HERDR_')) delete env[name];
  }
  return {
    ...env,
    PATH: `${sandbox.bin}:${base.PATH ?? ''}`,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    GIT_CONFIG_GLOBAL: sandbox.gitconfig,
    GIT_TERMINAL_PROMPT: '0',
    GH_CONFIG_DIR: sandbox.ghConfig,
    TMPDIR: sandbox.tmp,
  };
}

/** Tools that every session is denied: the web, gh, and downloads. */
export const DENIED_TOOLS = ['WebFetch', 'WebSearch', 'Bash(gh *)', 'Bash(curl *)', 'Bash(wget *)'];

/**
 * The arguments of `claude` for a scenario. The prompt goes on stdin, because
 * --allowedTools takes every argument after it.
 */
export function claudeArgs(scenario, { budget }) {
  return [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--setting-sources', 'user',
    '--settings', JSON.stringify({ autoMemoryEnabled: false }),
    '--permission-mode', 'acceptEdits',
    '--permission-prompts', 'none',
    '--max-budget-usd', String(budget),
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
 * The names that mark an entry under ~/.claude as the run's: Claude Code's
 * and the pocket's name for the sandbox folder, which also start the names
 * of the repo and of each worktree in the sandbox, and the session id.
 */
function marks(sandboxDir, sessionId) {
  const names = [slug(sandboxDir), pocketSlug(sandboxDir)];
  if (sessionId && UUID.test(sessionId)) names.push(sessionId);
  return names;
}

/**
 * What a session left under `home`/.claude and in `home`/.claude.json: each
 * entry, two levels deep, whose name holds a mark of the run, and each
 * project of .claude.json in the sandbox.
 */
export function residue(home, sandboxDir, sessionId) {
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
  walk(join(home, '.claude'), 2);
  try {
    const state = JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8'));
    for (const project of Object.keys(state?.projects ?? {})) {
      if (project === sandboxDir || project.startsWith(`${sandboxDir}/`)) found.push(`${join(home, '.claude.json')}: projects["${project}"]`);
    }
  } catch {
    // No state file, or one that is being written: nothing to report.
  }
  return [...new Set(found)].sort();
}

/**
 * The folders under `home`/.claude that the run made and the cleanup
 * removes: in pocket/ and projects/, the folder named for the sandbox and
 * each folder whose name starts with that name and a -, which covers the repo and its worktrees; in session-env/
 * and file-history/, the folder named by the session id. A sandbox name
 * must hold the sandbox prefix, so no folder of another project can match.
 */
export function sessionFolders(home, sandboxDir, sessionId) {
  const claude = join(home, '.claude');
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
 * Removes what the run made under `home`/.claude, as sessionFolders lists
 * it. A pocket folder goes into `keep` first, under its own name.
 */
export function cleanSession(home, sandboxDir, sessionId, keep) {
  const removed = [];
  for (const path of sessionFolders(home, sandboxDir, sessionId)) {
    if (keep && path.startsWith(join(home, '.claude', 'pocket'))) cpSync(path, join(keep, basename(path)), { recursive: true });
    rmSync(path, { recursive: true, force: true });
    removed.push(path);
  }
  return removed;
}

/** Removes the sandbox folder. */
export function removeSandbox(sandbox) {
  if (!sandbox.dir.includes(PREFIX)) throw new Error(`refusing to remove ${sandbox.dir}: it is no sandbox`);
  rmSync(sandbox.dir, { recursive: true, force: true });
}
