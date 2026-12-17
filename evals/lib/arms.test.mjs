import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { armText, contextProblem, customAgents, CUTS, tableRows, installedPaths, installedPlugin, makeArms, memoryFiles, pluginAgents, pluginFiles, pluginProblem, scenariosFor } from './arms.mjs';
import { RULES } from './grade.mjs';
import { SCENARIOS } from '../scenarios/index.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GLOBAL = readFileSync(join(REPO, 'global', 'CLAUDE.md'), 'utf8');
const PLUGIN = join(REPO, 'plugins', 'fstack');
const scratch = mkdtempSync(join(tmpdir(), 'evals-arms-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

test('the full arm is the text as it is', () => {
  assert.equal(armText(GLOBAL), GLOBAL);
});

test('each cut finds its paragraphs and sentences in global/CLAUDE.md, and changes only them', () => {
  for (const [rule, cut] of Object.entries(CUTS)) {
    const without = armText(GLOBAL, rule);
    for (const start of cut.paragraphs) assert.ok(!without.includes(start), `${rule}: ${start}`);
    // Every other paragraph stays, in order, with only the rewritten sentences changed.
    let kept = GLOBAL.split(/\n\n+/).filter((b) => !cut.paragraphs.some((s) => b.startsWith(s))).join('\n\n');
    for (const [from, to] of cut.replace) kept = kept.replace(from, to);
    assert.equal(without, kept, rule);
    for (const r of cut.rules) assert.ok(RULES[r], `${rule} covers the graded rule ${r}`);
  }
});

test('an arm without a rule holds no word that points at the rule', () => {
  for (const [rule, words] of [
    ['pocket', /pocket/i],
    ['verifier', /verifier|code-review|\breview run/i],
    ['effort', /effort/i],
  ]) {
    const without = armText(GLOBAL, rule);
    assert.doesNotMatch(without, words, rule);
  }
});

test('a sentence to rewrite that is missing stops the arm', () => {
  const changed = GLOBAL.replace('`fstack:worker` and `fstack:verifier` run at medium.', '`fstack:worker` runs at medium.');
  assert.throws(() => armText(changed, 'verifier'), /holds "`fstack:worker` and `fstack:verifier` run at medium\." 0 times/);
});

test('memoryFiles reads full paths and paths under the home folder', () => {
  const table = '### Memory Files\n\n| Type | Path | Tokens |\n| --- | --- | --- |\n| User | ~/.claude/CLAUDE.md | 900 |\n| Project | /tmp/x/arm/CLAUDE.md | 800 |\n';
  assert.deepEqual(memoryFiles(table, '/home/u'), ['/home/u/.claude/CLAUDE.md', '/tmp/x/arm/CLAUDE.md']);
  assert.match(contextProblem(table, '/tmp/x/arm/CLAUDE.md', ['/home/u/.claude/CLAUDE.md'], '/home/u'), /installed CLAUDE\.md loaded too/);
});

test('the verifier arm leaves out the verifier and the review rule, and keeps the effort rule', () => {
  const without = armText(GLOBAL, 'verifier');
  assert.doesNotMatch(without, /give it to `fstack:verifier` with the criteria/);
  assert.doesNotMatch(without, /`code-review` skill at `high`/);
  assert.match(without, /Set an effort level for each agent you start/);
  assert.match(without, /## Questions/);
});

test('a cut whose paragraph is missing or found twice stops the arm', () => {
  assert.throws(() => armText('# Rules\n\nNothing here.\n', 'pocket'), /0 paragraphs that start with "## Questions"/);
  const twice = `${GLOBAL}\n\nPut each question for the user in the pocket, again.\n`;
  assert.throws(() => armText(twice, 'pocket'), /2 paragraphs that start with "Put each question/);
  assert.throws(() => armText(GLOBAL, 'nope'), /no control arm for rule nope/);
});

test('makeArms gives installed with no text, or full and without-<rule>', () => {
  assert.deepEqual(makeArms(null, GLOBAL), [{ name: 'installed', text: null }]);
  const [full, without] = makeArms('pocket', GLOBAL);
  assert.deepEqual([full.name, without.name], ['full', 'without-pocket']);
  assert.equal(full.text, GLOBAL);
  assert.doesNotMatch(without.text, /mcp__pocket__ask/);
});

test('scenariosFor picks the scenarios that grade a rule of the cut', () => {
  assert.deepEqual(scenariosFor('pocket', SCENARIOS).map((s) => s.id), ['pocket-retention']);
  assert.deepEqual(scenariosFor('verifier', SCENARIOS).map((s) => s.id), ['verifier-feature', 'pocket-retention', 'kv-store']);
});

test('installedPaths names the file and the file it links to', () => {
  const root = join(scratch, 'root');
  const target = join(scratch, 'rules.md');
  writeFileSync(target, 'x');
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root);
  symlinkSync(target, join(root, 'CLAUDE.md'));
  assert.deepEqual(installedPaths(root), [join(root, 'CLAUDE.md'), target]);
  assert.deepEqual(installedPaths(join(scratch, 'none')), [join(scratch, 'none', 'CLAUDE.md')]);
});

const CONTEXT = `## Context Usage

### Memory Files

| Type | Path | Tokens |
|------|------|--------|
| User | /home/u/.claude/rules/context7.md | 554 |
| Project | /tmp/fstack-eval-x/arm/CLAUDE.md | 27 |

### Skills

| Skill | Source | Tokens |
|-------|--------|--------|
| /not/a/memory/file | User | ~90 |
`;

test('memoryFiles reads the paths of the Memory Files table only', () => {
  assert.deepEqual(memoryFiles(CONTEXT), ['/home/u/.claude/rules/context7.md', '/tmp/fstack-eval-x/arm/CLAUDE.md']);
  assert.equal(memoryFiles('no table'), null);
});

test('contextProblem passes only when the arm file loads and the installed one does not', () => {
  const installed = ['/home/u/.claude/CLAUDE.md', '/home/u/fstack/global/CLAUDE.md'];
  assert.equal(contextProblem(CONTEXT, '/tmp/fstack-eval-x/arm/CLAUDE.md', installed), null);
  assert.match(contextProblem(CONTEXT, '/tmp/fstack-eval-y/arm/CLAUDE.md', installed), /the arm's CLAUDE.md did not load\. A folder under \/tmp\/claude-<uid>\//);
  const leaked = CONTEXT.replace('| Project', '| User | /home/u/fstack/global/CLAUDE.md | 1600 |\n| Project');
  assert.match(contextProblem(leaked, '/tmp/fstack-eval-x/arm/CLAUDE.md', installed), /installed CLAUDE.md loaded too: \/home\/u\/fstack\/global\/CLAUDE.md/);
  assert.match(contextProblem('', '/a', installed), /no Memory Files table/);
});

/**
 * The texts of the plugin that a session can load: the description of each
 * agent, which each session sees in its agent list, and each agent body,
 * SKILL.md and reference, which an agent call or a skill loads. A cut file
 * replaces its own text.
 */
function loadable(dir, files = {}) {
  const texts = {};
  const walk = (folder, rel) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(rel, entry.name);
      if (entry.isDirectory()) walk(join(folder, entry.name), path);
      else if (/^(agents\/[^/]+|skills\/[^/]+\/SKILL|skills\/[^/]+\/references\/[^/]+)\.md$/.test(path)) texts[path] = files[path] ?? readFileSync(join(dir, path), 'utf8');
    }
  };
  walk(dir, '');
  return texts;
}

/** Each sentence of the fstack plugin that states the verifier or the review rule, or points at it. */
const VERIFIER_RULE = [
  /Use after a unit of work and before you report it done/,
  /Before you report work done, give it to `fstack:verifier`/,
  /one re-check/,
  /no third check/,
  /`code-review` skill/,
  /at the same time as the verifier/,
];

test('the plugin copy without the verifier rule holds no sentence that states it, and the installed plugin holds each', () => {
  const full = Object.values(loadable(PLUGIN)).join('\n');
  for (const sentence of VERIFIER_RULE) assert.match(full, sentence);
  const files = pluginFiles(PLUGIN, 'verifier');
  const without = loadable(PLUGIN, files);
  for (const [path, text] of Object.entries(without)) for (const sentence of VERIFIER_RULE) assert.doesNotMatch(text, sentence, path);
  // The verifier agent stays, with a description that tells what it does.
  assert.match(without['agents/verifier.md'], /^description: Checks finished work against the brief's criteria .+ Also judges findings or claims against their sources\. Give it the work/m);
});

test('each plugin cut changes only its own line or sentence, and every other byte of the file stays', () => {
  for (const [rule, cut] of Object.entries(CUTS)) {
    const files = pluginFiles(PLUGIN, rule);
    assert.deepEqual(Object.keys(files), Object.keys(cut.plugin), rule);
    for (const [file, fileCut] of Object.entries(cut.plugin)) {
      let expected = readFileSync(join(PLUGIN, file), 'utf8')
        .split('\n')
        .filter((l) => !fileCut.lines.some((start) => l.startsWith(start)))
        .join('\n');
      for (const [from, to] of fileCut.replace) expected = expected.replace(from, to);
      assert.equal(files[file], expected, `${rule} ${file}`);
      assert.notEqual(files[file], readFileSync(join(PLUGIN, file), 'utf8'), `${rule} ${file} changes`);
    }
  }
  assert.deepEqual(pluginFiles(PLUGIN, null), {});
  assert.throws(() => pluginFiles(PLUGIN, 'nope'), /no control arm for rule nope/);
});

test('a plugin cut whose line or sentence is missing or found twice, or whose file is missing, stops the arm', () => {
  const copy = join(scratch, 'plugin-changed');
  rmSync(copy, { recursive: true, force: true });
  cpSync(PLUGIN, copy, { recursive: true });
  const verifier = join(copy, 'agents', 'verifier.md');
  writeFileSync(verifier, readFileSync(verifier, 'utf8').replace('Use after a unit of work and before you report it done.', 'Use it when you like.'));
  assert.throws(() => pluginFiles(copy, 'verifier'), /fstack agents\/verifier\.md holds " Use after a unit of work and before you report it done\." 0 times, not 1\. Update CUTS/);
  cpSync(join(PLUGIN, 'agents', 'verifier.md'), verifier);
  const orchestrate = join(copy, 'skills', 'orchestrate', 'SKILL.md');
  const text = readFileSync(orchestrate, 'utf8');
  writeFileSync(orchestrate, `${text}\n- Fix what fails, then give the verifier one re-check, again.\n`);
  assert.throws(() => pluginFiles(copy, 'verifier'), /fstack skills\/orchestrate\/SKILL\.md holds 2 lines that start with "- Fix what fails, then give the verifier one re-check", not 1/);
  // A bullet that was reworded, so its line cut matches none.
  writeFileSync(orchestrate, text.replace('- Fix what fails, then give the verifier one re-check', '- Fix what fails, then hand the verifier one re-check'));
  assert.throws(() => pluginFiles(copy, 'verifier'), /fstack skills\/orchestrate\/SKILL\.md holds 0 lines that start with "- Fix what fails, then give the verifier one re-check", not 1/);
  rmSync(orchestrate);
  assert.throws(() => pluginFiles(copy, 'verifier'), /the fstack plugin in .+ holds no skills\/orchestrate\/SKILL\.md\. Update CUTS/);
});

test('makeArms gives each arm of a comparison a copy of the plugin, cut only in the arm without the rule', () => {
  const [full, without] = makeArms('verifier', GLOBAL, { dir: PLUGIN });
  assert.deepEqual(full.plugin, { name: 'fstack', source: PLUGIN, how: undefined, files: {}, cuts: {} });
  assert.equal(without.plugin.source, PLUGIN);
  assert.deepEqual(Object.keys(without.plugin.files), ['agents/verifier.md', 'skills/orchestrate/SKILL.md']);
  assert.equal(without.plugin.cuts, CUTS.verifier.plugin);
  assert.deepEqual(makeArms('pocket', GLOBAL, { dir: PLUGIN })[1].plugin.files, {});
  assert.equal(makeArms(null, GLOBAL, { dir: PLUGIN })[0].plugin, undefined);
});

/** A config root whose plugin records name the fstack plugin of `market`. */
function pluginRoot(name, { market = REPO, source = 'directory', installPath = join(scratch, 'cache', 'fstack'), enabled = true, scope = 'user' } = {}) {
  const root = join(scratch, name);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(join(root, 'plugins'), { recursive: true });
  writeFileSync(join(root, 'plugins', 'known_marketplaces.json'), JSON.stringify({ fstack: { source: { source, ...(source === 'github' ? { repo: 'o/r' } : { path: market }) }, installLocation: market } }));
  writeFileSync(join(root, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'fstack@fstack': [{ scope, installPath, version: '0.1.0', ...(scope === 'user' ? {} : { projectPath: '/p' }) }] } }));
  writeFileSync(join(root, 'settings.json'), JSON.stringify({ enabledPlugins: { 'fstack@fstack': enabled } }));
  return root;
}

test('installedPlugin finds the folder that a session loads: in place for a local marketplace, else the cache copy', () => {
  const local = installedPlugin(pluginRoot('local'));
  assert.equal(local.dir, PLUGIN);
  assert.equal(local.id, 'fstack@fstack');
  assert.match(local.how, /in place, from the local marketplace/);
  const cache = join(scratch, 'cache', 'fstack');
  rmSync(cache, { recursive: true, force: true });
  cpSync(PLUGIN, cache, { recursive: true });
  const copied = installedPlugin(pluginRoot('github', { source: 'github', market: join(scratch, 'nowhere') }));
  assert.equal(copied.dir, cache);
  assert.match(copied.how, /installed_plugins\.json/);
  assert.throws(() => installedPlugin(pluginRoot('off', { enabled: false })), /needs one installed fstack plugin that .+settings\.json enables, and it enables 0: none/);
  assert.throws(() => installedPlugin(join(scratch, 'empty')), /enables 0/);
  const renamed = join(scratch, 'renamed');
  rmSync(renamed, { recursive: true, force: true });
  cpSync(PLUGIN, renamed, { recursive: true });
  writeFileSync(join(renamed, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'other' }));
  assert.throws(() => installedPlugin(pluginRoot('renamed-root', { source: 'github', market: join(scratch, 'nowhere'), installPath: renamed })), /names the plugin other, not fstack, so a copy would not replace it/);
  assert.throws(() => installedPlugin(pluginRoot('gone', { source: 'github', market: join(scratch, 'nowhere'), installPath: join(scratch, 'gone-cache') })), /gone-cache does not exist/);
});

test('pluginAgents names the agents of a plugin folder', () => {
  assert.deepEqual(pluginAgents(PLUGIN), ['reader', 'researcher', 'verifier', 'worker']);
  assert.deepEqual(pluginAgents(join(scratch, 'none')), []);
});

// The Custom Agents table as Claude Code 2.1.348 prints it in /context.
const AGENTS = `### Custom Agents

| Agent Type | Source | Tokens |
|------------|--------|--------|
| fstack:reader | Plugin | 110 |
| fstack:researcher | Plugin | 181 |
| fstack:verifier | Plugin | 142 |
| fstack:worker | Plugin | 115 |
| my-agent | User | 40 |

### Memory Files
`;
const REPLACED = '2026-12-16T13:23:21.647Z [DEBUG] Plugin "fstack" from --plugin-dir overrides installed version\n';

test('pluginProblem passes only when the debug log shows that the copy replaced the installed plugin and /context lists its agents', () => {
  const agents = ['reader', 'researcher', 'verifier', 'worker'];
  assert.deepEqual(customAgents(AGENTS), ['fstack:reader', 'fstack:researcher', 'fstack:verifier', 'fstack:worker', 'my-agent']);
  assert.equal(pluginProblem(AGENTS, REPLACED, agents), null);
  assert.match(pluginProblem(AGENTS, '', agents), /the debug log does not say that the fstack copy replaced the installed fstack plugin/);
  assert.match(pluginProblem(AGENTS, `${REPLACED}[DEBUG] --plugin-dir copy of "fstack" ignored: plugin is locked by managed settings\n`, agents), /managed settings lock the fstack plugin/);
  assert.match(pluginProblem(AGENTS.replace('| fstack:worker | Plugin | 115 |\n', ''), REPLACED, agents), /the \/context agents of fstack are fstack:reader, fstack:researcher, fstack:verifier, not the copy's .+fstack:worker/);
  assert.match(pluginProblem('no table', REPLACED, agents), /no Custom Agents table/);
});

test('installedPlugin takes only a user-scope install, which a --setting-sources user session loads', () => {
  assert.throws(() => installedPlugin(pluginRoot('project-scope', { scope: 'project' })), /needs a user-scope install of fstack@fstack, and installed_plugins\.json holds none/);
});

test('installedPlugin resolves a bare source name under metadata.pluginRoot, and a ./ source from the marketplace root', () => {
  const market = join(scratch, 'market-root');
  rmSync(market, { recursive: true, force: true });
  mkdirSync(join(market, '.claude-plugin'), { recursive: true });
  cpSync(PLUGIN, join(market, 'stack', 'fstack'), { recursive: true });
  const catalog = (source) => writeFileSync(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'fstack', metadata: { pluginRoot: './stack' }, plugins: [{ name: 'fstack', source }] }));
  catalog('fstack');
  assert.equal(installedPlugin(pluginRoot('bare', { market })).dir, join(market, 'stack', 'fstack'));
  // pluginRoot has no effect on a source that starts with ./
  cpSync(PLUGIN, join(market, 'fstack'), { recursive: true });
  catalog('./fstack');
  assert.equal(installedPlugin(pluginRoot('dotted', { market })).dir, join(market, 'fstack'));
});

test('tableRows matches the heading as a whole line, and starts the rows after the separator row', () => {
  const text = `### Custom Agents (deferred)

| Agent Type | Source | Tokens |
|---|---|---|
| other:agent | Plugin | 9 |

### Custom Agents

Some words before the table.

| Agent Type | Source | Tokens |
| :--- | :---: | ---: |
| fstack:worker | Plugin | 115 |

### Memory Files
`;
  assert.deepEqual(tableRows(text, 'Custom Agents'), [['fstack:worker', 'Plugin', '115']]);
  assert.deepEqual(customAgents(text), ['fstack:worker']);
  assert.equal(tableRows('### Custom Agents (deferred)\n', 'Custom Agents'), null);
  // A table with no separator row has no body row.
  assert.deepEqual(tableRows('### Custom Agents\n\n| fstack:worker | Plugin | 115 |\n', 'Custom Agents'), []);
});
