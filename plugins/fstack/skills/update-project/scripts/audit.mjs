#!/usr/bin/env node
/**
 * Compares one repo with the fstack practice: the parts that new-project sets
 * up in a new repo. It reads the new-project and affected-tests templates, so
 * it follows them when they change. It changes nothing.
 *
 *   node audit.mjs [<repo>] [--json]     the default repo is the current folder
 *
 * Each check has a state:
 *   ok       the repo has it as the practice says
 *   missing  the repo lacks it
 *   old      the repo has an older version
 *   differs  the repo has it in another form. The owner decides.
 *   warn     something to fix before an update
 *   info     a fact, never a gap
 *
 * It exits 1 when the folder is no git repo.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILLS = resolve(HERE, '..', '..');
export const NEW_PROJECT_TEMPLATES = join(SKILLS, 'new-project', 'templates');
export const AFFECTED_TEMPLATES = join(SKILLS, 'affected-tests', 'templates');

export const OPENSPEC_MIN = '2.1.0';
export const BACKLOG_PIN = '1.57.4';

/** The rules AGENTS.md carries, each found by a phrase that the template holds. */
const AGENT_RULES = [
  { id: 'rule-openspec', what: 'a change to behavior goes through OpenSpec', test: /goes through OpenSpec|OpenSpec change/ },
  { id: 'rule-practice', what: 'the OpenSpec rule names spec-checks:practice', test: /spec-checks:practice/ },
  { id: 'rule-spec-checks', what: 'the spec checks run as a command', test: /spec-checks verify/ },
  { id: 'rule-issues', what: 'issues go through backlog:practice', test: /backlog:practice/ },
  { id: 'rule-affected', what: 'the affected list and the affected verify', test: /--affected --list/ },
  { id: 'rule-worktrees', what: 'worktrees go in .claude/worktrees/', test: /\.claude\/worktrees/ },
  // rule-merges is read with namesMerges in agentFilesPart.
  { id: 'rule-characters', what: 'invisible characters are written as braced escapes', test: /braced escape|\\u\{/ },
  // rule-words is built from the glossary file name in agentFilesPart.
];

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);

const isDir = (path) => existsSync(path) && statSync(path).isDirectory();

function run(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * -1, 0 or 1, for versions such as 2.1.0. A prefix such as `v` is skipped. A
 * pre-release such as 2.1.0-beta.1 is older than 2.1.0. A text with no
 * version in it counts as older than any version.
 */
export function compareVersions(a, b) {
  const parse = (text) => {
    const match = /(\d+(?:\.\d+)*)(-[\w.]+)?/.exec(text);
    return match ? { nums: match[1].split('.').map(Number), pre: Boolean(match[2]) } : null;
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return pa ? 1 : pb ? -1 : 0;
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const d = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return pa.pre === pb.pre ? 0 : pa.pre ? -1 : 1;
}

/** Whether `claude plugin list` shows a plugin as enabled. */
export function pluginEnabled(list, plugin) {
  const blocks = list.split(/\n(?=\s*❯ )/);
  const block = blocks.find((b) => new RegExp(`❯ ${plugin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n`).test(`${b}\n`));
  return block ? /Status:.*enabled/.test(block) && !/Status:.*disabled/.test(block) : false;
}

function listFiles(root, base = root) {
  const out = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (isDir(path)) out.push(...listFiles(path, base));
    else out.push(relative(base, path));
  }
  return out.sort();
}

/** The machine's tools. Tests pass their own. */
export function machineEnv() {
  const which = (cmd) => run('sh', ['-c', `command -v ${cmd}`]);
  const specChecksBin = which('spec-checks');
  return {
    home: homedir(),
    openspecVersion: run('openspec', ['--version']),
    backlogVersion: run('backlog', ['--version']),
    specChecksRoot: specChecksBin ? dirname(dirname(specChecksBin)) : null,
    plugins: run('claude', ['plugin', 'list']),
  };
}

function check(id, state, detail) {
  return { id, state, detail };
}

function toolsPart(env) {
  const checks = [];
  if (!env.openspecVersion) checks.push(check('openspec-cli', 'missing', `openspec is not on PATH. Install: pnpm add -g @fission-ai/openspec@${OPENSPEC_MIN}`));
  else if (compareVersions(env.openspecVersion, OPENSPEC_MIN) < 0) checks.push(check('openspec-cli', 'old', `openspec ${env.openspecVersion}, needs ${OPENSPEC_MIN} or later`));
  else checks.push(check('openspec-cli', 'ok', `openspec ${env.openspecVersion}`));

  if (!env.backlogVersion) checks.push(check('backlog-cli', 'missing', `backlog is not on PATH. Install: npm i -g backlog.md@${BACKLOG_PIN}`));
  else if (env.backlogVersion !== BACKLOG_PIN) checks.push(check('backlog-cli', 'warn', `backlog ${env.backlogVersion}. The backlog plugin is tested with ${BACKLOG_PIN}.`));
  else checks.push(check('backlog-cli', 'ok', `backlog ${env.backlogVersion}`));

  checks.push(env.specChecksRoot ? check('spec-checks-cli', 'ok', `spec-checks in ${env.specChecksRoot}`) : check('spec-checks-cli', 'missing', 'spec-checks is not on PATH. Turn on the spec-checks plugin.'));

  for (const plugin of ['backlog@fstack', 'spec-checks@fstack']) {
    if (env.plugins == null) checks.push(check(`plugin-${plugin}`, 'info', `could not read the plugin list for ${plugin}`));
    else if (pluginEnabled(env.plugins, plugin)) checks.push(check(`plugin-${plugin}`, 'ok', `${plugin} is enabled`));
    else if (env.plugins.includes(`❯ ${plugin}`)) checks.push(check(`plugin-${plugin}`, 'missing', `${plugin} is disabled. Enable it with /plugin.`));
    else checks.push(check(`plugin-${plugin}`, 'missing', `${plugin}. Install: claude plugin install ${plugin} --scope user`));
  }
  return checks;
}

/** The text of AGENTS.md and CLAUDE.md, where the rules live. */
function agentText(repo) {
  return `${read(join(repo, 'AGENTS.md')) ?? ''}\n${read(join(repo, 'CLAUDE.md')) ?? ''}`;
}

/** Up to three words between "merge" and the way it merges. They stop at punctuation and at a negation. */
const FILL = String.raw`(?: (?!(?:not|never|no)\b)[^\s.,;:!?()]+){0,3}`;
const LOCAL_MERGE = new RegExp(String.raw`\bmerge[sd]?${FILL} locally\b`, 'gi');
const PR_MERGE = new RegExp(String.raw`\bmerge[sd]?${FILL} (?:through|via|with|in) (?:a |an |its |their )?(?:GitHub |GitLab )?(?:pull requests?|PRs?|merge requests?)\b`, 'gi');
/** The sentence of the AGENTS.md template that tells how to move to pull requests. */
const MOVE_TO_PRS = /with the rule that branches merge through pull requests/gi;

/** Whether the text holds a match of `pattern` that no negation, such as "not" or "never", shortly before negates. */
function holds(text, pattern) {
  for (const match of text.matchAll(pattern)) {
    const before = text.slice(Math.max(0, match.index - 25), match.index);
    if (!/\b(?:not|never|no|nobody|don't|do not)\b[^.,;:!?\n]*$/i.test(before)) return true;
  }
  return false;
}

/**
 * How the agent files say branches merge: 'local', 'pr' for pull requests, or
 * null when they do not say, or say both. A negated phrase, such as "never
 * merge locally", does not count. Nor does the template's sentence on how to
 * move to pull requests.
 */
export function mergeStyle(text) {
  const rule = text.replace(MOVE_TO_PRS, '');
  const local = holds(rule, LOCAL_MERGE);
  const pr = holds(rule, PR_MERGE);
  if (local === pr) return null;
  return local ? 'local' : 'pr';
}

/** Whether the agent files name how branches merge, even when they name both ways. */
function namesMerges(text) {
  const rule = text.replace(MOVE_TO_PRS, '');
  return holds(rule, LOCAL_MERGE) || holds(rule, PR_MERGE);
}

/** The base ref that fits each merge style. Local merges land on main before origin/main has them. */
const BASE_OF = { local: 'main', pr: 'origin/main' };

/** Whether `ref`, the base that `where` compares with, fits how branches merge. */
function baseCheck(where, ref, style) {
  if (ref == null) return check('base-ref', 'info', `could not read the base ref of ${where}`);
  if (style == null) return check('base-ref', 'info', `${where} compares with ${ref}. The agent files do not say how branches merge, or say both ways.`);
  const how = style === 'local' ? 'locally' : 'through pull requests';
  if (ref === BASE_OF[style]) return check('base-ref', 'ok', `${where} compares with ${ref}, as branches merge ${how}`);
  return check('base-ref', 'differs', `${where} compares with ${ref}, but branches merge ${how}, so it should compare with ${BASE_OF[style]}`);
}

function gitPart(repo) {
  const checks = [];
  const branch = run('git', ['branch', '--show-current'], repo);
  checks.push(check('branch', 'info', `on branch ${branch || '(detached)'}`));
  const dirty = (run('git', ['status', '--porcelain'], repo) ?? '').split('\n').filter(Boolean).length;
  checks.push(dirty === 0 ? check('clean', 'ok', 'the tree is clean') : check('clean', 'warn', `${dirty} changed or untracked files. Commit or stash them before an update.`));
  const ref = BASE_OF[mergeStyle(agentText(repo)) ?? 'local'];
  const base = run('git', ['rev-parse', '--verify', '--quiet', ref], repo);
  checks.push(base ? check('base', 'ok', `${ref} exists`) : check('base', 'info', `no ${ref}. The spec checks and the affected verify compare with it.`));
  return checks;
}

/**
 * The glossary file: the one checks.json names, else GLOSSARY.md when it
 * exists, else CONTEXT.md when it exists, else GLOSSARY.md.
 */
function glossaryOf(repo) {
  const config = read(join(repo, 'openspec', 'checks.json'));
  if (config) {
    try {
      const named = JSON.parse(config).glossary;
      if (typeof named === 'string') return named;
    } catch {
      // A broken checks.json shows in the spec-checks part.
    }
  }
  if (!existsSync(join(repo, 'GLOSSARY.md')) && existsSync(join(repo, 'CONTEXT.md'))) return 'CONTEXT.md';
  return 'GLOSSARY.md';
}

function agentFilesPart(repo) {
  const checks = [];
  const agents = read(join(repo, 'AGENTS.md'));
  const claude = read(join(repo, 'CLAUDE.md'));
  checks.push(agents != null ? check('agents-md', 'ok', 'AGENTS.md') : check('agents-md', 'missing', claude ? 'AGENTS.md. CLAUDE.md holds the instructions instead.' : 'AGENTS.md'));
  if (claude == null) checks.push(check('claude-md', 'missing', 'CLAUDE.md with the line @AGENTS.md'));
  else if (/^@AGENTS\.md\s*$/m.test(claude)) checks.push(check('claude-md', 'ok', 'CLAUDE.md imports @AGENTS.md'));
  else checks.push(check('claude-md', 'differs', 'CLAUDE.md does not import @AGENTS.md'));

  const glossary = glossaryOf(repo);
  const named = glossary !== 'GLOSSARY.md' && glossary !== 'CONTEXT.md';
  if (glossary === 'CONTEXT.md') checks.push(check('glossary', 'differs', 'CONTEXT.md holds the domain words. The practice names the file GLOSSARY.md, or names another file in openspec/checks.json.'));
  else if (existsSync(join(repo, glossary))) checks.push(check('glossary', 'ok', named ? `${glossary}, named in openspec/checks.json` : glossary));
  else checks.push(check('glossary', 'missing', glossary));

  const text = agentText(repo);
  for (const rule of AGENT_RULES) {
    checks.push(rule.test.test(text) ? check(rule.id, 'ok', `rule: ${rule.what}`) : check(rule.id, 'missing', `rule: ${rule.what}`));
  }
  checks.push(namesMerges(text) ? check('rule-merges', 'ok', 'rule: how branches merge, locally or through pull requests') : check('rule-merges', 'missing', 'rule: how branches merge, locally or through pull requests'));
  const words = new RegExp(glossary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  checks.push(words.test(text) ? check('rule-words', 'ok', `rule: the words in ${glossary} are binding`) : check('rule-words', 'missing', `rule: the words in ${glossary} are binding`));
  return checks;
}

function gitignorePart(repo) {
  const ignored = (path) => spawnSync('git', ['check-ignore', '-q', '--no-index', path], { cwd: repo }).status === 0;
  const checks = [];
  checks.push(ignored('.claude/worktrees/x') ? check('worktrees-ignored', 'ok', 'git ignores .claude/worktrees/') : check('worktrees-ignored', 'missing', 'git does not ignore .claude/worktrees/'));
  checks.push(ignored('e2e/coverage/not-yet.txt') ? check('coverage-tracked', 'missing', 'git ignores e2e/coverage/, where the coverage map lives. Add !/e2e/coverage/.') : check('coverage-tracked', 'ok', 'git tracks e2e/coverage/'));
  checks.push(ignored('.env') ? check('env-ignored', 'ok', 'git ignores .env') : check('env-ignored', 'missing', 'git does not ignore .env'));
  return checks;
}

/**
 * The OpenSpec version that wrote a folder of skills: 1.x versions, '2.x', or
 * none. A link is skipped: OpenSpec 2.x links .claude/skills to .agents/skills,
 * and the audit reads the skills there.
 */
function skillVersions(folder) {
  if (!isDir(folder)) return [];
  const versions = new Set();
  for (const name of readdirSync(folder)) {
    if (!name.startsWith('openspec-') || name === 'openspec-migrate') continue;
    if (lstatSync(join(folder, name)).isSymbolicLink()) continue;
    const text = read(join(folder, name, 'SKILL.md'));
    if (text == null) continue;
    const match = /generatedBy:\s*"?([\d.]+)"?/.exec(text);
    versions.add(match ? match[1] : existsSync(join(folder, '.openspec-target')) ? '2.x' : 'unmarked');
  }
  return [...versions].sort();
}

function openspecPart(repo, env) {
  const checks = [];
  const config = read(join(repo, 'openspec', 'config.yaml'));
  if (config == null) return [check('openspec', 'missing', 'openspec/config.yaml')];
  checks.push(check('openspec', 'ok', 'openspec/config.yaml'));

  const versions = [...skillVersions(join(repo, '.claude', 'skills')), ...skillVersions(join(repo, '.agents', 'skills'))];
  const old = versions.filter((v) => v !== '2.x');
  const global = existsSync(join(env.home, '.agents', 'skills', 'openspec-propose'));
  if (old.length > 0) checks.push(check('openspec-skills', 'old', `project skills from OpenSpec ${old.join(', ')}. Run /fstack:openspec-migrate first.`));
  else if (versions.length > 0) {
    const scope = /^skillsScope:\s*(\w+)/m.exec(config)?.[1];
    checks.push(scope === 'project' ? check('openspec-skills', 'ok', 'project skills from OpenSpec 2.x, skillsScope: project') : check('openspec-skills', 'missing', 'project skills from OpenSpec 2.x, but no skillsScope: project in openspec/config.yaml'));
  } else checks.push(global ? check('openspec-skills', 'ok', 'the global OpenSpec skills') : check('openspec-skills', 'missing', 'no OpenSpec skills, in the project or global'));

  const glossary = glossaryOf(repo);
  checks.push(config.includes(glossary) ? check('context-glossary', 'ok', `the context names ${glossary}`) : check('context-glossary', 'missing', `the context in openspec/config.yaml does not name ${glossary}`));
  checks.push(config.includes('spec-checks:practice') ? check('context-practice', 'ok', 'the context names spec-checks:practice') : check('context-practice', 'missing', 'the context in openspec/config.yaml does not name spec-checks:practice'));
  return checks;
}

function specChecksPart(repo, env) {
  const text = read(join(repo, 'openspec', 'checks.json'));
  if (text == null) return [check('checks-json', 'missing', 'openspec/checks.json, the opt-in')];
  let config;
  try {
    config = JSON.parse(text);
  } catch {
    return [check('checks-json', 'warn', 'openspec/checks.json is not valid JSON')];
  }
  const checks = [check('checks-json', 'ok', 'openspec/checks.json')];
  for (const [name, file] of Object.entries(config.baselines ?? {})) {
    checks.push(existsSync(join(repo, file)) ? check(`baseline-${name}`, 'ok', file) : check(`baseline-${name}`, 'missing', `${file}, the ${name} baseline`));
  }
  const vendored = read(join(repo, 'tools', 'spec-checks', 'VERSION'))?.trim();
  const pluginJson = env.specChecksRoot ? read(join(env.specChecksRoot, '.claude-plugin', 'plugin.json')) : null;
  let plugin = null;
  try {
    plugin = pluginJson ? JSON.parse(pluginJson).version ?? null : null;
  } catch {
    // An unreadable plugin.json leaves the version unknown.
  }
  if (!vendored) checks.push(check('vendored', 'missing', 'tools/spec-checks/, the vendored CLI'));
  else if (!plugin) checks.push(check('vendored', 'info', `tools/spec-checks/ is ${vendored}. The plugin version is unknown.`));
  else if (compareVersions(vendored, plugin) < 0) checks.push(check('vendored', 'old', `tools/spec-checks/ is ${vendored}, the plugin is ${plugin}. Run spec-checks vendor.`));
  else checks.push(check('vendored', 'ok', `tools/spec-checks/ is ${vendored}`));
  // A checks.json without baseRefs takes the spec-checks default, origin/main.
  // A release branch can come first, so the check reads the first ref of main
  // or origin/main, and else the first ref.
  const baseRefs = (Array.isArray(config.baseRefs) ? config.baseRefs : ['origin/main']).filter((ref) => typeof ref === 'string');
  const baseRef = baseRefs.find((ref) => Object.values(BASE_OF).includes(ref)) ?? baseRefs[0] ?? null;
  checks.push(baseCheck('openspec/checks.json', baseRef, mergeStyle(agentText(repo))));
  return checks;
}

/**
 * The code of a file without its formatting. Each run of whitespace becomes
 * one space, and the space next to a bracket or a comma goes. A comma before
 * a closing bracket goes too. A formatter such as Prettier changes only
 * these. A space between two words, such as in 'a b', stays, so a change to
 * it still counts.
 */
export function withoutFormatting(text) {
  return text
    .replace(/\s+/g, ' ')
    .replace(/ ?([{}()[\],]) ?/g, '$1')
    .replace(/,([)\]}])/g, '$1')
    .trim();
}

/**
 * The line that names the version of a template that a project edits for its
 * layout: CONFIG in verify.mjs, the layout in verify/affected.mjs, and the
 * tests that follow them in verify/affected.test.mjs and verify/record.test.mjs.
 * A copy keeps the line when it changes the layout, and takes the template's
 * line when it merges a newer template.
 */
const FINGERPRINT = /^[ \t]*(?:\*|\/\/)[ \t]*fstack template ([0-9a-f]{12})\b/m;

/** The fingerprint that a file's line names, or null when it has no such line. */
export function fingerprintIn(text) {
  return FINGERPRINT.exec(text)?.[1] ?? null;
}

/**
 * A file without the comments that fill whole lines: each block that starts a
 * line and each line that starts with //. A comment after code stays.
 */
export function withoutComments(text) {
  return text.replace(/^[ \t]*\/\*[\s\S]*?\*\/[ \t]*$/gm, '').replace(/^[ \t]*\/\/.*$/gm, '');
}

/**
 * The fingerprint of a template: a hash of its code without comments and
 * formatting. A change to the code changes it. A change to a comment, the
 * fingerprint line included, does not.
 */
export function fingerprint(text) {
  return createHash('sha256').update(withoutFormatting(withoutComments(text))).digest('hex').slice(0, 12);
}

/** The titles of the describe, it and test calls of a test file. */
export function testTitles(text) {
  return [...withoutComments(text).matchAll(/\b(?:describe|it|test)\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2]);
}

/**
 * The names that a module declares at the top level, exported or not, and the
 * names that it imports from a module of its own, such as './affected.mjs'. A
 * project's settings change values, not these names.
 */
export function moduleNames(text) {
  const code = withoutComments(text);
  const declared = [...code.matchAll(/^(?:export[ \t]+)?(?:async[ \t]+)?(?:function\*?|const|let|var|class)[ \t]+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  const imported = [...withoutFormatting(code).matchAll(/\bimport ?\{([^}]*)\} ?from ?(['"])\.{1,2}\/(?:(?!\2).)*\2/g)].flatMap((m) =>
    m[1].split(',').map((name) => name.trim().split(/\s+as\s+/)[0]).filter(Boolean),
  );
  return [...new Set([...declared, ...imported])];
}

/**
 * What a copy of a template with an fstack template line must hold beside the
 * line: each test title of a test file, each name of a module. A copy that
 * names the line but lacks one is older than it says, or edited past the layout.
 */
function contentOf(file) {
  return file.endsWith('.test.mjs') ? { what: 'tests', of: testTitles } : { what: 'names', of: moduleNames };
}

/** The state of the repo's copy of one affected-tests template. */
function templateCheck(file, theirs, template) {
  const id = `file-${file}`;
  if (theirs == null) return check(id, 'missing', `scripts/${file}`);
  if (theirs === template) return check(id, 'ok', `scripts/${file} is the template`);
  if (withoutFormatting(theirs) === withoutFormatting(template)) return check(id, 'ok', `scripts/${file} is the template, formatted`);
  if (fingerprintIn(template)) {
    // The template's code decides, also when its own line is out of date.
    const version = fingerprint(template);
    const named = fingerprintIn(theirs);
    if (named !== version) {
      const from = named ? `follows template ${named}` : 'has no fstack template line';
      return check(id, 'old', `scripts/${file} is an older copy: it ${from}, and the template is ${version}.`);
    }
    const content = contentOf(file);
    const held = new Set(content.of(theirs));
    const lacks = content.of(template).filter((item) => !held.has(item));
    if (lacks.length > 0) return check(id, 'old', `scripts/${file} names template ${version} but lacks its ${content.what} ${lacks.map((t) => `'${t}'`).join(', ')}. It is an older or an edited copy.`);
    return check(id, 'ok', `scripts/${file} follows template ${version}, with the project's layout`);
  }
  return check(id, 'old', `scripts/${file} differs from the template. It is an older or an edited copy.`);
}

function affectedTestsPart(repo) {
  const scripts = join(repo, 'scripts');
  const files = listFiles(AFFECTED_TEMPLATES);
  if (!existsSync(join(scripts, 'verify.mjs'))) return [check('verify', 'missing', 'scripts/verify.mjs and the other affected-tests scripts')];
  const checks = [];
  for (const file of files) checks.push(templateCheck(file, read(join(scripts, file)), read(join(AFFECTED_TEMPLATES, file))));
  const verify = read(join(scripts, 'verify.mjs'));
  checks.push(verify.includes('--list') ? check('list', 'ok', 'verify.mjs has --list') : check('list', 'old', 'verify.mjs has no --list, so the affected verify has no gate'));
  const layout = read(join(scripts, 'verify', 'affected.mjs'));
  if (layout != null) {
    // The new verify.mjs and verify/reads-across.mjs import these from verify/affected.mjs.
    const lacks = ['PROJECTS', 'packageOf', 'runsOf'].filter((name) => !new RegExp(`^export (?:const|let|function) ${name}\\b`, 'm').test(layout));
    checks.push(lacks.length === 0 ? check('projects', 'ok', 'verify/affected.mjs has PROJECTS, packageOf and runsOf, for test projects without a package.json') : check('projects', 'old', `verify/affected.mjs lacks ${lacks.join(', ')}, which the new verify.mjs and verify/reads-across.mjs import`));
  }
  if (layout != null) checks.push(/\bTESTS_RUN_FROM\b/.test(layout) ? check('runs-from', 'ok', 'verify/affected.mjs says where the test runner runs') : check('runs-from', 'old', 'verify/affected.mjs has no TESTS_RUN_FROM, so the guard cannot see a bare read from the repository root'));
  const base = /^\s*base:\s*['"]([^'"]+)['"]/m.exec(verify);
  checks.push(baseCheck('scripts/verify.mjs', base ? base[1] : null, mergeStyle(agentText(repo))));
  return checks;
}

/** The items of the definition_of_done list in backlog/config.yml, or null when it has none. */
export function definitionOfDone(config) {
  const lines = config.split('\n');
  const start = lines.findIndex((line) => /^definition_of_done:/.test(line));
  if (start < 0) return null;
  const inline = /^definition_of_done:\s*\[(.*)\]\s*$/.exec(lines[start]);
  if (inline) return inline[1].split(',').map((item) => item.trim()).filter(Boolean);
  const items = [];
  for (const line of lines.slice(start + 1)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item) items.push(item[1]);
    else if (line.trim() !== '' && !/^\s*#/.test(line)) break;
  }
  return items;
}

function backlogPart(repo) {
  const config = read(join(repo, 'backlog', 'config.yml'));
  if (config == null) return [check('backlog', 'missing', 'backlog/config.yml')];
  const checks = [check('backlog', 'ok', 'backlog/config.yml')];
  const items = definitionOfDone(config);
  if (items == null) checks.push(check('definition-of-done', 'missing', 'no definition_of_done list'));
  else if (items.some((item) => item.includes('--affected'))) checks.push(check('definition-of-done', 'ok', 'the Definition of Done names the affected verify'));
  else checks.push(check('definition-of-done', 'missing', 'the definition_of_done list does not name the affected verify'));
  checks.push(/^remote_operations:\s*false/m.test(config) ? check('local-only', 'ok', 'remote_operations: false') : check('local-only', 'missing', 'remote_operations is not false, so backlog commands fetch'));
  return checks;
}

function stackPart(repo) {
  const pkg = read(join(repo, 'package.json'));
  if (pkg == null) return [check('package-json', 'info', 'no package.json at the root')];
  let json = {};
  try {
    json = JSON.parse(pkg);
  } catch {
    return [check('package-json', 'info', 'package.json is not valid JSON')];
  }
  const deps = { ...json.dependencies, ...json.devDependencies };
  const has = (...names) => names.some((name) => existsSync(join(repo, name)));
  return [
    check('pnpm', 'info', has('pnpm-lock.yaml') || /^pnpm@/.test(json.packageManager ?? '') ? 'pnpm: yes' : 'pnpm: no'),
    check('turbo', 'info', has('turbo.json') ? 'turbo: yes' : 'turbo: no'),
    check('typescript', 'info', `TypeScript: ${deps.typescript ?? 'no'}`),
    check('eslint', 'info', has('eslint.config.js', 'eslint.config.mjs', 'eslint.config.ts') || deps.eslint ? 'ESLint: yes' : 'ESLint: no'),
    check('prettier', 'info', has('.prettierrc', '.prettierrc.json', 'prettier.config.js', 'prettier.config.mjs') || deps.prettier ? 'Prettier: yes' : 'Prettier: no'),
    check('verify-script', 'info', json.scripts?.verify ? `package.json verify: ${json.scripts.verify}` : 'package.json has no verify script'),
  ];
}

export const PARTS = [
  { name: 'tools', title: 'Tools on this machine' },
  { name: 'git', title: 'Git' },
  { name: 'agent-files', title: 'Agent files' },
  { name: 'gitignore', title: 'Ignored files' },
  { name: 'openspec', title: 'OpenSpec' },
  { name: 'spec-checks', title: 'Spec checks' },
  { name: 'affected-tests', title: 'Affected tests' },
  { name: 'backlog', title: 'Backlog.md' },
  { name: 'stack', title: 'Stack (report only)' },
];

const GAPS = new Set(['missing', 'old', 'differs']);

/** The audit of one repo. `env` comes from machineEnv(), or from a test. */
export function audit(repo, env) {
  if (run('git', ['rev-parse', '--is-inside-work-tree'], repo) !== 'true') {
    return { repo, git: false, parts: [] };
  }
  const build = {
    tools: () => toolsPart(env),
    git: () => gitPart(repo),
    'agent-files': () => agentFilesPart(repo),
    gitignore: () => gitignorePart(repo),
    openspec: () => openspecPart(repo, env),
    'spec-checks': () => specChecksPart(repo, env),
    'affected-tests': () => affectedTestsPart(repo),
    backlog: () => backlogPart(repo),
    stack: () => stackPart(repo),
  };
  const parts = PARTS.map(({ name, title }) => {
    const checks = build[name]();
    return { name, title, checks, gaps: checks.filter((c) => GAPS.has(c.state)).length };
  });
  return { repo, git: true, parts };
}

export function format(result) {
  if (!result.git) return `${result.repo} is not a git repo. Run git init first.\n`;
  const lines = [`fstack audit of ${result.repo}`, ''];
  for (const part of result.parts) {
    lines.push(part.title);
    for (const c of part.checks) lines.push(`  ${c.state.padEnd(8)} ${c.detail}`);
    lines.push('');
  }
  const toAdopt = result.parts.filter((p) => p.gaps > 0 && p.name !== 'tools' && p.name !== 'stack').map((p) => p.name);
  lines.push(toAdopt.length ? `Parts with gaps: ${toAdopt.join(', ')}` : 'No gaps. The repo follows the fstack practice.');
  return `${lines.join('\n')}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const repo = resolve(args.find((a) => !a.startsWith('--')) ?? '.');
  const result = audit(repo, machineEnv());
  process.stdout.write(args.includes('--json') ? `${JSON.stringify(result, null, 2)}\n` : format(result));
  if (!result.git) process.exitCode = 1;
}
