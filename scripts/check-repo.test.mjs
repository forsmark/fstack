import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { RULES, checkRepo, format, frontmatter, homePaths, invisibleChars } from './check-repo.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'check-repo.mjs');

const scratch = mkdtempSync(join(tmpdir(), 'check-repo-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

// Built at run time, so that this file holds no home path itself.
const home = (...parts) => ['', ...parts].join('/');

function write(dir, file, text) {
  mkdirSync(join(dir, file, '..'), { recursive: true });
  writeFileSync(join(dir, file), text);
}

const agent = (name, extra = '') => `---\nname: ${name}\ndescription: Reads and reports.\nmodel: haiku\neffort: low\n${extra}---\n\nYou are a ${name}.\n`;
const skill = (name, extra = '') => `---\nname: ${name}\ndescription: Does one thing.\n${extra}---\n\n# ${name}\n`;

/**
 * A repo that passes every rule: two plugins, a skill in each, an agent, an
 * output style, and text with emoji and other visible non-ASCII characters.
 */
let count = 0;
function fixture() {
  const dir = join(scratch, `repo-${count++}`);
  mkdirSync(dir);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  const marketplace = { name: 'fstack', plugins: [{ name: 'fstack', source: './plugins/fstack' }, { name: 'pocket', source: './plugins/pocket' }] };
  write(dir, '.claude-plugin/marketplace.json', JSON.stringify(marketplace, null, 2));
  write(dir, 'plugins/fstack/.claude-plugin/plugin.json', JSON.stringify({ name: 'fstack' }));
  write(dir, 'plugins/fstack/README.md', '# fstack\n\n- `fstack:reader`, low: reads.\n');
  write(dir, 'plugins/fstack/agents/reader.md', agent('reader'));
  write(dir, 'plugins/fstack/skills/humanize/SKILL.md', skill('humanize', 'argument-hint: "[audit | rewrite] <file>"\nmodel: opus[1m]\neffort: xhigh\n'));
  write(dir, 'plugins/fstack/skills/humanize/README.md', '# humanize\n');
  write(dir, 'plugins/pocket/.claude-plugin/plugin.json', JSON.stringify({ name: 'pocket' }));
  write(dir, 'plugins/pocket/README.md', '# pocket\n');
  // A skill of another plugin needs no README of its own.
  write(dir, 'plugins/pocket/skills/practice/SKILL.md', skill('practice'));
  write(dir, 'output-styles/plain.md', '---\nname: plain\n---\n');
  const visible = [
    '\u{1f50c} ON | \u{1f4c1} fstack | \u{1f33f} main', // plain emoji
    '\u{26a0}\u{fe0f} warning, \u{2714}\u{fe0f} done', // emoji presentation selector
    '\u{1f469}\u{200d}\u{1f4bb} and \u{1f468}\u{1f3fd}\u{200d}\u{1f527}', // joined emoji, with a skin tone
    '\u{1f3f3}\u{fe0f}\u{200d}\u{1f308}', // a joined flag
    '1\u{fe0f}\u{20e3} keycap',
    'Æblegrød, naïve café, “quotes” – and — dashes, ❯ ✔ ✓ →',
    'Run it from ~/dev/fstack, $HOME/.claude or /home/<user>/dev.',
  ].join('\n');
  write(dir, 'README.md', `# repo\n\n${visible}\n`);
  return dir;
}

const found = (dir) => checkRepo(dir).map((f) => [f.file, f.rule]);

test('a repo that keeps every rule passes, with emoji and other visible non-ASCII text', () => {
  assert.deepEqual(checkRepo(fixture()), []);
});

test('this checkout passes', () => {
  const failures = checkRepo(join(HERE, '..'));
  assert.deepEqual(failures.map(format), []);
});

// Add to the stack: plugins.

test('a plugin without a README fails', () => {
  const dir = fixture();
  rmSync(join(dir, 'plugins/pocket/README.md'));
  assert.deepEqual(found(dir), [['plugins/pocket/README.md', 'plugin-readme']]);
});

test('a plugin missing from marketplace.json fails', () => {
  const dir = fixture();
  write(dir, '.claude-plugin/marketplace.json', JSON.stringify({ plugins: [{ name: 'fstack', source: './plugins/fstack' }] }));
  const failures = checkRepo(dir);
  assert.deepEqual(failures.map((f) => [f.file, f.rule]), [['.claude-plugin/marketplace.json', 'marketplace-entry']]);
  assert.match(failures[0].message, /pocket has no entry/);
});

test('a marketplace entry whose source is no plugin folder fails', () => {
  const dir = fixture();
  const plugins = [{ name: 'fstack', source: './plugins/fstack' }, { name: 'pocket', source: './plugins/pocket' }, { name: 'gone', source: './plugins/gone' }];
  write(dir, '.claude-plugin/marketplace.json', JSON.stringify({ plugins }));
  const failures = checkRepo(dir);
  assert.deepEqual(failures.map((f) => [f.file, f.rule]), [['.claude-plugin/marketplace.json', 'marketplace-entry']]);
  assert.match(failures[0].message, /gone/);
});

test('a marketplace entry whose name is not its folder fails', () => {
  const dir = fixture();
  write(dir, '.claude-plugin/marketplace.json', JSON.stringify({ plugins: [{ name: 'fstack', source: './plugins/fstack' }, { name: 'pockets', source: './plugins/pocket' }] }));
  const failures = checkRepo(dir);
  assert.deepEqual(failures.map((f) => [f.file, f.rule]), [['.claude-plugin/marketplace.json', 'marketplace-entry'], ['.claude-plugin/marketplace.json', 'marketplace-entry']]);
  assert.match(failures[0].message, /named pockets, not pocket/);
  assert.match(failures[1].message, /pocket has no entry/);
});

test('a plugin without plugin.json fails', () => {
  const dir = fixture();
  rmSync(join(dir, 'plugins/pocket/.claude-plugin/plugin.json'));
  assert.deepEqual(found(dir), [['plugins/pocket/.claude-plugin/plugin.json', 'plugin-manifest']]);
});

test('a plugin.json whose name is not the folder fails', () => {
  const dir = fixture();
  write(dir, 'plugins/pocket/.claude-plugin/plugin.json', JSON.stringify({ name: 'pockets' }));
  assert.deepEqual(found(dir), [['plugins/pocket/.claude-plugin/plugin.json', 'plugin-manifest']]);
});

test('a plugin.json that is no JSON fails', () => {
  const dir = fixture();
  write(dir, 'plugins/pocket/.claude-plugin/plugin.json', '{ name: pocket');
  assert.deepEqual(found(dir), [['plugins/pocket/.claude-plugin/plugin.json', 'plugin-manifest']]);
});

// Add to the stack: skills, agents and output styles.

test('an fstack skill without a README fails', () => {
  const dir = fixture();
  rmSync(join(dir, 'plugins/fstack/skills/humanize/README.md'));
  assert.deepEqual(found(dir), [['plugins/fstack/skills/humanize/README.md', 'skill-files']]);
});

test('a skill folder without SKILL.md fails', () => {
  const dir = fixture();
  rmSync(join(dir, 'plugins/fstack/skills/humanize/SKILL.md'));
  assert.deepEqual(found(dir), [['plugins/fstack/skills/humanize/SKILL.md', 'skill-files']]);
});

test('an agent that its plugin README does not name fails', () => {
  const dir = fixture();
  write(dir, 'plugins/fstack/agents/writer.md', agent('writer'));
  const failures = checkRepo(dir);
  assert.deepEqual(failures.map((f) => [f.file, f.rule]), [['plugins/fstack/agents/writer.md', 'agent-named']]);
  assert.match(failures[0].message, /plugins\/fstack\/README\.md does not name fstack:writer/);
});

test('a file in output-styles that is no .md file fails', () => {
  const dir = fixture();
  write(dir, 'output-styles/plain.txt', 'plain\n');
  assert.deepEqual(found(dir), [['output-styles/plain.txt', 'output-style']]);
});

// Frontmatter.

test('an agent without frontmatter fails', () => {
  const dir = fixture();
  write(dir, 'plugins/fstack/agents/reader.md', 'You are a reader.\n');
  assert.deepEqual(found(dir), [['plugins/fstack/agents/reader.md', 'frontmatter']]);
});

test('an agent without a description fails', () => {
  const dir = fixture();
  write(dir, 'plugins/fstack/agents/reader.md', '---\nname: reader\nmodel: haiku\n---\n');
  const failures = checkRepo(dir);
  assert.deepEqual(failures.map((f) => [f.file, f.rule]), [['plugins/fstack/agents/reader.md', 'frontmatter']]);
  assert.match(failures[0].message, /description is missing/);
});

test('a skill without a name fails', () => {
  const dir = fixture();
  write(dir, 'plugins/pocket/skills/practice/SKILL.md', '---\ndescription: Does one thing.\n---\n');
  const failures = checkRepo(dir);
  assert.deepEqual(failures.map((f) => [f.file, f.rule]), [['plugins/pocket/skills/practice/SKILL.md', 'frontmatter']]);
  assert.match(failures[0].message, /name is missing/);
});

test('an agent whose name is not its file name fails', () => {
  const dir = fixture();
  write(dir, 'plugins/fstack/agents/reader.md', agent('looker'));
  assert.deepEqual(found(dir), [['plugins/fstack/agents/reader.md', 'frontmatter']]);
});

test('a field set twice fails', () => {
  const dir = fixture();
  write(dir, 'plugins/fstack/agents/reader.md', agent('reader', 'model: opus\n'));
  assert.deepEqual(found(dir), [['plugins/fstack/agents/reader.md', 'frontmatter']]);
});

test('an agent with an unknown model fails', () => {
  const dir = fixture();
  write(dir, 'plugins/fstack/agents/reader.md', agent('reader').replace('model: haiku', 'model: haiku-5'));
  const failures = checkRepo(dir);
  assert.deepEqual(failures.map((f) => [f.file, f.rule]), [['plugins/fstack/agents/reader.md', 'model']]);
  assert.match(failures[0].message, /"haiku-5" is unknown/);
});

test('a skill with an unknown model fails', () => {
  const dir = fixture();
  write(dir, 'plugins/pocket/skills/practice/SKILL.md', skill('practice', 'model: gpt-5\n'));
  assert.deepEqual(found(dir), [['plugins/pocket/skills/practice/SKILL.md', 'model']]);
});

test('an agent takes an alias, inherit or a full model ID', () => {
  for (const model of ['sonnet', 'opus', 'haiku', 'fable', 'inherit', 'claude-opus-5-5', 'claude-sonnet-4-6[1m]']) {
    const dir = fixture();
    write(dir, 'plugins/fstack/agents/reader.md', agent('reader').replace('model: haiku', `model: ${model}`));
    assert.deepEqual(found(dir), [], model);
  }
});

test('an agent with an unknown effort level fails', () => {
  const dir = fixture();
  write(dir, 'plugins/fstack/agents/reader.md', agent('reader').replace('effort: low', 'effort: ultra'));
  const failures = checkRepo(dir);
  assert.deepEqual(failures.map((f) => [f.file, f.rule]), [['plugins/fstack/agents/reader.md', 'effort']]);
  assert.match(failures[0].message, /"ultra" is unknown/);
});

test('a skill with an unknown effort level fails', () => {
  const dir = fixture();
  write(dir, 'plugins/pocket/skills/practice/SKILL.md', skill('practice', 'effort: huge\n'));
  assert.deepEqual(found(dir), [['plugins/pocket/skills/practice/SKILL.md', 'effort']]);
});

test('frontmatter reads quoted values and folded lines', () => {
  const parsed = frontmatter('---\nname: "reader"\ndescription: >\n  Reads\n  and reports.\ntools:\n  - Read\n---\nbody\n');
  assert.equal(parsed.fields.name, 'reader');
  assert.equal(parsed.fields.description, '> Reads and reports.');
  assert.deepEqual(parsed.duplicates, []);
  assert.equal(frontmatter('no frontmatter\n'), null);
});

// Home paths.

test('a home path of a real user fails, with its line', () => {
  const dir = fixture();
  write(dir, 'plugins/fstack/skills/humanize/README.md', `# humanize\n\nSee ${home('home', 'jane', 'dev', 'fstack')}.\n`);
  const failures = checkRepo(dir);
  assert.deepEqual(failures.map((f) => [f.file, f.rule]), [['plugins/fstack/skills/humanize/README.md', 'home-path']]);
  assert.match(failures[0].message, /line 3 holds the home path \/home\/jane/);
});

test('each form of a home path of a real user is found', () => {
  const texts = [
    home('home', 'jane', '.claude'),
    `"${home('Users', 'Jane', 'dev')}"`,
    ['C:', 'Users', 'jane', 'dev'].join('\\'),
    `"${['C:', 'Users', 'jane', 'dev'].join('\\\\')}"`,
    `~/.claude/projects/${['', 'home', 'jane', 'dev', 'fstack'].join('-')}/memory`,
  ];
  for (const text of texts) assert.equal(homePaths(text).length, 1, text);
});

test('a placeholder home path passes', () => {
  const texts = [home('home', 'user', 'dev'), home('home', 'test'), home('home', 'u', '.claude'), home('Users', 'you'), '/home/<user>', '~/dev', '$HOME/.claude', '$scratch/home/.config', 'C:\\Users\\username'];
  for (const text of texts) assert.deepEqual(homePaths(text), [], text);
});

// Invisible and bidirectional characters.

test('an invisible or bidirectional character fails, with its line and column', () => {
  const dir = fixture();
  write(dir, 'plugins/fstack/agents/reader.md', agent('reader') + 'Then\u{200b} report.\n');
  const failures = checkRepo(dir);
  assert.deepEqual(failures.map((f) => [f.file, f.rule]), [['plugins/fstack/agents/reader.md', 'invisible-char']]);
  assert.match(failures[0].message, /line 9, column 5 holds U\+200B ZERO WIDTH SPACE/);
});

test('each kind of invisible character is found', () => {
  const cases = {
    'right-to-left override': 'a\u{202e}b',
    'right-to-left isolate': 'a\u{2067}b',
    'left-to-right mark': 'a\u{200e}b',
    'byte order mark': '\u{feff}a',
    'word joiner': 'a\u{2060}b',
    'soft hyphen': 'a\u{ad}b',
    'tag character': 'a\u{e0041}b',
    'variation selector supplement': '\u{1f600}\u{e0100}',
    'variation selector 1': 'a\u{fe00}',
    'emoji selector after a letter': 'a\u{fe0f}',
    'joiner between letters': 'a\u{200d}b',
    'joiner at the end of an emoji': '\u{1f469}\u{200d} b',
    'hangul filler': 'a\u{3164}b',
  };
  for (const [what, text] of Object.entries(cases)) assert.equal(invisibleChars(text).length, 1, what);
});

test('a binary file is not read', () => {
  const dir = fixture();
  write(dir, 'image.bin', Buffer.from([0, 0xe2, 0x80, 0x8b, 0]));
  assert.deepEqual(found(dir), []);
});

test('an untracked file is checked, and an ignored file is not', () => {
  const dir = fixture();
  write(dir, '.gitignore', 'ignored/\n');
  write(dir, 'ignored/notes.md', home('home', 'jane'));
  assert.deepEqual(found(dir), []);
  write(dir, 'notes.md', home('home', 'jane'));
  assert.deepEqual(found(dir), [['notes.md', 'home-path']]);
});

test('a tracked file that is gone from disk is skipped', () => {
  const dir = fixture();
  execFileSync('git', ['add', '-A'], { cwd: dir });
  rmSync(join(dir, 'output-styles/plain.md'));
  assert.deepEqual(found(dir), []);
});

// The command.

test('the command exits 0 on a repo that keeps every rule', () => {
  const result = spawnSync(process.execPath, [SCRIPT, fixture()], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /every rule passes/);
});

test('the command exits 1, and names the file, the rule and its text', () => {
  const dir = fixture();
  rmSync(join(dir, 'plugins/pocket/README.md'));
  const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^plugins\/pocket\/README\.md: \[plugin-readme\] the plugin pocket has no README$/m);
  assert.ok(result.stderr.includes(`plugin-readme: ${RULES['plugin-readme']}`));
});

test('the command exits 2 outside a git repository', () => {
  const dir = mkdtempSync(join(scratch, 'plain-'));
  const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: scratch } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no git repository/);
});

// Fixes from the review.

test('the command checks the repo when it runs through a symlink', () => {
  const link = join(scratch, 'check-repo-link.mjs');
  symlinkSync(SCRIPT, link);
  const dir = fixture();
  rmSync(join(dir, 'plugins/pocket/README.md'));
  const result = spawnSync(process.execPath, [link, dir], { encoding: 'utf8' });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /\[plugin-readme\]/);
});

test('a subdivision flag passes, and a tag run outside one fails', () => {
  const england = '\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}';
  assert.deepEqual(invisibleChars(`flag ${england} end`), []);
  assert.equal(invisibleChars('\u{1f3f4}\u{e0067}\u{e0062} no cancel tag').length, 2);
  assert.equal(invisibleChars('a\u{e0067}\u{e007f}').length, 2);
  assert.equal(invisibleChars(`${england}\u{e0067}`).length, 1);
});

test('a placeholder name followed by a dot or a dash passes', () => {
  for (const text of [`${home('home', 'user')}.`, `${home('Users', 'you')}-`, `${['C:', 'Users', 'user'].join('\\')}.`]) {
    assert.deepEqual(homePaths(text), [], text);
  }
  assert.equal(homePaths(`${home('home', 'jane')}.`)[0].path, home('home', 'jane'));
});

test('the project folder form counts only at the start of a path segment', () => {
  assert.deepEqual(homePaths('run it with --home-dir-path set'), []);
  assert.deepEqual(homePaths('a-home-jane-dev word'), []);
  const folder = ['', 'home', 'jane', 'dev'].join('-');
  assert.equal(homePaths(`~/.claude/projects/${folder}/memory`).length, 1);
  assert.equal(homePaths(`${folder}/memory`).length, 1);
  assert.equal(homePaths(`see ${folder}`).length, 1);
});

test('an inline comment is no part of a frontmatter value', () => {
  const parsed = frontmatter('---\nname: reader # the file name\nmodel: "opus" # pinned\neffort: low #why\ndescription: a#b\n---\n');
  assert.equal(parsed.fields.name, 'reader');
  assert.equal(parsed.fields.model, 'opus');
  assert.equal(parsed.fields.effort, 'low');
  assert.equal(parsed.fields.description, 'a#b');
  const dir = fixture();
  write(dir, 'plugins/fstack/agents/reader.md', agent('reader').replace('model: haiku', 'model: opus # pinned'));
  assert.deepEqual(found(dir), []);
});

test('an agent whose name only begins a named agent fails', () => {
  const dir = fixture();
  write(dir, 'plugins/fstack/agents/read.md', agent('read'));
  assert.deepEqual(found(dir), [['plugins/fstack/agents/read.md', 'agent-named']]);
});

test('a skill takes default, and a model takes a provider ID with a date', () => {
  const dir = fixture();
  write(dir, 'plugins/pocket/skills/practice/SKILL.md', skill('practice', 'model: default\n'));
  write(dir, 'plugins/fstack/agents/reader.md', agent('reader').replace('model: haiku', 'model: claude-haiku-4-5@20251001'));
  assert.deepEqual(found(dir), []);
});

test('the system folders /Users/Shared and /home/linuxbrew pass', () => {
  assert.deepEqual(homePaths(`${home('Users', 'Shared', 'data')} and ${home('home', 'linuxbrew', '.linuxbrew', 'bin')}`), []);
});

test('the command writes every failure line through a pipe', () => {
  const dir = fixture();
  const lines = 3000;
  write(dir, 'many.md', 'a\u{200b}b\n'.repeat(lines));
  const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(result.status, 1);
  assert.equal(result.stderr.split('\n').filter((line) => line.startsWith('many.md: [invisible-char]')).length, lines);
});

test('the command exits 2 when git cannot run', () => {
  const empty = mkdtempSync(join(scratch, 'no-git-'));
  const result = spawnSync(process.execPath, [SCRIPT, fixture()], { encoding: 'utf8', env: { ...process.env, PATH: empty } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /git could not run: /);
  assert.doesNotMatch(result.stderr, /TypeError/);
});
