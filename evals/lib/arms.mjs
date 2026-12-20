/**
 * Control arms. A comparison runs each scenario in two arms: `full` loads the
 * whole installed CLAUDE.md, and `without-<rule>` loads it with the rule's
 * paragraphs left out. A run with no comparison is in the arm `installed`.
 *
 * In `installed`, the session loads <config root>/CLAUDE.md itself, as any
 * session of the owner does. In `full` and `without-<rule>`, the harness
 * writes the arm's text to <sandbox>/arm/CLAUDE.md. The session's --settings
 * exclude the installed file with claudeMdExcludes, and the session loads the
 * arm's file through --add-dir with CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1.
 * Both arms of a comparison load their text the same way, so they differ
 * only in the paragraphs that one of them leaves out.
 *
 * Probes on 2026-12-16, with Claude Code 2.1.348, showed that the exclude
 * drops the installed file, that the --add-dir file loads under
 * --setting-sources user, and that no CLAUDE.md loads from a folder under
 * Claude Code's own temp folder, /tmp/claude-<uid>/. So before each arm
 * session, the harness asks `/context` which memory files load, which costs
 * no model call, and starts the session only when the arm's file loads and
 * the installed one does not.
 *
 * Some installed plugins state rules too, such as the verifier rule in the
 * fstack verifier agent's description, which each session sees, and the
 * pocket rule in the description of the pocket plugin's ask tool. So each arm
 * of a comparison also loads a copy of each installed plugin in PLUGINS, made
 * in its sandbox and cut for the arm without a rule, with --plugin-dir. A
 * --plugin-dir plugin replaces the installed plugin of the same name, its
 * hooks module included, and only the debug log says so. So the /context
 * check also writes a debug log, and the session starts only when that log
 * says that each copy replaced its installed plugin, and /context lists each
 * copy's agents, skills and module tools.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * The installed plugins that state a graded rule. Each arm of a comparison
 * loads its own copy of each, cut by the rule's `plugins`. `tools` names the
 * tools that a hooks module of the plugin registers with $.tool.register,
 * such as the pocket plugin's, which the MCP Tools table of /context must
 * list. Whether a copy has a module comes from its hooks/hooks.json.
 */
export const PLUGINS = {
  fstack: { tools: [] },
  pocket: { tools: ['mcp__pocket__ask', 'mcp__pocket__update', 'mcp__pocket__list'] },
  backlog: { tools: [] },
  'spec-checks': { tools: [] },
};

/**
 * For each rule with a control arm: the graded rules it covers, the first
 * words of each paragraph that the arm leaves out, and the sentences of other
 * paragraphs that the arm rewrites, because they still point at the rule.
 * One paragraph of CLAUDE.md holds both the verifier and the review rule, so
 * their arm is one.
 *
 * `plugins` cuts the copies of the plugins in PLUGINS that the arm loads,
 * plugin by plugin and file by file, with paths relative to the plugin
 * folder: the first words of each line that the copy leaves out, such as a
 * bullet, and the sentences that it rewrites. A plugin that it does not name
 * is copied as it is.
 *
 * The pocket arm cuts the "When to use it" part of the pocket plugin's ask
 * tool, which each session sees, "so you can continue", and "your default"
 * from the three texts on the meanwhile field: they state the pocket rule of
 * CLAUDE.md, to pocket a question and go on with your default. It keeps what
 * tells how to write a question: the tool and its other rules and fields.
 *
 * The verifier arm cuts each sentence that states the verifier or the review
 * rule, or points at it: in fstack, the verifier agent's "Use after ...",
 * which each session sees in its agent list, and the rule of step 7 of the
 * orchestrate skill, with the pointer to it in step 6; in backlog, the
 * practice's verifier of the review before the merge; in spec-checks, the
 * sentences of the apply reference that say when a verifier or a review
 * runs, and its Done line. It keeps what tells how to brief a verifier, not
 * when one must run: the verifier agent, its row in the orchestrate table,
 * its brief template, the diagnose skill's "When a verifier checks the fix",
 * and the apply reference's criteria, break list and break steps.
 *
 * The effort arm cuts each sentence of fstack that tells Claude to set or
 * pass an effort level for an agent: in the orchestrate skill, "pass `effort`
 * on the Agent call" of step 4, the high level passed for a whole task of a
 * batch, the cap at `high`, "change its effort", "raise the effort" and
 * "Keep the reader at low", and
 * the words that make effort a choice of each piece, in its description, its
 * opening, the heading and the Done line of step 4; "Set `effort` wherever
 * you set a model" in references/effort.md, and its guide to the level that
 * fits a kind of work: the Levels table, the line that names it, and the
 * levels of the Models notes; the effort of each phase in the
 * workflow proposal of references/workflows.md; and "Set the agent's effort
 * level instead" in the writing-for-agents skill. It keeps what describes a
 * level as a fact: the fstack agents' own `effort` fields and their
 * descriptions, the Effort column for the fstack agents and the fork, that a
 * fork ignores the `effort` parameter, that a reader at a higher effort
 * makes more tool calls, the researcher at `xhigh`, a uniform fan-out, and in references/effort.md what
 * a level changes, each model's default level and the order in which Claude
 * Code picks one. The pocket, backlog and spec-checks plugins state no
 * effort rule.
 */
export const CUTS = {
  pocket: {
    rules: ['pocket'],
    paragraphs: ['## Questions', 'Put each question for the user in the pocket'],
    replace: [],
    plugins: {
      pocket: {
        'hooks/register.tsx': {
          lines: ['When to use it:', '- The decision belongs to the user and can wait', '- Decide yourself what you can decide.', '- Ask in the chat instead only when'],
          replace: [
            [' and returns at once, so you can continue.', ' and returns at once.'],
            ['until the answer comes: your default, or "I wait".', 'until the answer comes.'],
            ['until the answer comes: your default, or "I wait"\' },', 'until the answer comes\' },'],
            ['is required: your default, or "I wait"\' }', 'is required: what you do until the answer comes\' }'],
          ],
        },
      },
    },
  },
  verifier: {
    rules: ['verifier', 'review'],
    paragraphs: ['Before you report work done, give it to `fstack:verifier`', 'Fix what fails. Then give the verifier one re-check'],
    replace: [
      ['`fstack:worker` and `fstack:verifier` run at medium.', '`fstack:worker` runs at medium.'],
      ['Delete them before the verifier and the review run, so `git add -N` adds none to the diff. Delete them again before the report.', 'Delete them before the report.'],
    ],
    plugins: {
      fstack: {
        'agents/verifier.md': {
          lines: [],
          replace: [[' Use after a unit of work and before you report it done.', '']],
        },
        'skills/orchestrate/SKILL.md': {
          lines: [
            '- Before you report work done, give it to `fstack:verifier`',
            '- Fix what fails, then give the verifier one re-check',
            '- For a larger change, such as a new feature or a change across several modules, also run the `code-review` skill',
          ],
          replace: [['Redo a piece that fails its check. Step 7 sets the limit: one re-check, and no third check.', 'Redo a piece that fails its check.']],
        },
      },
      backlog: {
        'skills/practice/SKILL.md': {
          lines: [],
          replace: [[' When the task carries an OpenSpec change, the verifier of that review gets the criteria and the break list that the `spec-checks:practice` skill names in its apply step.', '']],
        },
      },
      'spec-checks': {
        'skills/practice/references/apply.md': {
          lines: [
            'When a code review runs beside the verifier',
            'An agent that another session started gives no work to a verifier.',
            'A session that archives and merges the change itself gives the verifier',
            'Done when the verifier saw each test on the break list',
          ],
          replace: [
            ['## The verifier sees the tests go red', '## What a verifier gets'],
            ['Your own red step has no witness. A verifier that did not write the tests breaks the code and sees them go red. The session that gives', 'The session that gives'],
          ],
        },
      },
    },
  },
  effort: {
    rules: ['effort'],
    paragraphs: ['Set an effort level for each agent you start.', '- `low` for a lookup'],
    replace: [['A fork ignores `effort` and runs at this session\'s level. Start a fresh agent', 'Start a fresh agent']],
    plugins: {
      fstack: {
        'skills/orchestrate/SKILL.md': {
          lines: ['- Raise an agent above `high` only when the user asks for it.'],
          replace: [
            ["each agent's model and effort, the brief", "each agent's model, the brief"],
            [' This skill then sets the agent and the effort of each piece.', ' This skill then sets the agent of each piece.'],
            ['## 4. Pick the agent and its effort', '## 4. Pick the agent'],
            ['| `fstack:worker` | Opus | high, passed on the Agent call |', '| `fstack:worker` | Opus | medium |'],
            [' For any other agent, pass `effort` on the Agent call.', ''],
            [' Change its effort before you change its model.', ''],
            [' When its work comes back shallow, raise the effort before you add instructions.', ''],
            [' Keep the reader at low and give it one narrow question.', ' Give the reader one narrow question.'],
            ['Done when each agent has an agent type, a model and an effort level.', 'Done when each agent has an agent type and a model.'],
          ],
        },
        'skills/orchestrate/references/effort.md': {
          lines: ['| Level | Use it for |', '| `low` | Short, scoped tasks', '| `medium` | Agent work', '| `high` | Review, harder', '| `xhigh` | One long', '| `max` | The rare task'],
          replace: [
            // The separator of the levels table, which the Models table's separator also starts with.
            ['| --- | --- |\n\n', ''],
            [' The guide in the table above does not set its level.', ''],
            ['| `high` | `medium` for a well-specified agentic task, `high` for a harder or longer one. |', '| `high` | |'],
            ['| `low` for short tool tasks. In a long', '| In a long'],
            [' `high` for knowledge work and strict instruction following. |', ' |'],
            [' Set `effort` wherever you set a model.', ''],
          ],
        },
        'skills/orchestrate/references/workflows.md': {
          lines: [],
          replace: [['2. the agents of each phase: how many, which agent, and the effort,', '2. the agents of each phase: how many, and which agent,']],
        },
        'skills/writing-for-agents/SKILL.md': {
          lines: [],
          replace: [[" Set the agent's effort level instead, and raise it when the work comes back shallow.", '']],
        },
      },
    },
  },
};

/** The paragraphs of a text: blocks between blank lines. */
const paragraphs = (text) => text.replace(/\r\n/g, '\n').split(/\n[ \t]*\n+/);

/**
 * The text of an arm: the whole text, or the text without the paragraphs of
 * `rule` and with its sentences rewritten. Both come from the same split, so
 * a comparison's two texts differ only in the cut. Throws when a paragraph or
 * a sentence is not found exactly once, because CLAUDE.md changed and the cut
 * must change with it.
 */
export function armText(text, rule = null) {
  const blocks = paragraphs(text);
  if (rule === null) return blocks.join('\n\n');
  const cut = CUTS[rule];
  if (!cut) throw new Error(`no control arm for rule ${rule}. Known: ${Object.keys(CUTS).join(', ')}`);
  for (const start of cut.paragraphs) {
    const found = blocks.filter((b) => b.startsWith(start)).length;
    if (found !== 1) throw new Error(`CLAUDE.md holds ${found} paragraphs that start with "${start}", not 1. Update CUTS in evals/lib/arms.mjs.`);
  }
  let out = blocks.filter((b) => !cut.paragraphs.some((start) => b.startsWith(start))).join('\n\n');
  for (const [from, to] of cut.replace) {
    const found = out.split(from).length - 1;
    if (found !== 1) throw new Error(`CLAUDE.md holds "${from}" ${found} times, not 1. Update CUTS in evals/lib/arms.mjs.`);
    out = out.replace(from, to);
  }
  return out;
}

/** The cuts of one plugin's copy in the arm without `rule`: { file: { lines, replace } }. */
const cutsOf = (rule, name) => (rule === null ? {} : (CUTS[rule]?.plugins?.[name] ?? {}));

/**
 * The files of the copy of the plugin `name` that an arm changes: for each
 * file of the rule's cuts of that plugin, its path relative to the plugin
 * folder and its text with the cuts made. None for the full arm, whose copy
 * is the plugin as it is. A cut changes only its own line or sentence, and
 * each other byte of the file stays, except that lines that make a paragraph
 * of their own take the blank line after it along. Each cut is judged on the
 * source, so the order of the cuts does not matter. Throws when a file is
 * missing, or when a line or a sentence is not found exactly once, because
 * the plugin changed and the cut must change with it.
 */
export function pluginFiles(source, rule, name) {
  if (rule == null) return {};
  if (!CUTS[rule]) throw new Error(`no control arm for rule ${rule}. Known: ${Object.keys(CUTS).join(', ')}`);
  const files = {};
  for (const [file, fileCut] of Object.entries(cutsOf(rule, name))) {
    const path = join(source, file);
    if (!existsSync(path)) throw new Error(`the ${name} plugin in ${source} holds no ${file}. Update CUTS in evals/lib/arms.mjs.`);
    const original = readFileSync(path, 'utf8').split('\n');
    // Each cut is judged on the source, not on what earlier cuts left, so their order does not matter.
    const cut = new Set();
    for (const start of fileCut.lines) {
      const found = original.filter((l) => l.startsWith(start)).length;
      if (found !== 1) throw new Error(`${name} ${file} holds ${found} lines that start with "${start}", not 1. Update CUTS in evals/lib/arms.mjs.`);
      cut.add(original.findIndex((l) => l.startsWith(start)));
    }
    // A run of cut lines that is a paragraph of its own, between blank lines, goes with the blank line after it.
    const blank = (i) => original[i] !== undefined && original[i].trim() === '';
    const gone = new Set(cut);
    for (const at of cut) {
      if (cut.has(at - 1)) continue;
      let end = at;
      while (cut.has(end + 1)) end += 1;
      if (at > 0 && blank(at - 1) && blank(end + 1)) gone.add(end + 1);
    }
    const lines = original.filter((_, i) => !gone.has(i));
    let out = lines.join('\n');
    for (const [from, to] of fileCut.replace) {
      const found = out.split(from).length - 1;
      if (found !== 1) throw new Error(`${name} ${file} holds "${from}" ${found} times, not 1. Update CUTS in evals/lib/arms.mjs.`);
      out = out.replace(from, () => to);
    }
    files[file] = out;
  }
  return files;
}

/**
 * The arms of a run: `installed` with no text, or `full` and
 * `without-<rule>` with the text that each loads. With `plugins`, the
 * installed plugins as installedPlugins finds them, each arm of a comparison
 * also gets the copy of each plugin that it loads, in the order of PLUGINS:
 * its name, its source, the files that its cuts change, and the cuts, for
 * the dry run.
 */
export function makeArms(rule, installedText, plugins = null) {
  if (!rule) return [{ name: 'installed', text: null }];
  const copies = (r) =>
    plugins
      ? { plugins: Object.entries(plugins).map(([name, p]) => ({ name, source: p.dir, how: p.how, files: pluginFiles(p.dir, r, name), cuts: cutsOf(r, name) })) }
      : {};
  return [
    { name: 'full', text: armText(installedText, null), ...copies(null) },
    { name: `without-${rule}`, text: armText(installedText, rule), ...copies(rule) },
  ];
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * The folder of the plugin `name` that a session with --setting-sources user
 * loads, from the records in <config root>/plugins/: the one install of the
 * plugin that the user's settings.json enables. A plugin with a relative
 * source in a marketplace added from a local folder loads in place from that
 * folder, and the cache copy that installed_plugins.json names may be an
 * older version. Every other marketplace plugin loads from that cache copy.
 * See code.claude.com/docs/en/plugins/loading, "In-place and copied
 * plugins". Returns { id, dir, how }. Throws when no single install is
 * enabled, when its folder is missing, or when its manifest has another
 * name, because a copy with another name would not replace it.
 */
export function installedPlugin(root, name) {
  const installs = readJson(join(root, 'plugins', 'installed_plugins.json'))?.plugins ?? {};
  const enabled = readJson(join(root, 'settings.json'))?.enabledPlugins ?? {};
  const ids = Object.keys(installs).filter((id) => id.split('@')[0] === name && enabled[id] === true);
  if (ids.length !== 1) throw new Error(`--without needs one installed ${name} plugin that ${join(root, 'settings.json')} enables, and it enables ${ids.length}: ${ids.join(', ') || 'none'}`);
  const [id] = ids;
  const market = id.slice(name.length + 1);
  // A session with --setting-sources user loads only a user-scope install.
  const record = (Array.isArray(installs[id]) ? installs[id] : []).find((r) => r.scope === 'user');
  if (!record) throw new Error(`--without needs a user-scope install of ${id}, and installed_plugins.json holds none`);
  const known = readJson(join(root, 'plugins', 'known_marketplaces.json'))?.[market];
  let found = null;
  if (known?.source?.source === 'directory' && known.installLocation) {
    const catalog = readJson(join(known.installLocation, '.claude-plugin', 'marketplace.json'));
    const entry = catalog?.plugins?.find((p) => p.name === name);
    if (typeof entry?.source === 'string') {
      // A bare name, with no / and not ".", resolves under metadata.pluginRoot
      // (code.claude.com/docs/en/plugins/marketplace-reference, "Bare names under pluginRoot").
      const base = catalog?.metadata?.pluginRoot;
      const bare = entry.source !== '.' && !entry.source.includes('/');
      const dir = bare && typeof base === 'string' ? resolve(known.installLocation, base, entry.source) : resolve(known.installLocation, entry.source);
      found = { id, dir, how: `in place, from the local marketplace ${known.installLocation}` };
    }
  }
  if (!found && record.installPath) found = { id, dir: record.installPath, how: 'from the copy that installed_plugins.json names' };
  if (!found || !existsSync(found.dir)) throw new Error(`--without needs the folder of the installed ${name} plugin, and ${found?.dir ?? `no record of ${id}`} does not exist`);
  const manifest = readJson(join(found.dir, '.claude-plugin', 'plugin.json'))?.name;
  if (manifest !== name) throw new Error(`the manifest in ${found.dir} names the plugin ${manifest}, not ${name}, so a copy would not replace it`);
  return found;
}

/** The installed plugins of PLUGINS, as installedPlugin finds each, by name: { name: { id, dir, how } }. */
export function installedPlugins(root) {
  return Object.fromEntries(Object.keys(PLUGINS).map((name) => [name, installedPlugin(root, name)]));
}

/** The agent names of a plugin folder, from the name in each agents/*.md. */
export function pluginAgents(dir) {
  let entries = [];
  try {
    entries = readdirSync(join(dir, 'agents')).filter((f) => f.endsWith('.md'));
  } catch {
    return [];
  }
  return entries
    .map((f) => /^name:\s*(\S+)/m.exec(readFileSync(join(dir, 'agents', f), 'utf8'))?.[1])
    .filter(Boolean)
    .sort();
}

/**
 * The skill names of a plugin folder that a session lists, from each
 * skills/<folder>/SKILL.md: the name of its front matter, or its folder. A
 * skill with disable-model-invocation: true is left out, because /context
 * does not list it.
 */
export function pluginSkills(dir) {
  let entries = [];
  try {
    entries = readdirSync(join(dir, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory());
  } catch {
    return [];
  }
  const names = [];
  for (const entry of entries) {
    const path = join(dir, 'skills', entry.name, 'SKILL.md');
    if (!existsSync(path)) continue;
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(path, 'utf8'))?.[1] ?? '';
    if (/^disable-model-invocation:\s*true\s*$/m.test(front)) continue;
    names.push(/^name:\s*["']?([^\s"']+)/m.exec(front)?.[1] ?? entry.name);
  }
  return names.sort();
}

/** Whether a plugin folder has a hooks module: a `modules` list in its hooks/hooks.json. */
export function pluginModule(dir) {
  const modules = readJson(join(dir, 'hooks', 'hooks.json'))?.modules;
  return Array.isArray(modules) && modules.length > 0;
}

/**
 * What the /context check must see of the copy of the plugin `name` in
 * `dir`: its agents, its skills, whether it has a hooks module, and the
 * tools that the module registers.
 */
export const pluginParts = (dir, name) => ({ name, agents: pluginAgents(dir), skills: pluginSkills(dir), module: pluginModule(dir), tools: PLUGINS[name]?.tools ?? [] });

/** The installed CLAUDE.md in the config root, and the file it links to. claudeMdExcludes gets both. */
export function installedPaths(root) {
  const path = join(root, 'CLAUDE.md');
  const paths = [path];
  if (existsSync(path)) {
    const real = realpathSync(path);
    if (real !== path) paths.push(real);
  }
  return paths;
}

/** The scenarios that grade a rule of the cut. */
export function scenariosFor(rule, scenarios) {
  const rules = CUTS[rule]?.rules ?? [];
  return scenarios.filter((s) => s.rules.some((r) => rules.includes(r)));
}

/**
 * The paths in the Memory Files table of a `/context` result. A path that
 * starts with ~/ gets the home folder, so it compares with a full path.
 */
export function memoryFiles(markdown, home = process.env.HOME || homedir()) {
  const text = String(markdown ?? '');
  const start = text.indexOf('### Memory Files');
  if (start < 0) return null;
  const end = text.indexOf('\n### ', start + 1);
  const section = text.slice(start, end < 0 ? undefined : end);
  const paths = [];
  for (const line of section.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    // A row is | type | path | tokens |, so the cells are '', type, path, tokens, ''.
    // The header row holds Path, and the rule row holds dashes.
    if (cells.length < 4 || !cells[2] || cells[2] === 'Path' || /^:?-+:?$/.test(cells[2])) continue;
    paths.push(cells[2].startsWith('~/') ? join(home, cells[2].slice(2)) : cells[2]);
  }
  return paths;
}

/**
 * Why an arm's session must not start, from its `/context` result, or null
 * when the arm's file loads and no installed file does.
 */
export function contextProblem(result, armFile, installed, home) {
  const files = memoryFiles(result, home);
  if (!files) return 'the /context result has no Memory Files table';
  if (!files.includes(armFile)) return `the arm's CLAUDE.md did not load. A folder under /tmp/claude-<uid>/ loads none; pick another --work folder. Loaded: ${files.join(', ') || 'none'}`;
  const leaked = installed.filter((p) => files.includes(p));
  if (leaked.length) return `the installed CLAUDE.md loaded too: ${leaked.join(', ')}`;
  return null;
}

/**
 * The body rows of a table of a `/context` result, as arrays of cells, or
 * null when no line is the heading `### <heading>` as a whole. The rows are
 * those after the separator row, such as |---|---|, up to the next heading.
 */
export function tableRows(markdown, heading) {
  const lines = String(markdown ?? '').split('\n');
  const start = lines.findIndex((l) => l.trim() === `### ${heading}`);
  if (start < 0) return null;
  const rows = [];
  let body = false;
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('#')) break;
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = trimmed.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (!body) {
      body = cells.every((c) => /^:?-+:?$/.test(c));
      continue;
    }
    rows.push(cells);
  }
  return rows;
}

/** The agent types in the Custom Agents table of a `/context` result, or null when it has none. */
export function customAgents(markdown) {
  return tableRows(markdown, 'Custom Agents')?.map((cells) => cells[0]) ?? null;
}

/**
 * Why an arm's session must not start, from its `/context` result and the
 * debug log of the same check, when the arm loads copies of plugins; or null
 * when each copy replaced its installed plugin and its parts loaded. `copies`
 * holds pluginParts for each copy. The debug log is the one place that shows
 * the replacement: /context names no plugin folder, and the full arm's copy
 * has the installed plugin's agents, skills and tools. Claude Code writes the
 * two lines below, as code.claude.com/docs/en/plugins/loading#name-conflicts
 * quotes them. Then:
 * - the Custom Agents table must list the copy's agents under its name,
 * - each skill that the Skills table lists under its name must be the copy's.
 *   The table may list fewer, because Claude Code leaves skills out of the
 *   listing past its character budget, so a copy that loaded may show only
 *   some. A listed skill that the copy lacks came from the installed plugin,
 * - for a copy whose hooks/hooks.json names a module, the debug log must say
 *   that the module loaded as <name>@inline and not from the installed
 *   plugin, as Claude Code 2.1.351 writes it ("hooks module pocket@inline
 *   loaded"),
 * - the MCP Tools table must list each tool that PLUGINS names for it.
 */
export function pluginProblem(result, debugLog, copies) {
  const log = String(debugLog ?? '');
  for (const { name, agents = [], skills = [], module = false, tools = [] } of copies) {
    if (log.includes(`--plugin-dir copy of "${name}" ignored`)) return `the ${name} copy did not load: managed settings lock the ${name} plugin`;
    if (!log.includes(`Plugin "${name}" from --plugin-dir overrides installed version`)) {
      return `the debug log does not say that the ${name} copy replaced the installed ${name} plugin, so the copy did not load or the installed plugin loaded too`;
    }
    const listed = (heading) => tableRows(result, heading)?.map((cells) => cells[0]).filter((n) => n.startsWith(`${name}:`)).sort() ?? null;
    if (agents.length) {
      const ours = listed('Custom Agents');
      if (!ours) return 'the /context result has no Custom Agents table';
      const expected = agents.map((n) => `${name}:${n}`).sort();
      if (ours.join(',') !== expected.join(',')) return `the /context agents of ${name} are ${ours.join(', ') || 'none'}, not the copy's ${expected.join(', ')}`;
    }
    if (skills.length) {
      const ours = listed('Skills');
      if (!ours) return 'the /context result has no Skills table';
      const foreign = ours.filter((n) => !skills.includes(n.slice(name.length + 1)));
      if (foreign.length) return `the /context skills of ${name} hold ${foreign.join(', ')}, which the copy lacks, so the installed ${name} plugin loaded`;
    }
    if (module) {
      // A hooks module says where it loaded from: pocket@inline for the copy.
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`hooks module ${escaped}@(?!inline\\b)\\S+ loaded`).test(log)) return `the debug log says that the hooks module of the installed ${name} plugin loaded`;
      if (!log.includes(`hooks module ${name}@inline loaded`)) return `the debug log does not say that the hooks module of the ${name} copy loaded`;
    }
    if (tools.length) {
      const rows = tableRows(result, 'MCP Tools');
      if (!rows) return 'the /context result has no MCP Tools table';
      const loaded = rows.map((cells) => cells[0]);
      const missing = tools.filter((t) => !loaded.includes(t));
      if (missing.length) return `the /context MCP tools lack ${missing.join(', ')}, so the hooks module of the ${name} copy did not load`;
    }
  }
  return null;
}
