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
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseList, protectionOf } from '../../affected-tests/templates/verify/protected-configs.mjs';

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
  // rule-one-test is read with oneTestCommand in agentFilesPart.
  { id: 'rule-worktrees', what: 'worktrees go in .claude/worktrees/', test: /\.claude\/worktrees/ },
  // rule-merges is read with namesMerges in agentFilesPart.
  { id: 'rule-config-approvals', what: 'only the session that talks with the owner approves a protected config change', test: /config-approvals/ },
  // The merge hook, or, in a repo whose hooks cannot hold it, the session that merges runs the check by hand.
  { id: 'rule-config-merge', what: 'each merge runs the protected-config check of the base, through the merge hook or by hand', test: /merge-hook\.sh|protected-configs\.mjs --branch/ },
  { id: 'rule-frozen-tests', what: 'a red step freezes its test with a Red-step trailer, and only the owner approves a change of a frozen test', test: /Red-step/ },
  { id: 'rule-word-checks', what: 'a word that conflicts with the glossary, or is vague, goes to the owner', test: /propose one exact term/ },
  { id: 'rule-glossary-content', what: 'the glossary holds only domain words, each defined in one or two sentences', test: /general programming terms/ },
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

/** The placeholder in the AGENTS.md template for the command that runs one test alone. */
export const ONE_TEST_PLACEHOLDER = '<one-test command>';
/** The words that say a command runs one test alone, as "runs one test alone" or "Run one end to end test alone". */
const ONE_TEST_WORDS = /\bruns? one (?:[\w-]+ ){0,3}test alone\b/i;
/** A list item with those words, bulleted or numbered. A paragraph does not count, so a sentence about the rule is not the rule. */
const ONE_TEST_ITEM = new RegExp(String.raw`^[ \t]*(?:[-*]|\d+\.)[ \t].*${ONE_TEST_WORDS.source}`, 'gim');

/**
 * How the agent text names the command that runs one test alone. `named` when a
 * list item names a command in backticks before the words. `placeholder` when
 * such items name only the template's placeholder. null when no item says it.
 */
export function oneTestCommand(text) {
  let placeholder = false;
  for (const item of text.match(ONE_TEST_ITEM) ?? []) {
    const before = item.slice(0, ONE_TEST_WORDS.exec(item).index);
    for (const [, command] of before.matchAll(/`([^`\n]+)`/g)) {
      if (command === ONE_TEST_PLACEHOLDER) placeholder = true;
      else return 'named';
    }
  }
  return placeholder ? 'placeholder' : null;
}

/** Whether the repo has a test runner: an adapter in openspec/checks.json, or a test script in package.json. */
export function hasTestRunner(repo) {
  const json = (file) => {
    try {
      const value = JSON.parse(read(join(repo, file)) ?? '{}');
      return value !== null && typeof value === 'object' ? value : {};
    } catch {
      return {};
    }
  };
  const adapters = json('openspec/checks.json').coverage?.adapters;
  if (Array.isArray(adapters) && adapters.length > 0) return true;
  const script = json('package.json').scripts?.test;
  return typeof script === 'string' && !/no test specified/.test(script);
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

/** An HTML comment that names the domain-modeling skill, as the GLOSSARY.md template once wrote. */
const OLD_GLOSSARY_POINTER = /<!--(?:(?!-->)[\s\S])*domain-modeling skill(?:(?!-->)[\s\S])*-->/;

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
  // CONTEXT.md is the repo's own file, never the template's, so its text is the repo's.
  const glossaryText = glossary === 'CONTEXT.md' ? null : read(join(repo, glossary));
  if (glossaryText != null) {
    checks.push(OLD_GLOSSARY_POINTER.test(glossaryText)
      ? check('glossary-pointer', 'old', `${glossary} points to the domain-modeling skill. The section "Words" of AGENTS.md holds its rules now.`)
      : check('glossary-pointer', 'ok', `${glossary} points to no removed skill`));
  }

  const text = agentText(repo);
  for (const rule of AGENT_RULES) {
    checks.push(rule.test.test(text) ? check(rule.id, 'ok', `rule: ${rule.what}`) : check(rule.id, 'missing', `rule: ${rule.what}`));
  }
  const oneTest = oneTestCommand(text);
  const oneTestRule = 'rule: the command that runs one test alone';
  if (oneTest === 'named') checks.push(check('rule-one-test', 'ok', oneTestRule));
  else if (oneTest == null) checks.push(check('rule-one-test', 'missing', oneTestRule));
  else if (hasTestRunner(repo)) checks.push(check('rule-one-test', 'missing', `${oneTestRule}. The agent files still hold ${ONE_TEST_PLACEHOLDER}, and the repo has a test runner.`));
  else checks.push(check('rule-one-test', 'ok', `${oneTestRule}. ${ONE_TEST_PLACEHOLDER} waits for the change that adds a test runner.`));
  checks.push(namesMerges(text) ? check('rule-merges', 'ok','rule: how branches merge, locally or through pull requests') : check('rule-merges', 'missing', 'rule: how branches merge, locally or through pull requests'));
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

const WORD = /[\w$]/;

/** The words after which a slash starts a regular expression, not a division. */
const BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

/**
 * The tokens of JavaScript code, each as { type, text, start, end, depth }.
 * The type is comment, string, template (a piece of a template literal, up to
 * an interpolation or the closing backtick), regex, word or punct (one
 * character). `depth` counts the brackets around the token, so a word at depth
 * 0 is at the top level. It reads as much of the language as the audit needs.
 * A slash after `)` or `}` reads as division, so a regex right after the
 * condition of an `if` is misread; the templates hold no such regex.
 */
export function tokens(text) {
  const out = [];
  const n = text.length;
  // The depth inside each open ${ of a template literal.
  const interpolations = [];
  let depth = 0;
  let i = 0;
  const push = (type, end) => {
    out.push({ type, text: text.slice(i, end), start: i, end, depth });
    i = end;
  };
  // A template piece from i, which is at the backtick or at the } that closes an interpolation.
  const template = () => {
    let j = i + 1;
    while (j < n && text[j] !== '`' && !(text[j] === '$' && text[j + 1] === '{')) j += text[j] === '\\' ? 2 : 1;
    if (j < n && text[j] === '$') {
      push('template', j + 2);
      interpolations.push(++depth);
    } else push('template', Math.min(j + 1, n));
  };
  const regexMayStart = () => {
    const last = out.findLast((t) => t.type !== 'comment');
    if (!last) return true;
    if (last.type === 'punct') return !')]}'.includes(last.text);
    return last.type === 'word' && BEFORE_REGEX.has(last.text);
  };
  while (i < n) {
    const c = text[i];
    if (/\s/.test(c)) i++;
    else if (c === '/' && text[i + 1] === '/') push('comment', text.indexOf('\n', i) < 0 ? n : text.indexOf('\n', i));
    else if (c === '/' && text[i + 1] === '*') push('comment', text.indexOf('*/', i + 2) < 0 ? n : text.indexOf('*/', i + 2) + 2);
    else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      push('string', Math.min(j + 1, n));
    } else if (c === '`') template();
    else if (c === '}' && interpolations.at(-1) === depth) {
      interpolations.pop();
      depth--;
      template();
    } else if (c === '/' && regexMayStart() && regexEnd(text, i) > i) push('regex', regexEnd(text, i));
    else if (WORD.test(c)) {
      let j = i + 1;
      while (j < n && WORD.test(text[j])) j++;
      push('word', j);
    } else if ('([{'.includes(c)) {
      push('punct', i + 1);
      depth++;
    } else if (')]}'.includes(c)) {
      depth = Math.max(0, depth - 1);
      push('punct', i + 1);
    } else push('punct', i + 1);
  }
  return out;
}

/** The end of the regular expression that starts at `start`, or -1 when none ends on its line. */
function regexEnd(text, start) {
  let inClass = false;
  for (let j = start + 1; j < text.length && text[j] !== '\n'; j++) {
    if (text[j] === '\\') j++;
    else if (text[j] === '[') inClass = true;
    else if (text[j] === ']') inClass = false;
    else if (text[j] === '/' && !inClass) {
      let end = j + 1;
      while (end < text.length && /\w/.test(text[end])) end++;
      return end;
    }
  }
  return -1;
}

/**
 * Whether a file is a shell script: its first line is a shebang that names a
 * shell, such as `#!/bin/sh`. The audit reads any other file as JavaScript.
 */
export function isShell(text) {
  return /^#![ \t]*(?:\S*\/)?(?:env[ \t]+)?(?:sh|bash|dash|ksh|zsh)(?:\s|$)/.test(text.split('\n', 1)[0]);
}

/**
 * The code of a file without its formatting. Each run of whitespace becomes
 * one space, and the space next to a bracket or a comma goes. A comma before
 * a closing bracket goes too. A string in double quotes with no quote in it
 * reads as the same string in single quotes, and `return (a);` reads as
 * `return a;`. A formatter such as Prettier changes only these. A space
 * between two words, such as in 'a b', stays, so a change to it still counts.
 *
 * In a shell script, where a line break ends a command, only the indent, the
 * space at the end of a line and the blank lines go. `shell` says how to read
 * the file. By default its shebang says it, as isShell() reads it.
 */
export function withoutFormatting(text, shell = isShell(text)) {
  if (shell) {
    return text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .join('\n');
  }
  const all = tokens(text);
  const edits = [];
  all.forEach((t, k) => {
    if (t.type === 'string' && t.text.length > 1 && t.text.startsWith('"') && t.text.endsWith('"') && !/['"]/.test(t.text.slice(1, -1))) {
      edits.push({ start: t.start, end: t.end, text: `'${t.text.slice(1, -1)}'` });
    }
    if (t.type === 'word' && t.text === 'return' && all[k + 1]?.text === '(') {
      const open = all[k + 1];
      const close = all.findIndex((c, j) => j > k + 1 && c.depth === open.depth && c.type === 'punct');
      if (all[close]?.text === ')' && [';', '}', undefined].includes(all[close + 1]?.text)) {
        // The space inside the parentheses goes with them.
        edits.push({ start: open.start, end: all[k + 2].start, text: ' ' }, { start: all[close - 1].end, end: all[close].end, text: '' });
      }
    }
  });
  let code = '';
  let at = 0;
  for (const edit of edits.sort((x, y) => x.start - y.start)) {
    code += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return `${code}${text.slice(at)}`
    .replace(/\s+/g, ' ')
    .replace(/ ?([{}()[\],]) ?/g, '$1')
    .replace(/,([)\]}])/g, '$1')
    .trim();
}

/**
 * The line that names the version of a template: each template that
 * new-project copies has one, other than the two files of PROJECT_OWNED. A copy
 * keeps the line when it changes the layout, and takes the template's line
 * when it merges a newer template. It is a comment line of its own: `*` or
 * `//` in JavaScript, `#` in a shell script.
 */
const FINGERPRINT = /^[ \t]*(?:\*|\/\/)[ \t]*fstack template ([0-9a-f]{12})\b/m;
const SHELL_FINGERPRINT = /^[ \t]*#[ \t]*fstack template ([0-9a-f]{12})\b/m;

/** The fingerprint that a file's line names, or null when it has no such line. `shell` as in withoutFormatting(). */
export function fingerprintIn(text, shell = isShell(text)) {
  return (shell ? SHELL_FINGERPRINT : FINGERPRINT).exec(text)?.[1] ?? null;
}

/**
 * A file without the comments that fill whole lines: each comment with only
 * whitespace before it and after it on its lines. A comment after code, or
 * before code on the same line, stays.
 *
 * In a shell script such a comment is a line that starts with `#`, after its
 * indent. The shebang on the first line is code, so it stays. The script reads
 * line by line, so a line of a here-document or of a quoted string that
 * starts with `#` reads as a comment too, and withoutFormatting() trims such
 * lines. The templates hold no such line, and the test of the fingerprint
 * fails when a shell template holds a here-document. `shell` as in
 * withoutFormatting().
 */
export function withoutComments(text, shell = isShell(text)) {
  if (shell) return text.split('\n').filter((line, k) => !line.trimStart().startsWith('#') || (k === 0 && line.startsWith('#!'))).join('\n');
  let out = '';
  let at = 0;
  for (const t of tokens(text)) {
    if (t.type !== 'comment') continue;
    const lineEnd = text.indexOf('\n', t.end);
    const before = text.slice(text.lastIndexOf('\n', t.start - 1) + 1, t.start);
    const after = text.slice(t.end, lineEnd < 0 ? text.length : lineEnd);
    if (before.trim() || after.trim()) continue;
    out += text.slice(at, t.start);
    at = t.end;
  }
  return out + text.slice(at);
}

/**
 * The fingerprint of a template: a hash of its code without comments and
 * formatting. A change to the code changes it. A change to a comment, the
 * fingerprint line included, does not. `shell` as in withoutFormatting().
 */
export function fingerprint(text, shell = isShell(text)) {
  return createHash('sha256').update(withoutFormatting(withoutComments(text, shell), shell)).digest('hex').slice(0, 12);
}

/**
 * The titles of the describe, it and test calls of a test file, also of
 * it.skip, test.todo, describe.only and the like. A title is the text between
 * its quotes, as written.
 */
export function testTitles(text) {
  const all = tokens(text).filter((t) => t.type !== 'comment');
  const titles = [];
  for (let k = 0; k < all.length; k++) {
    if (all[k].type !== 'word' || !['describe', 'it', 'test'].includes(all[k].text) || all[k - 1]?.text === '.') continue;
    let j = k + 1;
    while (all[j]?.text === '.' && ['skip', 'only', 'todo'].includes(all[j + 1]?.text)) j += 2;
    if (all[j]?.text !== '(') continue;
    const first = all[j + 1];
    if (first?.type === 'string') titles.push(first.text.slice(1, -1));
    else if (first?.type === 'template' && first.text.startsWith('`')) {
      // A template literal ends at the first piece that closes with a backtick.
      const last = first.text.length > 1 && first.text.endsWith('`') ? first : all.slice(j + 2).find((t) => t.type === 'template' && t.text.endsWith('`'));
      if (last) titles.push(text.slice(first.start + 1, last.end - 1));
    }
  }
  return titles;
}

/**
 * The names that a module declares at the top level, exported or not, and the
 * names that it imports from a module of its own, such as './affected.mjs'. A
 * project's settings change values, not these names.
 */
/** The names that `export const`, `export let` or `export (async) function` declares at the top level of the code. */
export function exportedNames(text) {
  const words = tokens(text).filter((t) => t.type !== 'comment');
  const names = new Set();
  for (let i = 0; i < words.length; i++) {
    if (words[i].depth !== 0 || words[i].text !== 'export') continue;
    let j = i + 1;
    if (words[j]?.text === 'async') j++;
    if (['const', 'let', 'function'].includes(words[j]?.text) && words[j + 1]?.type === 'word') names.add(words[j + 1].text);
  }
  return names;
}

export function moduleNames(text) {
  const all = tokens(text).filter((t) => t.type !== 'comment');
  const names = new Set();
  for (let k = 0; k < all.length; k++) {
    const t = all[k];
    if (t.type !== 'word' || t.depth !== 0 || all[k - 1]?.text === '.') continue;
    if (['function', 'const', 'let', 'var', 'class'].includes(t.text)) {
      const name = all[k + 1]?.text === '*' ? all[k + 2] : all[k + 1];
      if (name?.type === 'word') names.add(name.text);
    } else if (t.text === 'import' && !['(', '.'].includes(all[k + 1]?.text)) {
      // import d, { a, b as c } from './x.mjs': d, a and b. A name after `as` is local.
      const found = [];
      let j = k + 1;
      for (; j < all.length && all[j].type !== 'string' && all[j].text !== 'from'; j++) {
        if (all[j].type === 'word' && all[j].text !== 'as' && all[j - 1].text !== 'as') found.push(all[j].text);
      }
      const source = all[j]?.text === 'from' ? all[j + 1] : null;
      if (source?.type === 'string' && /^['"]\.\.?\//.test(source.text)) for (const name of found) names.add(name);
    }
  }
  return [...names];
}

/**
 * What a copy of a template with an fstack template line must hold beside the
 * line: each test title of a test file, each name of a module. A copy that
 * names the line but lacks one is older than it says, or edited past the layout.
 */
function contentOf(file) {
  return file.endsWith('.test.mjs') ? { what: 'tests', of: testTitles } : { what: 'names', of: moduleNames };
}

/**
 * The templates that a project makes its own: the list of protected configs
 * and the owner's approvals. The audit checks only that they exist, and they
 * carry no fstack template line.
 */
export const PROJECT_OWNED = ['verify/protected-configs.txt', 'verify/config-approvals.txt'];

/**
 * The templates that a project edits for its layout: CONFIG in verify.mjs, the
 * layout in verify/affected.mjs, and the tests that follow them. A copy of one
 * is `ok` when it names the template's line and holds each of its tests or
 * names. A copy of any other template is `ok` only when it matches the
 * template, apart from formatting.
 */
export const LAYOUT_TEMPLATES = ['verify.mjs', 'verify/affected.mjs', 'verify/affected.test.mjs', 'verify/record.test.mjs'];

/** The ask rules that new-project writes into the project's .claude/settings.json. */
export const SETTINGS_TEMPLATE = join(NEW_PROJECT_TEMPLATES, 'settings.json');

/** The state of the repo's copy of one affected-tests template. */
function templateCheck(file, theirs, template) {
  const id = `file-${file}`;
  if (theirs == null) return check(id, 'missing', `scripts/${file}`);
  if (PROJECT_OWNED.includes(file)) return check(id, 'ok', `scripts/${file}, the project's own`);
  if (theirs === template) return check(id, 'ok', `scripts/${file} is the template`);
  // The copy reads as the template does, also when its shebang differs or is gone.
  const shell = isShell(template);
  if (withoutFormatting(theirs, shell) === withoutFormatting(template, shell)) return check(id, 'ok', `scripts/${file} is the template, formatted`);
  if (!fingerprintIn(template, shell)) return check(id, 'old', `scripts/${file} differs from the template. It is an older or an edited copy.`);
  // The template's code decides, also when its own line is out of date.
  const version = fingerprint(template, shell);
  const named = fingerprintIn(theirs, shell);
  const older = () => check(id, 'old', `scripts/${file} is an older copy: it ${named ? `follows template ${named}` : 'has no fstack template line'}, and the template is ${version}.`);
  if (!LAYOUT_TEMPLATES.includes(file)) {
    // The project keeps such a file as the template is, so any difference is a gap. The line says which.
    // A copy with the template's code and other comments stays old too: the template's copy brings its line, so later audits can name its version.
    if (fingerprint(theirs, shell) === version) return check(id, 'old', `scripts/${file} has the code of template ${version}, and only its comments differ. Take the template's copy: it changes no code, and later audits can name its version.`);
    if (named !== version) return older();
    return check(id, 'old', `scripts/${file} is an edited copy: it names template ${version}, the current one, and its code differs from the template's.`);
  }
  if (named !== version) return older();
  const content = contentOf(file);
  const held = new Set(content.of(theirs));
  const lacks = content.of(template).filter((item) => !held.has(item));
  if (lacks.length > 0) return check(id, 'old', `scripts/${file} names template ${version} but lacks its ${content.what} ${lacks.map((t) => `'${t}'`).join(', ')}. It is an older or an edited copy.`);
  return check(id, 'ok', `scripts/${file} follows template ${version}, with the project's edits`);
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
    const exported = exportedNames(layout);
    const lacks = ['PROJECTS', 'packageOf', 'runsOf', 'TEST_FILE'].filter((name) => !exported.has(name));
    checks.push(lacks.length === 0 ? check('projects', 'ok', 'verify/affected.mjs has PROJECTS, packageOf, runsOf and TEST_FILE, for test projects without a package.json') : check('projects', 'old', `verify/affected.mjs lacks ${lacks.join(', ')}, which the new verify.mjs and verify/reads-across.mjs import`));
  }
  if (layout != null) checks.push(/\bTESTS_RUN_FROM\b/.test(layout) ? check('runs-from', 'ok', 'verify/affected.mjs says where the test runner runs') : check('runs-from', 'old', 'verify/affected.mjs has no TESTS_RUN_FROM, so the guard cannot see a bare read from the repository root'));
  checks.push(
    existsSync(join(scripts, 'verify', 'protected-configs.mjs')) && loadsGuard(verify)
      ? check('protected-configs', 'ok', 'verify checks the protected configs')
      : check('protected-configs', 'missing', 'verify does not check the protected configs, so a branch can loosen a lint, format or compiler config unseen'),
  );
  checks.push(
    existsSync(join(scripts, 'verify', 'frozen-tests.mjs')) && importsInCode(verify, './verify/frozen-tests.mjs')
      ? check('frozen-tests', 'ok', 'verify checks the tests that a red step froze')
      : check('frozen-tests', 'missing', 'verify does not check the frozen tests, so an agent can change a test after its red step to match wrong code unseen'),
  );
  const vendored = vendoredCliCheck(repo);
  if (vendored) checks.push(vendored);
  const runs = verifyProtectedCheck(repo);
  if (runs) checks.push(runs);
  const ignores = gitignoreProtectedCheck(repo);
  if (ignores) checks.push(ignores);
  checks.push(askRuleCheck(repo));
  checks.push(mergeHookCheck(repo));
  checks.push(mergeFfCheck(repo));
  const base = /^\s*base:\s*['"]([^'"]+)['"]/m.exec(verify);
  checks.push(baseCheck('scripts/verify.mjs', base ? base[1] : null, mergeStyle(agentText(repo))));
  return checks;
}

/** Whether the code of a module, without its comments, imports `module`, statically or with import(). */
export function importsInCode(text, module) {
  const code = tokens(text)
    .filter((t) => t.type !== 'comment')
    .map((t) => t.text)
    .join(' ');
  const name = module.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return new RegExp(`\\bimport \\( ['"]${name}['"] \\)|\\bfrom ['"]${name}['"]`).test(code);
}

/** Whether the code of verify.mjs, without its comments, imports the check of the protected configs. */
export function loadsGuard(text) {
  return importsInCode(text, './verify/protected-configs.mjs');
}

/** The vendored spec-checks CLI that verify runs. */
export const VENDORED_CLI = 'tools/spec-checks/bin/spec-checks';

/**
 * The keys of openspec/checks.json that turn spec checks off: an empty checks
 * or extra, or a baseRefs of HEAD, which compares the branch with itself.
 */
export const SPEC_CHECKS_KEYS = ['checks', 'extra', 'baseRefs'];

/**
 * The files that verify runs before any check, and the guard with the source
 * of the merge hook. An early exit in one of them passes verify or the merge
 * hook with no check run, so the list protects each as a whole file.
 * verify/affected.mjs stays open, because agents add EXTRA_TESTS entries there.
 */
export const VERIFY_RUNS = [
  'scripts/verify.mjs',
  'scripts/heavy-lock.mjs',
  'scripts/verify/record.mjs',
  'scripts/verify/frozen-tests.mjs',
  'scripts/verify/protected-configs.mjs',
  'scripts/verify/protected-configs.txt',
  'scripts/verify/merge-hook.sh',
];

/**
 * Whether the repo's list of protected configs covers the vendored spec-checks
 * CLI and the keys of openspec/checks.json that turn checks off, read with the
 * guard's own matching. verify runs that CLI, so a branch could swap any of its
 * files for a stub that passes, or turn its checks off. Each file under
 * tools/spec-checks/ needs whole-file protection. Null when the repo has no
 * vendored CLI or no list.
 */
function vendoredCliCheck(repo) {
  const text = read(join(repo, 'scripts', 'verify', 'protected-configs.txt'));
  if (text == null || !existsSync(join(repo, VENDORED_CLI))) return null;
  const list = parseList(text);
  const folder = join(repo, 'tools', 'spec-checks');
  const open = listFiles(folder)
    .map((file) => `tools/spec-checks/${file.split(sep).join('/')}`)
    .filter((path) => protectionOf(list, path)?.keys.length !== 0);
  const gaps = [];
  if (open.length > 0) gaps.push(`${open.length} file(s) under tools/spec-checks/, such as ${open[0]}`);
  if (existsSync(join(repo, 'openspec', 'checks.json'))) {
    const keys = protectionOf(list, 'openspec/checks.json')?.keys;
    const lacks = keys == null ? SPEC_CHECKS_KEYS : keys.length === 0 ? [] : SPEC_CHECKS_KEYS.filter((key) => !keys.includes(key));
    if (lacks.length > 0) gaps.push(`the keys ${lacks.join(', ')} of openspec/checks.json`);
  }
  return gaps.length === 0
    ? check('spec-checks-protected', 'ok', 'scripts/verify/protected-configs.txt protects the vendored spec-checks CLI and the keys of openspec/checks.json that turn checks off or move their base')
    : check('spec-checks-protected', 'missing', `scripts/verify/protected-configs.txt does not protect ${gaps.join(', or ')}, so a branch can swap the spec checks that verify runs for a stub that passes, or turn them off`);
}

/**
 * Whether the repo's list of protected configs protects verify, the guard and
 * the modules that verify runs, each as a whole file. Null when the repo has
 * no list.
 */
function verifyProtectedCheck(repo) {
  const text = read(join(repo, 'scripts', 'verify', 'protected-configs.txt'));
  if (text == null) return null;
  const list = parseList(text);
  const open = VERIFY_RUNS.filter((path) => protectionOf(list, path)?.keys.length !== 0);
  return open.length === 0
    ? check('verify-protected', 'ok', 'scripts/verify/protected-configs.txt protects verify, the guard and the modules that verify runs')
    : check('verify-protected', 'missing', `scripts/verify/protected-configs.txt does not protect ${open.join(', ')}, so a branch can make verify or the merge hook that a clone installs exit 0 with no check run`);
}

/** A root and a nested .gitignore: the list must protect both as whole files. */
export const GITIGNORES = ['.gitignore', 'packages/a/.gitignore'];

/**
 * Whether the repo's list of protected configs protects .gitignore as a whole
 * file. Prettier 3 skips each file that .gitignore lists, a tracked file too,
 * so a branch could turn the format check off for a file with one line there.
 * A package's format script runs Prettier from the package's folder, where it
 * reads the package's own .gitignore, so the list must protect a nested one
 * too. Null when the repo has no list.
 */
function gitignoreProtectedCheck(repo) {
  const text = read(join(repo, 'scripts', 'verify', 'protected-configs.txt'));
  if (text == null) return null;
  const list = parseList(text);
  const open = GITIGNORES.filter((path) => protectionOf(list, path)?.keys.length !== 0);
  return open.length === 0
    ? check('gitignore-protected', 'ok', 'scripts/verify/protected-configs.txt protects .gitignore at any depth, which Prettier reads')
    : check('gitignore-protected', 'missing', `scripts/verify/protected-configs.txt does not protect ${open.join(', ')}, so a branch can turn the format check off for a file by listing it there, as Prettier skips each file that .gitignore lists`);
}

/** The template of the merge hook, which each clone installs as its prepare-commit-msg hook. */
export const MERGE_HOOK = join(AFFECTED_TEMPLATES, 'verify', 'merge-hook.sh');

/** The install command of the merge hook, as the template's header names it. */
const INSTALL = 'sh scripts/verify/merge-hook.sh --install';

/**
 * The line that a prepare-commit-msg hook in the folder of core.hooksPath adds
 * to call the merge hook, read from the template.
 */
export function mergeHookCall() {
  return /^call='(.*)'$/m.exec(readFileSync(MERGE_HOOK, 'utf8'))?.[1] ?? null;
}

/** Whether a path is a symbolic link, also one that points nowhere. */
function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * The merge hook that this clone installs, as `{ source, text }`: the copy of
 * scripts/verify/merge-hook.sh that CONFIG.base of scripts/verify.mjs commits,
 * which verify installs. While the base commits none, the copy in the working
 * tree, which `sh scripts/verify/merge-hook.sh --install` installs. Whether
 * that copy is older than the template is the check of its file.
 */
function installedHookSource(repo) {
  const base = /^\s*base:\s*['"]([^'"]+)['"]/m.exec(read(join(repo, 'scripts', 'verify.mjs')) ?? '')?.[1];
  if (base) {
    const committed = spawnSync('git', ['cat-file', 'blob', `${base}:scripts/verify/merge-hook.sh`], { cwd: repo, encoding: 'utf8' });
    if (committed.status === 0) return { source: `${base}:scripts/verify/merge-hook.sh`, text: committed.stdout };
  }
  const own = read(join(repo, 'scripts', 'verify', 'merge-hook.sh'));
  return own != null ? { source: 'scripts/verify/merge-hook.sh', text: own } : { source: 'the template', text: readFileSync(MERGE_HOOK, 'utf8') };
}

/**
 * Whether git runs the merge hook before a merge commit in this clone: the
 * repo's own hooks folder holds the copy that the clone installs, as
 * installedHookSource() names it, as prepare-commit-msg, and the file is
 * executable. git keeps hooks out of a clone, so each clone installs
 * it, and verify installs the base's copy by itself. With core.hooksPath set,
 * git reads its hooks from that folder, so a prepare-commit-msg there, or in
 * its parent folder as with husky, must call the merge hook. When that file is
 * in the repo, git runs the merged branch's copy of it, so the list of
 * protected configs must protect it.
 */
function mergeHookCheck(repo) {
  const common = run('git', ['rev-parse', '--git-common-dir'], repo);
  const file = common ? resolve(repo, common, 'hooks', 'prepare-commit-msg') : null;
  const link = file != null && isLink(file);
  const text = file && !link ? read(file) : null;
  const install = `Its next verify installs it, or run \`${INSTALL}\` in the main checkout.`;
  const refused = (why) => check('merge-hook', 'differs', `the clone's prepare-commit-msg hook is another tool's, and it ${why}, so \`${INSTALL}\` moves nothing and installs nothing, and no merge runs the protected-config check. Ask the owner.`);
  if (link) return refused('is a symbolic link, which a move would break');
  if (text == null) return check('merge-hook', 'missing', `the clone has no merge hook, so a merge does not run the protected-config check of the base by itself. ${install}`);
  const wanted = installedHookSource(repo);
  if (text !== wanted.text) {
    if (/^# The merge hook\./m.test(text)) return check('merge-hook', 'old', `the prepare-commit-msg hook is another copy of the merge hook than ${wanted.source}, which the clone installs. ${install}`);
    if (/\$0|\$\{0|basename/.test(text)) return refused('reads its own path or name, which a move would change');
    if (existsSync(`${file}.project`)) return refused(`would move to ${file}.project, which exists`);
    return check('merge-hook', 'missing', `the clone's prepare-commit-msg hook is another tool's, so no merge runs the protected-config check. \`${INSTALL}\` moves it to prepare-commit-msg.project beside it, and the merge hook runs it after its check`);
  }
  if ((statSync(file).mode & 0o111) === 0) return check('merge-hook', 'missing', `the merge hook is not executable, so git skips it. ${install}`);
  const hooksPath = run('git', ['config', '--type=path', '--get', 'core.hooksPath'], repo);
  if (!hooksPath) return check('merge-hook', 'ok', 'the merge hook runs the protected-config check of the base before each merge commit');
  const call = mergeHookCall();
  const caller = [join(hooksPath, 'prepare-commit-msg'), join(dirname(hooksPath), 'prepare-commit-msg')]
    .map((path) => resolve(repo, path))
    .find((path) => call && read(path)?.includes(call));
  if (!caller) {
    return check('merge-hook', 'differs', `core.hooksPath sends git to ${hooksPath} for its hooks, and no prepare-commit-msg hook there calls the merge hook, so no merge runs the check. Add the line that \`${INSTALL}\` names to that hook as its first line, or keep the check by hand. git runs the merged branch's copy of a hook in the repo, so a branch that drops the line merges unchecked.`);
  }
  const inRepo = relative(repo, caller).split(sep).join('/');
  if (inRepo.startsWith('../') || resolve(repo, inRepo) !== caller) {
    return check('merge-hook', 'ok', `the merge hook runs from ${caller}, which core.hooksPath names, before each merge commit`);
  }
  const listText = read(join(repo, 'scripts', 'verify', 'protected-configs.txt'));
  const whole = listText != null && protectionOf(parseList(listText), inRepo)?.keys.length === 0;
  return whole
    ? check('merge-hook', 'ok', `the merge hook runs from ${inRepo}, which core.hooksPath names, before each merge commit. The list protects that file. git runs the merged branch's copy of it, so a branch that drops the call merges unchecked, and only its own verify and the review see that. Keep the call the first line, so a refused merge stops before the hook's own lines`)
    : check('merge-hook', 'missing', `${inRepo} calls the merge hook, and git runs the merged branch's copy of it, but scripts/verify/protected-configs.txt does not protect it, so a branch can drop the call without the owner's approval`);
}

/**
 * Whether a git merge that could fast-forward makes a merge commit in this
 * clone. A fast-forward makes no commit, so git runs no hook on it. The install
 * of the merge hook sets merge.ff=false when the project set no merge.ff.
 */
function mergeFfCheck(repo) {
  const ff = run('git', ['config', '--get', 'merge.ff'], repo);
  const asBool = ff && ff.toLowerCase() !== 'only' ? run('git', ['config', '--type=bool', '--get', 'merge.ff'], repo) : null;
  if (asBool === 'false') return check('merge-ff', 'ok', `merge.ff=${ff}, so each git merge makes a merge commit, and the merge hook runs`);
  if (!ff) return check('merge-ff', 'missing', `merge.ff is not set, so a git merge that can fast-forward makes no merge commit, and the merge hook does not run. Its next verify sets it, or run \`${INSTALL}\` in the main checkout.`);
  return check('merge-ff', 'differs', `merge.ff=${ff}, so a git merge that can fast-forward makes no merge commit, and the merge hook does not run`);
}

/** Whether the project's .claude/settings.json asks the owner before an edit of the approvals. */
function askRuleCheck(repo) {
  const wanted = JSON.parse(readFileSync(SETTINGS_TEMPLATE, 'utf8')).permissions.ask;
  const text = read(join(repo, '.claude', 'settings.json'));
  let ask = [];
  try {
    ask = text == null ? [] : (JSON.parse(text)?.permissions?.ask ?? []);
  } catch {
    return check('ask-rule', 'warn', '.claude/settings.json is no valid JSON');
  }
  const lacks = wanted.filter((rule) => !(Array.isArray(ask) && ask.includes(rule)));
  return lacks.length === 0
    ? check('ask-rule', 'ok', '.claude/settings.json asks the owner before an edit of the config approvals')
    : check('ask-rule', 'missing', `.claude/settings.json lacks the ask rules ${lacks.join(', ')}, which ask the owner before an edit of the config approvals`);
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

/** The section of the agent files under the heading "Design loop", or null. A project opts in with it. */
export function designLoopSection(all) {
  // A fenced block can hold a line that starts with #, such as a shell comment.
  const text = all.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm, '');
  const start = /^(#+)[ \t]+Design loop[ \t]*$/im.exec(text);
  if (!start) return null;
  const rest = text.slice(start.index + start[0].length);
  const next = new RegExp(String.raw`^#{1,${start[1].length}}[ \t]`, 'm').exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

/** A project opts in to the design loop, so a repo without the section has no gap. */
function designLoopPart(repo) {
  const section = designLoopSection(agentText(repo));
  if (section == null) return [check('design-loop', 'info', 'the repo does not use the design loop. A project with pages opts in.')];
  const rule = (id, found, what) => check(id, found ? 'ok' : 'missing', `rule: ${what}`);
  return [
    check('design-loop', 'ok', 'the agent files have the section "Design loop"'),
    rule('design-skill', /fstack:design-loop/.test(section), 'the section names the skill fstack:design-loop'),
    rule('design-server', /https?:\/\/[^\s`<>{}]+\/mcp(?![\w/-])/.test(section), "the section names the OpenPencil server's MCP address, which ends in /mcp"),
    rule('design-document', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.test(section), "the section names the id of the project's document on the server"),
    rule('design-changes', /\bcarr(?:y|ies)\b[^.\n]*\bwireframes?\b/i.test(section), 'the section says which changes carry wireframes'),
    rule('design-gate', /openspec\/changes\/[^\s`]*wireframes/.test(section), "the section says the accepted wireframes go in the change's folder"),
  ];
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
  { name: 'design-loop', title: 'Design loop (a project opts in)' },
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
    'design-loop': () => designLoopPart(repo),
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
