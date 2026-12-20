import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { armText, contextProblem, customAgents, CUTS, tableRows, installedPaths, installedPlugin, installedPlugins, makeArms, memoryFiles, pluginAgents, pluginFiles, pluginParts, pluginProblem, PLUGINS, pluginSkills, scenariosFor } from './arms.mjs';
import { RULES } from './grade.mjs';
import { SCENARIOS } from '../scenarios/index.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GLOBAL = readFileSync(join(REPO, 'global', 'CLAUDE.md'), 'utf8');
const PLUGIN = join(REPO, 'plugins', 'fstack');
const source = (name) => join(REPO, 'plugins', name);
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
 * SKILL.md and reference, which an agent call or a skill loads, and each
 * hooks module, whose tools each session sees. A cut file replaces its own
 * text.
 */
function loadable(dir, files = {}) {
  const texts = {};
  const walk = (folder, rel) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(rel, entry.name);
      if (entry.isDirectory()) walk(join(folder, entry.name), path);
      else if (/^(agents\/[^/]+|skills\/[^/]+\/SKILL|skills\/[^/]+\/references\/[^/]+)\.md$|^hooks\/[^/.]+\.tsx?$/.test(path)) texts[path] = files[path] ?? readFileSync(join(dir, path), 'utf8');
    }
  };
  walk(dir, '');
  return texts;
}

/**
 * Each sentence of a plugin that states the verifier or the review rule, or
 * points at it, by plugin: in fstack, the agent's description and step 7 of
 * the orchestrate skill; in backlog, the verifier of the review before the
 * merge; in spec-checks, the apply reference's sentences on when a verifier
 * or a review runs.
 */
const VERIFIER_RULE = {
  fstack: [
    /Use after a unit of work and before you report it done/,
    /Before you report work done, give it to `fstack:verifier`/,
    /one re-check/,
    /no third check/,
    /`code-review` skill/,
    /at the same time as the verifier/,
  ],
  backlog: [/the verifier of that review/],
  'spec-checks': [
    /The verifier sees the tests go red/,
    /red step has no witness/,
    /A verifier that did not write the tests/,
    /code review runs beside the verifier/,
    /gives no work to a verifier/,
    /gives the verifier the work once/,
    /Done when the verifier saw/,
  ],
};

/** Each sentence of the pocket plugin that states the pocket rule: pocket a question, and go on. */
const POCKET_RULE = [/When to use it/, /so you can continue/, /your default/, /The decision belongs to the user and can wait/, /State what you do in the meantime and continue/, /Decide yourself what you can decide/, /Ask in the chat instead only when/];

test('each plugin copy without the verifier rule holds no sentence that states it, and the installed plugin holds each', () => {
  for (const [name, sentences] of Object.entries(VERIFIER_RULE)) {
    const full = Object.values(loadable(source(name))).join('\n');
    for (const sentence of sentences) assert.match(full, sentence, `${name}: ${sentence}`);
    const without = loadable(source(name), pluginFiles(source(name), 'verifier', name));
    for (const [path, text] of Object.entries(without)) for (const sentence of sentences) assert.doesNotMatch(text, sentence, `${name} ${path}`);
  }
  const fstack = loadable(PLUGIN, pluginFiles(PLUGIN, 'verifier', 'fstack'));
  // The verifier agent stays, with a description that tells what it does.
  assert.match(fstack['agents/verifier.md'], /^description: Checks finished work against the brief's criteria .+ Also judges findings or claims against their sources\. Give it the work/m);
  // The apply reference keeps how to brief a verifier: the criteria, the break list and the break steps.
  const apply = loadable(source('spec-checks'), pluginFiles(source('spec-checks'), 'verifier', 'spec-checks'))['skills/practice/references/apply.md'];
  assert.match(apply, /## What a verifier gets\n\nThe session that gives the work to a verifier, such as the `fstack:verifier` agent, commits the work first and gives the verifier:/);
  for (const kept of [/\*\*The criteria\*\*/, /\*\*The break list\*\*/, /the verifier checks out the commit that froze its test/, /Then the verifier changes the code at the branch/]) assert.match(apply, kept);
  // No paragraph cut leaves two blank lines behind.
  assert.doesNotMatch(apply, /\n\n\n/);
});

test('the pocket copy without the pocket rule keeps the ask tool and how to write a question, and holds no sentence of the rule', () => {
  const full = Object.values(loadable(source('pocket'))).join('\n');
  for (const sentence of POCKET_RULE) assert.match(full, sentence);
  const without = loadable(source('pocket'), pluginFiles(source('pocket'), 'pocket', 'pocket'));
  for (const [path, text] of Object.entries(without)) for (const sentence of POCKET_RULE) assert.doesNotMatch(text, sentence, path);
  const register = without['hooks/register.tsx'];
  // The description starts with what the tool does, and goes on with its rules for a question.
  assert.match(register, /const ASK_DESCRIPTION = `Puts a question for the user in the pocket and returns at once\. The user sees the count/);
  assert.match(register, /with a note from the pocket plugin that holds the question record\.\n\nRules:\n- Write the question so the user can answer it cold/);
  assert.match(register, /name: 'ask',\n\s+description: ASK_DESCRIPTION/);
  // No other plugin's copy changes in the pocket arm, and no pocket text changes in the other arms.
  for (const name of ['fstack', 'backlog', 'spec-checks']) assert.deepEqual(pluginFiles(source(name), 'pocket', name), {}, name);
  for (const rule of ['verifier', 'effort']) assert.deepEqual(pluginFiles(source('pocket'), rule, 'pocket'), {}, rule);
});

/**
 * Each sentence of fstack that tells Claude to set or pass an effort level
 * for an agent: pass it on the Agent call, high for a whole task of a batch,
 * the cap at `high`, change or raise it, keep the reader at low, set it with
 * a model, the effort of each workflow phase, the words that make effort a
 * choice of each piece, and
 * the guide in references/effort.md to the level that fits a kind of work.
 */
const EFFORT_RULE = [
  /each agent's model and effort/,
  /sets the agent and the effort of each piece/,
  /Pick the agent and its effort/,
  /high, passed on the Agent call/,
  /For any other agent, pass `effort` on the Agent call/,
  /Change its effort before you change its model/,
  /raise the effort before you add instructions/,
  /Keep the reader at low/,
  /Raise an agent above `high`/,
  /a model and an effort level/,
  /Set `effort` wherever you set a model/,
  /which agent, and the effort/,
  /Set the agent's effort level instead/,
  /\| Level \| Use it for \|/,
  /The guide in the table above does not set its level/,
  /`medium` for a well-specified agentic task/,
  /`low` for short tool tasks/,
  /`high` for knowledge work and strict instruction following/,
];

/**
 * Each line of the plugin copies without the effort rule that names effort,
 * and each line of their Markdown files that names a level or the Agent call,
 * by file, by its first words. Each describes a level as a fact: what a level
 * is, the level that an fstack agent's definition sets, a model's default
 * level, that a fork ignores the parameter, how Claude Code picks a level, and
 * a uniform fan-out. Or it uses the word for something else, such as a high
 * reproduction rate, the model of the Agent call, or the level of the code
 * review, which is the verifier arm's rule.
 */
const EFFORT_KEPT = {
  'fstack agents/reader.md': ['description: Read-only lookup on Haiku 5.5 at low effort.', 'effort: low'],
  'fstack agents/researcher.md': ['description: Researches one open question on Opus at xhigh effort', 'effort: xhigh', '1. The answer, in a few lines, with your confidence'],
  'fstack agents/verifier.md': ["description: Checks finished work against the brief's criteria on Opus at medium effort", 'effort: medium'],
  'fstack agents/worker.md': ['description: Does one scoped task end to end on Opus at medium effort', 'effort: medium'],
  'fstack skills/diagnose/SKILL.md': ['This phase is the skill.', '- [ ] **Deterministic**', '- [ ] The failure repeats across runs.'],
  'fstack skills/orchestrate/SKILL.md': [
    '| Fork | The piece needs this conversation',
    '| Role | Agent | Model | Effort |',
    '| A lookup, a search, or one path of a parallel read | `fstack:reader` | Haiku 5.5 | low |',
    '| One open question that needs many sources and judgement',
    '| One scoped task, such as a change with its tests | `fstack:worker` | Opus | medium |',
    '| One whole task of a batch, such as a backlog task that carries an OpenSpec change | `fstack:worker` | Opus | medium |',
    '| A check of finished work, or a verdict on findings | `fstack:verifier` | Opus | medium |',
    'The fstack agents set their own model and effort.',
    '- Haiku 5.5 costs five times more per token',
    '- The researcher runs on Opus at `xhigh`',
    '- When one narrow read needs judgement',
    "- An agent with no model runs on the session's model. [references/effort.md]",
    '- An agent at low effort skips searches and checks more often. Give it a checklist.',
    '- Keep each fan-out uniform: the same agent, model, effort and tools.',
    '- For a larger change, such as a new feature or a change across several modules, also run the `code-review` skill at `high`',
  ],
  'fstack skills/orchestrate/references/briefs.md': ['- Always set the budget. The researcher runs at `xhigh`', '- Start a fan-out of researchers only when the user asks for it. Each one runs on Opus at `xhigh`.'],
  'fstack skills/orchestrate/references/effort.md': [
    '# Effort',
    'Effort sets how many tokens a model spends on a reply',
    '`fstack:researcher` runs at `xhigh` by default, also for a short question.',
    'At a lower level a model makes fewer tool calls',
    '| Opus 5.5 | `medium` |',
    '| Sonnet 5.5 | `high` | |',
    '| Haiku 5.5 | `medium` | In a long agent prompt at `low`',
    '| Fable 5.2 | `high` | Most of the gain is already at `high`. |',
    '1. `CLAUDE_CODE_EFFORT_LEVEL`',
    '2. The `effort` parameter of the Agent call.',
    "3. The `effort` field of the agent's definition.",
    '5. `CLAUDE_CODE_SUBAGENT_EFFORT`',
    "6. The session's level, from `/effort` or `--effort`.",
    "A fork runs at the session's level and ignores the `effort` parameter.",
  ],
  'fstack skills/orchestrate/references/workflows.md': ['- **Uniform fan-outs.** The agents of one phase use the same agent, model, effort'],
  'fstack skills/writing-for-agents/SKILL.md': ['- Apply the no-op test to effort words too.', '- "fast, deterministic, low-overhead" becomes *tight*'],
};

test('each plugin copy without the effort rule holds no sentence that tells Claude to set or pass effort, and keeps each fact on a level', () => {
  const full = Object.values(loadable(PLUGIN)).join('\n');
  for (const sentence of EFFORT_RULE) assert.match(full, sentence);
  const named = {};
  for (const name of Object.keys(PLUGINS)) {
    const without = loadable(source(name), pluginFiles(source(name), 'effort', name));
    for (const [path, text] of Object.entries(without)) {
      for (const sentence of EFFORT_RULE) assert.doesNotMatch(text, sentence, `${name} ${path}`);
      // A level word also fills code, such as Math.max, so only the Markdown files are read for it.
      const namesEffort = (l) => /effort/i.test(l) || (path.endsWith('.md') && /\b(low|medium|high|xhigh|max)\b|Agent call/.test(l));
      const lines = text.split('\n').filter(namesEffort);
      if (lines.length) named[`${name} ${path}`] = lines;
    }
  }
  // Every line left that names effort, a level or the Agent call is a kept fact, so a new sentence of the rule in a plugin fails here.
  assert.deepEqual(Object.keys(named).sort(), Object.keys(EFFORT_KEPT).sort());
  for (const [file, lines] of Object.entries(named)) {
    const kept = EFFORT_KEPT[file];
    assert.equal(lines.length, kept.length, `${file}: ${lines.join(' | ')}`);
    for (const line of lines) assert.ok(kept.some((start) => line.startsWith(start)), `${file} keeps a line that is not a fact on a level: ${line}`);
  }
  const fstack = loadable(PLUGIN, pluginFiles(PLUGIN, 'effort', 'fstack'));
  // Step 4 keeps the agent table, with the level that the worker's own definition sets for a whole task.
  assert.match(fstack['skills/orchestrate/SKILL.md'], /^## 4\. Pick the agent\n/m);
  assert.match(fstack['skills/orchestrate/SKILL.md'], /\| One whole task of a batch, such as a backlog task that carries an OpenSpec change \| `fstack:worker` \| Opus \| medium \|/);
  assert.match(fstack['skills/orchestrate/SKILL.md'], /^Done when each agent has an agent type and a model\.$/m);
  // The other plugins state no effort rule, so the effort arm leaves them as they are.
  for (const name of ['pocket', 'backlog', 'spec-checks']) assert.deepEqual(pluginFiles(source(name), 'effort', name), {}, name);
});

/**
 * The text that a plugin cut must leave, computed another way than
 * pluginFiles does: split the source at its blank lines, drop each cut line
 * from its paragraph, drop a paragraph that held only cut lines with its
 * blank line, then make each replacement. The newline that ends the file
 * stays out of the split, so a last paragraph that goes leaves it.
 */
function expectedCut(text, { lines, replace }) {
  const end = text.endsWith('\n') ? '\n' : '';
  const kept = [];
  for (const block of text.slice(0, text.length - end.length).split('\n\n')) {
    const left = block.split('\n').filter((l) => !lines.some((start) => l.startsWith(start)));
    if (block !== '' && left.length === 0) continue;
    kept.push(left.join('\n'));
  }
  let out = kept.join('\n\n') + end;
  for (const [from, to] of replace) {
    const parts = out.split(from);
    assert.equal(parts.length, 2, `"${from}" is found once`);
    out = parts.join(to);
  }
  return out;
}

test('each cut file of each arm is its source without the cut lines and their paragraph blank lines, with the replacements made, and no other change', () => {
  let files = 0;
  for (const [rule, cut] of Object.entries(CUTS)) {
    for (const [name, fileCuts] of Object.entries(cut.plugins)) {
      const out = pluginFiles(source(name), rule, name);
      for (const [file, fileCut] of Object.entries(fileCuts)) {
        const text = readFileSync(join(source(name), file), 'utf8');
        assert.deepEqual(out[file].split('\n'), expectedCut(text, fileCut).split('\n'), `${rule} ${name} ${file}`);
        files += 1;
      }
    }
  }
  // pocket 1, verifier 4, effort 4.
  assert.equal(files, 9);
});

test('the guard of the cut files fails on a cut that also drops an unrelated line', () => {
  const fileCut = CUTS.verifier.plugins.fstack['skills/orchestrate/SKILL.md'];
  const text = readFileSync(join(PLUGIN, 'skills', 'orchestrate', 'SKILL.md'), 'utf8');
  const out = pluginFiles(PLUGIN, 'verifier', 'fstack')['skills/orchestrate/SKILL.md'].split('\n');
  assert.deepEqual(out, expectedCut(text, fileCut).split('\n'));
  // The first cut line of the source is at the same index as the line after the cut in the output, since no line before it goes.
  // A cut that took that line too drops a line that it does not name.
  const first = text.split('\n').findIndex((l) => l.startsWith(fileCut.lines[0]));
  assert.ok(first > 0 && out[first] !== undefined && !fileCut.lines.some((s) => out[first].startsWith(s)));
  const dropped = out.filter((_, i) => i !== first);
  assert.notDeepEqual(dropped, expectedCut(text, fileCut).split('\n'));
});

test('each plugin cut changes its file, removes each line it names, and leaves no two blank lines where the source had none', () => {
  for (const [rule, cut] of Object.entries(CUTS)) {
    for (const name of Object.keys(cut.plugins)) assert.ok(PLUGINS[name], `${rule}: ${name} is in PLUGINS`);
    for (const name of Object.keys(PLUGINS)) {
      const files = pluginFiles(source(name), rule, name);
      const cuts = cut.plugins[name] ?? {};
      assert.deepEqual(Object.keys(files), Object.keys(cuts), `${rule} ${name}`);
      for (const [file, fileCut] of Object.entries(cuts)) {
        const text = readFileSync(join(source(name), file), 'utf8');
        assert.notEqual(files[file], text, `${rule} ${name} ${file} changes`);
        for (const start of fileCut.lines) assert.ok(!files[file].split('\n').some((l) => l.startsWith(start)), `${rule} ${name} ${file}: ${start}`);
        if (!text.includes('\n\n\n')) assert.ok(!files[file].includes('\n\n\n'), `${rule} ${name} ${file} holds two blank lines in a row`);
      }
    }
  }
  assert.deepEqual(pluginFiles(PLUGIN, null, 'fstack'), {});
  assert.throws(() => pluginFiles(PLUGIN, 'nope', 'fstack'), /no control arm for rule nope/);
});

test('the cut apply reference and pocket module are the texts written out here', () => {
  const apply = pluginFiles(source('spec-checks'), 'verifier', 'spec-checks')['skills/practice/references/apply.md'];
  const section = apply.slice(apply.indexOf('## What a verifier gets'));
  assert.equal(
    section,
    `## What a verifier gets

The session that gives the work to a verifier, such as the \`fstack:verifier\` agent, commits the work first and gives the verifier:

- **The criteria**: each scenario of the change's delta specs, with its steps as the spec writes them, and each acceptance criterion of the task that carries the change. After the archive, the delta specs are in the change's folder under \`openspec/changes/archive/\`.
- **The break list**: each scenario that the change adds or changes and that has a test entry in the coverage map, with that test and the commit that froze it. A scenario counts as added or changed when the main spec at the base has no scenario of that name under that requirement, or gives it other steps. A scenario that a MODIFIED requirement only repeats stays off the list. \`git log --format='%h %s%n%(trailers:key=Red-step,valueonly)' <base>..<branch>\` lists each red step with the test files it froze.

For each scenario on the break list, the verifier checks out the commit that froze its test in a throwaway worktree, runs the test alone, and sees it go red on its assertion. A test with no such commit, or one that does not go red there, fails its criterion: nothing shows that it went red before its code.

Then the verifier changes the code at the branch in a throwaway worktree, so that the scenario no longer holds for the input its test uses. The test must go red on its assertion. A test that stays green does not check its scenario, and its criterion fails. Fix the test, so that it goes red on the break and passes on the code. That fix changes a frozen test, so it needs the owner's approval.
`,
  );
  const register = pluginFiles(source('pocket'), 'pocket', 'pocket')['hooks/register.tsx'];
  const ask = register.slice(register.indexOf('const ASK_DESCRIPTION'), register.indexOf('const UPDATE_DESCRIPTION'));
  assert.equal(
    ask,
    `const ASK_DESCRIPTION = \`Puts a question for the user in the pocket and returns at once. The user sees the count of open questions above the prompt and answers when ready. The answer arrives later as a user message that starts with "Pocket answer <id>", with a note from the pocket plugin that holds the question record.

Rules:
- Write the question so the user can answer it cold: one sentence in "question", and in "context" a few self-contained lines on what led to it.
- Give 2 to 4 options where you can. Say what each leads to, and mark the one you recommend.
- "meanwhile" says what you do until the answer comes.
- urgency "blocks" means work stops until the answer. Use it rarely. The user gets a notification.
- Do not repeat a pocketed question in later messages. The pocket shows it.
- While the pocket holds open questions, end each status message to the user with one line: "Pocket: <n> open". The phone and the web show no other sign that questions wait.
- When events make a question moot, or the user answers it in the chat, withdraw it with mcp__pocket__update.
- Main session only. A subagent returns its question to its caller.\`

`,
  );
  assert.match(register, /meanwhile: \{ type: 'string', description: 'What you do until the answer comes' \},/);
  assert.match(register, /\{ deny: 'pocket: "meanwhile" is required: what you do until the answer comes' \}/);
});

test('a line cut is judged on the source, so the order of the cuts changes neither the text nor whether the arm stops', () => {
  const copy = join(scratch, 'plugin-order');
  rmSync(copy, { recursive: true, force: true });
  cpSync(source('pocket'), copy, { recursive: true });
  const file = join(copy, 'hooks', 'register.tsx');
  // A paragraph of two cut lines between other paragraphs, and a second line that starts with "When".
  writeFileSync(file, 'one\n\nWhen to use it:\nWhen events change\n\ntwo\n');
  const fileCut = CUTS.pocket.plugins.pocket['hooks/register.tsx'];
  const saved = { ...fileCut };
  try {
    fileCut.replace = [];
    for (const lines of [['When to use it:', 'When events change'], ['When events change', 'When to use it:']]) {
      fileCut.lines = lines;
      assert.equal(pluginFiles(copy, 'pocket', 'pocket')['hooks/register.tsx'], 'one\n\ntwo\n', lines.join(' then '));
    }
    // "When" starts two lines of the source, whichever cut runs first.
    for (const lines of [['When to use it:', 'When'], ['When', 'When to use it:']]) {
      fileCut.lines = lines;
      assert.throws(() => pluginFiles(copy, 'pocket', 'pocket'), /pocket hooks\/register\.tsx holds 2 lines that start with "When", not 1/, lines.join(' then '));
    }
  } finally {
    Object.assign(fileCut, saved);
  }
});

test('a plugin cut whose line or sentence is missing or found twice, or whose file is missing, stops the arm', () => {
  const copy = join(scratch, 'plugin-changed');
  rmSync(copy, { recursive: true, force: true });
  cpSync(PLUGIN, copy, { recursive: true });
  const verifier = join(copy, 'agents', 'verifier.md');
  writeFileSync(verifier, readFileSync(verifier, 'utf8').replace('Use after a unit of work and before you report it done.', 'Use it when you like.'));
  assert.throws(() => pluginFiles(copy, 'verifier', 'fstack'), /fstack agents\/verifier\.md holds " Use after a unit of work and before you report it done\." 0 times, not 1\. Update CUTS/);
  cpSync(join(PLUGIN, 'agents', 'verifier.md'), verifier);
  const orchestrate = join(copy, 'skills', 'orchestrate', 'SKILL.md');
  const text = readFileSync(orchestrate, 'utf8');
  writeFileSync(orchestrate, `${text}\n- Fix what fails, then give the verifier one re-check, again.\n`);
  assert.throws(() => pluginFiles(copy, 'verifier', 'fstack'), /fstack skills\/orchestrate\/SKILL\.md holds 2 lines that start with "- Fix what fails, then give the verifier one re-check", not 1/);
  // A bullet that was reworded, so its line cut matches none.
  writeFileSync(orchestrate, text.replace('- Fix what fails, then give the verifier one re-check', '- Fix what fails, then hand the verifier one re-check'));
  assert.throws(() => pluginFiles(copy, 'verifier', 'fstack'), /fstack skills\/orchestrate\/SKILL\.md holds 0 lines that start with "- Fix what fails, then give the verifier one re-check", not 1/);
  rmSync(orchestrate);
  assert.throws(() => pluginFiles(copy, 'verifier', 'fstack'), /the fstack plugin in .+ holds no skills\/orchestrate\/SKILL\.md\. Update CUTS/);
});

test('a cut of the pocket, backlog or spec-checks plugin, or an effort cut of fstack, that no longer matches stops the arm with a message', () => {
  for (const [name, rule, file, from, to, message] of [
    ['fstack', 'effort', 'skills/orchestrate/SKILL.md', '- Raise an agent above `high`', '- Lift an agent above `high`', /fstack skills\/orchestrate\/SKILL\.md holds 0 lines that start with "- Raise an agent above `high` only when the user asks for it\.", not 1\. Update CUTS/],
    ['fstack', 'effort', 'skills/orchestrate/SKILL.md', 'For any other agent, pass `effort`', 'For any other agent, give `effort`', /fstack skills\/orchestrate\/SKILL\.md holds " For any other agent, pass `effort` on the Agent call\." 0 times, not 1\. Update CUTS/],
    ['fstack', 'effort', 'skills/orchestrate/references/effort.md', 'Set `effort` wherever you set a model.', 'Set `effort` wherever you set a model. Set `effort` wherever you set a model.', /fstack skills\/orchestrate\/references\/effort\.md holds " Set `effort` wherever you set a model\." 2 times, not 1\. Update CUTS/],
    ['pocket', 'pocket', 'hooks/register.tsx', 'When to use it:', 'When to call it:', /pocket hooks\/register\.tsx holds 0 lines that start with "When to use it:", not 1\. Update CUTS/],
    ['backlog', 'verifier', 'skills/practice/SKILL.md', 'the verifier of that review gets', 'the verifier gets', /backlog skills\/practice\/SKILL\.md holds " When the task carries an OpenSpec change, the verifier of that review gets .+" 0 times, not 1\. Update CUTS/],
    ['spec-checks', 'verifier', 'skills/practice/references/apply.md', 'Done when the verifier saw', 'Done once the verifier saw', /spec-checks skills\/practice\/references\/apply\.md holds 0 lines that start with "Done when the verifier saw each test on the break list", not 1/],
  ]) {
    const copy = join(scratch, `changed-${name}`);
    rmSync(copy, { recursive: true, force: true });
    cpSync(source(name), copy, { recursive: true, filter: (src) => !src.includes('node_modules') });
    const path = join(copy, file);
    writeFileSync(path, readFileSync(path, 'utf8').replace(from, to));
    assert.throws(() => pluginFiles(copy, rule, name), message, name);
  }
});

test('makeArms gives each arm of a comparison a copy of each plugin, cut only in the arm without the rule', () => {
  const plugins = Object.fromEntries(Object.keys(PLUGINS).map((name) => [name, { dir: source(name), how: 'in place' }]));
  const [full, without] = makeArms('verifier', GLOBAL, plugins);
  assert.deepEqual(full.plugins.map((p) => p.name), ['fstack', 'pocket', 'backlog', 'spec-checks']);
  assert.deepEqual(full.plugins[0], { name: 'fstack', source: PLUGIN, how: 'in place', files: {}, cuts: {} });
  for (const p of full.plugins) assert.deepEqual(p.files, {}, p.name);
  const byName = Object.fromEntries(without.plugins.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(byName.fstack.files), ['agents/verifier.md', 'skills/orchestrate/SKILL.md']);
  assert.equal(byName.fstack.cuts, CUTS.verifier.plugins.fstack);
  assert.deepEqual(Object.keys(byName.backlog.files), ['skills/practice/SKILL.md']);
  assert.deepEqual(Object.keys(byName['spec-checks'].files), ['skills/practice/references/apply.md']);
  assert.deepEqual(byName.pocket.files, {});
  assert.deepEqual(byName.pocket.cuts, {});
  const effort = Object.fromEntries(makeArms('effort', GLOBAL, plugins)[1].plugins.map((p) => [p.name, Object.keys(p.files)]));
  assert.deepEqual(effort, {
    fstack: ['skills/orchestrate/SKILL.md', 'skills/orchestrate/references/effort.md', 'skills/orchestrate/references/workflows.md', 'skills/writing-for-agents/SKILL.md'],
    pocket: [],
    backlog: [],
    'spec-checks': [],
  });
  const pocket = Object.fromEntries(makeArms('pocket', GLOBAL, plugins)[1].plugins.map((p) => [p.name, Object.keys(p.files)]));
  assert.deepEqual(pocket, { fstack: [], pocket: ['hooks/register.tsx'], backlog: [], 'spec-checks': [] });
  assert.equal(makeArms(null, GLOBAL, plugins)[0].plugins, undefined);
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
  const local = installedPlugin(pluginRoot('local'), 'fstack');
  assert.equal(local.dir, PLUGIN);
  assert.equal(local.id, 'fstack@fstack');
  assert.match(local.how, /in place, from the local marketplace/);
  const cache = join(scratch, 'cache', 'fstack');
  rmSync(cache, { recursive: true, force: true });
  cpSync(PLUGIN, cache, { recursive: true });
  const copied = installedPlugin(pluginRoot('github', { source: 'github', market: join(scratch, 'nowhere') }), 'fstack');
  assert.equal(copied.dir, cache);
  assert.match(copied.how, /installed_plugins\.json/);
  assert.throws(() => installedPlugin(pluginRoot('off', { enabled: false }), 'fstack'), /needs one installed fstack plugin that .+settings\.json enables, and it enables 0: none/);
  assert.throws(() => installedPlugin(join(scratch, 'empty'), 'fstack'), /enables 0/);
  const renamed = join(scratch, 'renamed');
  rmSync(renamed, { recursive: true, force: true });
  cpSync(PLUGIN, renamed, { recursive: true });
  writeFileSync(join(renamed, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'other' }));
  assert.throws(() => installedPlugin(pluginRoot('renamed-root', { source: 'github', market: join(scratch, 'nowhere'), installPath: renamed }), 'fstack'), /names the plugin other, not fstack, so a copy would not replace it/);
  assert.throws(() => installedPlugin(pluginRoot('gone', { source: 'github', market: join(scratch, 'nowhere'), installPath: join(scratch, 'gone-cache') }), 'fstack'), /gone-cache does not exist/);
});

test('installedPlugins finds each plugin of PLUGINS, and names one that is not installed', () => {
  const root = pluginRoot('all');
  const ids = Object.fromEntries(Object.keys(PLUGINS).map((name) => [`${name}@fstack`, [{ scope: 'user', installPath: join(scratch, 'cache', name), version: '0.1.0' }]]));
  writeFileSync(join(root, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: ids }));
  writeFileSync(join(root, 'settings.json'), JSON.stringify({ enabledPlugins: Object.fromEntries(Object.keys(ids).map((id) => [id, true])) }));
  const found = installedPlugins(root);
  assert.deepEqual(Object.keys(found), ['fstack', 'pocket', 'backlog', 'spec-checks']);
  for (const [name, p] of Object.entries(found)) assert.equal(p.dir, source(name), name);
  writeFileSync(join(root, 'settings.json'), JSON.stringify({ enabledPlugins: { ...Object.fromEntries(Object.keys(ids).map((id) => [id, true])), 'pocket@fstack': false } }));
  assert.throws(() => installedPlugins(root), /--without needs one installed pocket plugin that .+settings\.json enables, and it enables 0: none/);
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
  const copy = [{ name: 'fstack', agents: ['reader', 'researcher', 'verifier', 'worker'] }];
  assert.deepEqual(customAgents(AGENTS), ['fstack:reader', 'fstack:researcher', 'fstack:verifier', 'fstack:worker', 'my-agent']);
  assert.equal(pluginProblem(AGENTS, REPLACED, copy), null);
  assert.match(pluginProblem(AGENTS, '', copy), /the debug log does not say that the fstack copy replaced the installed fstack plugin/);
  assert.match(pluginProblem(AGENTS, `${REPLACED}[DEBUG] --plugin-dir copy of "fstack" ignored: plugin is locked by managed settings\n`, copy), /managed settings lock the fstack plugin/);
  assert.match(pluginProblem(AGENTS.replace('| fstack:worker | Plugin | 115 |\n', ''), REPLACED, copy), /the \/context agents of fstack are fstack:reader, fstack:researcher, fstack:verifier, not the copy's .+fstack:worker/);
  assert.match(pluginProblem('no table', REPLACED, copy), /no Custom Agents table/);
});

/**
 * Parts of a /context result and its debug log as Claude Code 2.1.351 wrote
 * them on 2026-12-17, in the check of an arm without the pocket rule that
 * loaded the four copies.
 */
const PARTS = `### MCP Tools

| Tool | Server | Tokens |
|------|--------|--------|
| mcp__context7__query-docs | context7 | 1.1k |
| mcp__pocket__ask | pocket | 865 |
| mcp__pocket__list | pocket | 95 |
| mcp__pocket__update | pocket | 558 |

### Custom Agents

| Agent Type | Source | Tokens |
|------------|--------|--------|
| fstack:reader | Plugin | 110 |

### Skills

| Skill | Source | Tokens |
|-------|--------|--------|
| fstack:diagnose | Plugin (fstack) | ~90 |
| backlog:practice | Plugin (backlog) | ~100 |
| spec-checks:practice | Plugin (spec-checks) | ~80 |
| spec-checks:view | Plugin (spec-checks) | ~140 |
`;
const LOG = ['pocket', 'spec-checks', 'fstack', 'backlog'].map((n) => `2026-12-17T09:04:20.742Z [DEBUG] Plugin "${n}" from --plugin-dir overrides installed version`).join('\n') +
  '\n2026-12-17T09:04:20.947Z [DEBUG] hooks module pocket@inline loaded (worker, environment 1, tier user); events: session.start,tool.call\n';

test('pluginProblem checks every copy: its debug line, its skills, and the module and the tools of the pocket copy', () => {
  const copies = [
    { name: 'fstack', agents: ['reader'], skills: ['diagnose'] },
    { name: 'pocket', module: true, tools: PLUGINS.pocket.tools },
    { name: 'backlog', skills: ['practice'] },
    { name: 'spec-checks', skills: ['practice', 'view'] },
  ];
  assert.equal(pluginProblem(PARTS, LOG, copies), null);
  // A copy that did not replace its installed plugin is named, whichever it is.
  for (const name of ['pocket', 'backlog', 'spec-checks']) {
    const log = LOG.replace(`Plugin "${name}" from --plugin-dir`, `Plugin "other" from --plugin-dir`);
    assert.match(pluginProblem(PARTS, log, copies), new RegExp(`the debug log does not say that the ${name} copy replaced the installed ${name} plugin`), name);
  }
  assert.match(pluginProblem(PARTS, `${LOG}[DEBUG] --plugin-dir copy of "backlog" ignored: plugin is locked by managed settings\n`, copies), /the backlog copy did not load: managed settings lock the backlog plugin/);
  assert.match(pluginProblem(PARTS.replace('| spec-checks:view |', '| spec-checks:other |'), LOG, copies), /the \/context skills of spec-checks hold spec-checks:other, which the copy lacks/);
  assert.match(pluginProblem(PARTS.replace('### Skills', '### Other'), LOG, copies), /no Skills table/);
  // The pocket module: the copy's, not the installed one's, and its tools listed.
  assert.match(pluginProblem(PARTS, LOG.replace('pocket@inline', 'pocket@fstack'), copies), /the hooks module of the installed pocket plugin loaded/);
  assert.match(pluginProblem(PARTS, LOG.replace('hooks module pocket@inline loaded', 'hooks module skins@x loaded'), copies), /does not say that the hooks module of the pocket copy loaded/);
  assert.match(pluginProblem(PARTS.replace('| mcp__pocket__list | pocket | 95 |\n', ''), LOG, copies), /the \/context MCP tools lack mcp__pocket__list, so the hooks module of the pocket copy did not load/);
  assert.match(pluginProblem(PARTS.replace('### MCP Tools', '### MCP Tools (deferred)'), LOG, copies), /no MCP Tools table/);
});

test('pluginProblem checks the module of any copy whose hooks.json names one, also with no tools, and takes a Skills listing that the budget cut short', () => {
  const log = `[DEBUG] Plugin "mods" from --plugin-dir overrides installed version\n`;
  const copy = [{ name: 'mods', module: true }];
  assert.match(pluginProblem(PARTS, log, copy), /the debug log does not say that the hooks module of the mods copy loaded/);
  assert.match(pluginProblem(PARTS, `${log}[DEBUG] hooks module mods@inline loaded\n[DEBUG] hooks module mods@market loaded\n`, copy), /the hooks module of the installed mods plugin loaded/);
  assert.equal(pluginProblem(PARTS, `${log}[DEBUG] hooks module mods@inline loaded (worker)\n`, copy), null);
  // Claude Code can leave skills out of the listing past its character budget: fewer listed skills pass.
  const skills = [{ name: 'spec-checks', skills: ['practice', 'view'] }];
  const replaced = '[DEBUG] Plugin "spec-checks" from --plugin-dir overrides installed version\n';
  assert.equal(pluginProblem(PARTS.replace('| spec-checks:view | Plugin (spec-checks) | ~140 |\n', ''), replaced, skills), null);
  assert.equal(pluginProblem(PARTS.replace(/\| spec-checks:\w+ \| Plugin \(spec-checks\) \| ~\d+ \|\n/g, ''), replaced, skills), null);
  // A listed skill that the copy lacks came from the installed plugin.
  assert.match(pluginProblem(PARTS.replace('| spec-checks:view |', '| spec-checks:sweep |'), replaced, skills), /the \/context skills of spec-checks hold spec-checks:sweep, which the copy lacks, so the installed spec-checks plugin loaded/);
});

test('pluginSkills names the skills that a session lists, and pluginParts what /context must show of a copy', () => {
  assert.deepEqual(pluginSkills(PLUGIN), ['affected-tests', 'design-loop', 'diagnose', 'grill', 'handoff', 'humanize', 'orchestrate', 'writing-for-agents']);
  assert.deepEqual(pluginSkills(source('backlog')), ['practice']);
  assert.deepEqual(pluginSkills(source('spec-checks')), ['practice', 'view']);
  assert.deepEqual(pluginSkills(source('pocket')), []);
  assert.deepEqual(pluginParts(source('pocket'), 'pocket'), { name: 'pocket', agents: [], skills: [], module: true, tools: ['mcp__pocket__ask', 'mcp__pocket__update', 'mcp__pocket__list'] });
  assert.deepEqual(pluginParts(source('backlog'), 'backlog'), { name: 'backlog', agents: [], skills: ['practice'], module: false, tools: [] });
  // fstack's hooks.json holds command hooks, not a module.
  assert.equal(pluginParts(PLUGIN, 'fstack').module, false);
});

test('PLUGINS names the plugins of this marketplace that state a rule, and the tools that the pocket module registers', () => {
  const market = JSON.parse(readFileSync(join(REPO, '.claude-plugin', 'marketplace.json'), 'utf8')).plugins.map((p) => p.name);
  for (const name of Object.keys(PLUGINS)) assert.ok(market.includes(name), name);
  const register = readFileSync(join(source('pocket'), 'hooks', 'register.tsx'), 'utf8');
  const registered = [...register.matchAll(/\$\.tool\.register\(\{\s*name: '(\w+)'/g)].map((m) => `mcp__pocket__${m[1]}`);
  assert.deepEqual(registered.sort(), [...PLUGINS.pocket.tools].sort());
});

test('installedPlugin takes only a user-scope install, which a --setting-sources user session loads', () => {
  assert.throws(() => installedPlugin(pluginRoot('project-scope', { scope: 'project' }), 'fstack'), /needs a user-scope install of fstack@fstack, and installed_plugins\.json holds none/);
});

test('installedPlugin resolves a bare source name under metadata.pluginRoot, and a ./ source from the marketplace root', () => {
  const market = join(scratch, 'market-root');
  rmSync(market, { recursive: true, force: true });
  mkdirSync(join(market, '.claude-plugin'), { recursive: true });
  cpSync(PLUGIN, join(market, 'stack', 'fstack'), { recursive: true });
  const catalog = (source) => writeFileSync(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'fstack', metadata: { pluginRoot: './stack' }, plugins: [{ name: 'fstack', source }] }));
  catalog('fstack');
  assert.equal(installedPlugin(pluginRoot('bare', { market }), 'fstack').dir, join(market, 'stack', 'fstack'));
  // pluginRoot has no effect on a source that starts with ./
  cpSync(PLUGIN, join(market, 'fstack'), { recursive: true });
  catalog('./fstack');
  assert.equal(installedPlugin(pluginRoot('dotted', { market }), 'fstack').dir, join(market, 'fstack'));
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
