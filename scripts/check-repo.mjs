#!/usr/bin/env node
/**
 * Holds the fstack repo to its own rules: the "Add to the stack" section of
 * README.md, the frontmatter of agents and skills, and the content of every
 * file that git tracks or would add. It changes nothing.
 *
 *   node scripts/check-repo.mjs [<repo>]    the default repo is this checkout
 *
 * It prints one line for each failure, as `<file>: [<rule>] <message>`, and
 * exits 1 when a rule fails. RULES lists the rules.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RULES = {
  'plugin-readme': 'A plugin goes in plugins/<name>/, with a README.',
  'plugin-manifest': 'A plugin has .claude-plugin/plugin.json, and its name is the folder name.',
  'marketplace-entry': 'A plugin has an entry in .claude-plugin/marketplace.json, with its name and the source ./plugins/<name>.',
  'skill-files': 'A skill folder has a SKILL.md. A skill of the fstack plugin also has a README.',
  'agent-named': 'An agent is named as <plugin>:<name> in its plugin README.',
  'output-style': 'An output style goes in output-styles/<name>.md.',
  frontmatter: 'An agent or a skill starts with frontmatter that holds name and description, and the name is its file or folder name.',
  model: 'model is a value that Claude Code accepts.',
  effort: 'effort is low, medium, high, xhigh or max.',
  'home-path': 'A file holds no home path of a real user.',
  'invisible-char': 'A file holds no invisible or bidirectional character.',
};

/**
 * The values that Claude Code accepts, from code.claude.com/docs/en/sub-agents,
 * /skills and /model-config, read on 2026-12-07. An agent takes an alias, a
 * full model ID or inherit. A skill takes what /model takes, or inherit.
 */
export const AGENT_MODELS = ['sonnet', 'opus', 'haiku', 'fable', 'inherit'];
export const SKILL_MODELS = [...AGENT_MODELS, 'best', 'opusplan', 'sonnet[1m]', 'opus[1m]', 'opusplan[1m]'];
const FULL_MODEL_ID = /^claude-[a-z0-9]+(?:[-.][a-z0-9]+)*(?:\[1m\])?$/;
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** User names that examples and tests use. Any other name counts as a real user. */
export const PLACEHOLDER_USERS = ['example', 'me', 'name', 'test', 'u', 'user', 'username', 'you', 'your-name', 'yourname', 'your-username', 'yourusername'];

const HOME_PATHS = [
  /(?<![\w.~$-])\/home\/([A-Za-z_][\w.-]*)/g,
  /(?<![\w.~$-])\/Users\/([A-Za-z_][\w.-]*)/g,
  /\b[A-Za-z]:\\{1,2}Users\\{1,2}([A-Za-z_][\w.-]*)/gi,
  // Claude Code names a project folder after its path, such as -home-<name>-dev-repo.
  /(?<![A-Za-z0-9])-(?:home|Users)-([A-Za-z_][\w.]*)-/g,
];

/** Characters that show nothing, or that change the order in which text shows. */
const INVISIBLE = new Map([
  [0x00ad, 'SOFT HYPHEN'],
  [0x034f, 'COMBINING GRAPHEME JOINER'],
  [0x061c, 'ARABIC LETTER MARK'],
  [0x115f, 'HANGUL CHOSEONG FILLER'],
  [0x1160, 'HANGUL JUNGSEONG FILLER'],
  [0x180e, 'MONGOLIAN VOWEL SEPARATOR'],
  [0x200b, 'ZERO WIDTH SPACE'],
  [0x200c, 'ZERO WIDTH NON-JOINER'],
  [0x200d, 'ZERO WIDTH JOINER'],
  [0x200e, 'LEFT-TO-RIGHT MARK'],
  [0x200f, 'RIGHT-TO-LEFT MARK'],
  [0x2028, 'LINE SEPARATOR'],
  [0x2029, 'PARAGRAPH SEPARATOR'],
  [0x202a, 'LEFT-TO-RIGHT EMBEDDING'],
  [0x202b, 'RIGHT-TO-LEFT EMBEDDING'],
  [0x202c, 'POP DIRECTIONAL FORMATTING'],
  [0x202d, 'LEFT-TO-RIGHT OVERRIDE'],
  [0x202e, 'RIGHT-TO-LEFT OVERRIDE'],
  [0x2060, 'WORD JOINER'],
  [0x2061, 'FUNCTION APPLICATION'],
  [0x2062, 'INVISIBLE TIMES'],
  [0x2063, 'INVISIBLE SEPARATOR'],
  [0x2064, 'INVISIBLE PLUS'],
  [0x2066, 'LEFT-TO-RIGHT ISOLATE'],
  [0x2067, 'RIGHT-TO-LEFT ISOLATE'],
  [0x2068, 'FIRST STRONG ISOLATE'],
  [0x2069, 'POP DIRECTIONAL ISOLATE'],
  [0x3164, 'HANGUL FILLER'],
  [0xfeff, 'ZERO WIDTH NO-BREAK SPACE'],
  [0xffa0, 'HALFWIDTH HANGUL FILLER'],
]);

function invisibleName(cp) {
  if (INVISIBLE.has(cp)) return INVISIBLE.get(cp);
  if (cp >= 0xfe00 && cp <= 0xfe0f) return `VARIATION SELECTOR-${cp - 0xfe00 + 1}`;
  if (cp >= 0xe0100 && cp <= 0xe01ef) return `VARIATION SELECTOR-${cp - 0xe0100 + 17}`;
  if (cp >= 0xe0000 && cp <= 0xe007f) return 'TAG CHARACTER';
  return null;
}

const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const SKIN_TONE = /\p{Emoji_Modifier}/u;
const KEYCAP_BASE = /^[0-9#*]$/;

/**
 * An emoji may hold a text or emoji presentation selector (U+FE0E, U+FE0F)
 * right after its pictograph or keycap base, and a zero width joiner between
 * two of its parts. Those pass. Every other invisible character fails.
 */
function emojiPart(chars, i) {
  const cp = chars[i].codePointAt(0);
  const prev = chars[i - 1] ?? '';
  const next = chars[i + 1] ?? '';
  if (cp === 0xfe0e || cp === 0xfe0f) return PICTOGRAPHIC.test(prev) || KEYCAP_BASE.test(prev);
  if (cp === 0x200d) {
    const prevOk = PICTOGRAPHIC.test(prev) || SKIN_TONE.test(prev) || prev === '\u{fe0f}';
    return prevOk && PICTOGRAPHIC.test(next);
  }
  return false;
}

/** The invisible characters of a text, with line and column, counted from 1. */
export function invisibleChars(text) {
  const found = [];
  const chars = Array.from(text);
  let line = 1;
  let column = 1;
  for (let i = 0; i < chars.length; i++) {
    const cp = chars[i].codePointAt(0);
    const name = invisibleName(cp);
    if (name && !emojiPart(chars, i)) {
      found.push({ line, column, code: `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`, name });
    }
    if (chars[i] === '\n') {
      line++;
      column = 1;
    } else {
      column++;
    }
  }
  return found;
}

/** The home paths of real users in a text, with their line. */
export function homePaths(text) {
  const placeholders = new Set(PLACEHOLDER_USERS);
  const found = [];
  for (const pattern of HOME_PATHS) {
    for (const match of text.matchAll(pattern)) {
      if (placeholders.has(match[1].toLowerCase())) continue;
      found.push({ line: text.slice(0, match.index).split('\n').length, path: match[0] });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

/**
 * The top-level keys of a Markdown file's frontmatter, or null when the file
 * has none. An indented line or a list item belongs to the key above it.
 */
export function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return null;
  const fields = {};
  const duplicates = [];
  let key = null;
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const top = /^([A-Za-z_][\w-]*):(.*)$/.exec(line);
    if (top) {
      key = top[1];
      if (Object.hasOwn(fields, key)) duplicates.push(key);
      fields[key] = unquote(top[2].trim());
    } else if (key && /^\s/.test(line)) {
      fields[key] = `${fields[key]} ${line.trim()}`.trim();
    }
  }
  return { fields, duplicates };
}

function unquote(value) {
  const quoted = /^(["'])(.*)\1$/.exec(value);
  return quoted ? quoted[2] : value;
}

/** The files that git tracks or would add, as paths with forward slashes. */
export function repoFiles(root) {
  const result = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${root} is no git repository: ${result.stderr.trim()}`);
  const files = [...new Set(result.stdout.split('\0').filter(Boolean))];
  return files.filter((file) => existsSync(join(root, file)) && statSync(join(root, file)).isFile()).sort();
}

function checkFrontmatter(fail, file, text, kind, expectedName) {
  const parsed = frontmatter(text);
  if (!parsed) {
    fail(file, 'frontmatter', `no frontmatter: the ${kind} must start with a --- block`);
    return;
  }
  const { fields, duplicates } = parsed;
  for (const key of new Set(duplicates)) fail(file, 'frontmatter', `the field ${key} is set twice`);
  for (const key of ['name', 'description']) {
    if (!fields[key]) fail(file, 'frontmatter', `the required field ${key} is missing or empty`);
  }
  if (fields.name && fields.name !== expectedName) {
    fail(file, 'frontmatter', `name is "${fields.name}", but the ${kind} is ${expectedName}`);
  }
  if ('model' in fields) {
    const known = kind === 'agent' ? AGENT_MODELS : SKILL_MODELS;
    if (!known.includes(fields.model) && !FULL_MODEL_ID.test(fields.model)) {
      fail(file, 'model', `model "${fields.model}" is unknown. Use ${known.join(', ')} or a full model ID such as claude-opus-5-5`);
    }
  }
  if ('effort' in fields && !EFFORTS.includes(fields.effort)) {
    fail(file, 'effort', `effort "${fields.effort}" is unknown. Use ${EFFORTS.join(', ')}`);
  }
}

function readJson(fail, root, file) {
  try {
    return JSON.parse(readFileSync(join(root, file), 'utf8'));
  } catch (error) {
    fail(file, file.endsWith('marketplace.json') ? 'marketplace-entry' : 'plugin-manifest', `cannot read the JSON: ${error.message}`);
    return null;
  }
}

/** Checks a repo, and gives each failure as { file, rule, message }. */
export function checkRepo(root) {
  const failures = [];
  const fail = (file, rule, message) => failures.push({ file, rule, message });
  const files = repoFiles(root);
  const has = new Set(files);

  // Plugins, and their entries in the marketplace.
  const plugins = [...new Set(files.filter((f) => f.startsWith('plugins/')).map((f) => f.split('/')[1]))].filter((name) => files.some((f) => f.startsWith(`plugins/${name}/`)));
  const marketplaceFile = '.claude-plugin/marketplace.json';
  let entries = [];
  if (!has.has(marketplaceFile)) {
    if (plugins.length) fail(marketplaceFile, 'marketplace-entry', 'the marketplace file is missing');
  } else {
    const marketplace = readJson(fail, root, marketplaceFile);
    if (marketplace && !Array.isArray(marketplace.plugins)) fail(marketplaceFile, 'marketplace-entry', 'the marketplace has no plugins list');
    entries = Array.isArray(marketplace?.plugins) ? marketplace.plugins : [];
  }
  for (const entry of entries) {
    const source = typeof entry?.source === 'string' ? entry.source.replace(/^\.\//, '').replace(/\/$/, '') : null;
    const folder = source?.startsWith('plugins/') ? source.split('/')[1] : null;
    if (!folder || source !== `plugins/${folder}` || !plugins.includes(folder)) {
      fail(marketplaceFile, 'marketplace-entry', `the entry ${entry?.name ?? '(no name)'} has the source ${JSON.stringify(entry?.source)}, which is no plugin folder`);
    } else if (entry.name !== folder) {
      fail(marketplaceFile, 'marketplace-entry', `the entry for ./plugins/${folder} is named ${entry.name}, not ${folder}`);
    }
  }
  for (const name of plugins) {
    const dir = `plugins/${name}`;
    if (!has.has(`${dir}/README.md`)) fail(`${dir}/README.md`, 'plugin-readme', `the plugin ${name} has no README`);
    const manifestFile = `${dir}/.claude-plugin/plugin.json`;
    if (!has.has(manifestFile)) {
      fail(manifestFile, 'plugin-manifest', `the plugin ${name} has no plugin.json`);
    } else {
      const manifest = readJson(fail, root, manifestFile);
      if (manifest && manifest.name !== name) fail(manifestFile, 'plugin-manifest', `name is ${JSON.stringify(manifest.name)}, but the folder is ${name}`);
    }
    if (!entries.some((entry) => entry?.name === name)) {
      fail(marketplaceFile, 'marketplace-entry', `the plugin ${name} has no entry`);
    }
  }

  // Skills.
  const skills = new Set(files.map((f) => /^plugins\/([^/]+)\/skills\/([^/]+)\//.exec(f)).filter(Boolean).map((m) => `${m[1]}/${m[2]}`));
  for (const skill of skills) {
    const [plugin, name] = skill.split('/');
    const dir = `plugins/${plugin}/skills/${name}`;
    const skillFile = `${dir}/SKILL.md`;
    if (!has.has(skillFile)) {
      fail(skillFile, 'skill-files', `the skill ${name} has no SKILL.md`);
    } else {
      checkFrontmatter(fail, skillFile, readFileSync(join(root, skillFile), 'utf8'), 'skill', name);
    }
    if (plugin === 'fstack' && !has.has(`${dir}/README.md`)) fail(`${dir}/README.md`, 'skill-files', `the skill ${name} has no README`);
  }

  // Agents.
  for (const file of files) {
    const match = /^plugins\/([^/]+)\/agents\/([^/]+)\.md$/.exec(file);
    if (!match) continue;
    const [, plugin, name] = match;
    checkFrontmatter(fail, file, readFileSync(join(root, file), 'utf8'), 'agent', name);
    const readme = `plugins/${plugin}/README.md`;
    if (has.has(readme) && !readFileSync(join(root, readme), 'utf8').includes(`${plugin}:${name}`)) {
      fail(file, 'agent-named', `${readme} does not name ${plugin}:${name}`);
    }
  }

  // Output styles.
  for (const file of files) {
    if (file.startsWith('output-styles/') && !/^output-styles\/[^/]+\.md$/.test(file)) {
      fail(file, 'output-style', 'an output style is one .md file directly in output-styles/');
    }
  }

  // The content of every file.
  for (const file of files) {
    const bytes = readFileSync(join(root, file));
    if (bytes.includes(0)) continue;
    const text = bytes.toString('utf8');
    for (const { line, path } of homePaths(text)) {
      fail(file, 'home-path', `line ${line} holds the home path ${path}. Write ~, $HOME or a placeholder such as /home/<user>`);
    }
    for (const { line, column, code, name } of invisibleChars(text)) {
      fail(file, 'invisible-char', `line ${line}, column ${column} holds ${code} ${name}. Remove it, or write it as an escape such as \\u{${code.slice(2).toLowerCase()}}`);
    }
  }

  return failures;
}

export function format(failure) {
  return `${failure.file}: [${failure.rule}] ${failure.message}`;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
  let failures;
  try {
    failures = checkRepo(root);
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  for (const failure of failures) console.error(format(failure));
  if (failures.length) {
    const rules = [...new Set(failures.map((f) => f.rule))];
    console.error(`\n${failures.length} failure(s). The rules:`);
    for (const rule of rules) console.error(`  ${rule}: ${RULES[rule]}`);
    process.exit(1);
  }
  console.log('check-repo: every rule passes');
}
