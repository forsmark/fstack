import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { armText, contextProblem, CUTS, installedPaths, makeArms, memoryFiles, scenariosFor } from './arms.mjs';
import { RULES } from './grade.mjs';
import { SCENARIOS } from '../scenarios/index.mjs';

const GLOBAL = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'global', 'CLAUDE.md'), 'utf8');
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
  assert.deepEqual(scenariosFor('verifier', SCENARIOS).map((s) => s.id), ['verifier-feature', 'pocket-retention']);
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
