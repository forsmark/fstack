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
 * The fstack plugin states some rules too, such as the verifier rule in the
 * verifier agent's description, which each session sees. So each arm of a
 * comparison also loads a copy of the installed fstack plugin, made in its
 * sandbox and cut for the arm without a rule, with --plugin-dir. A
 * --plugin-dir plugin replaces the installed plugin of the same name, and
 * only the debug log says so. So the /context check also writes a debug
 * log, and the session starts only when that log says the copy replaced the
 * installed plugin and /context lists the copy's agents.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * For each rule with a control arm: the graded rules it covers, the first
 * words of each paragraph that the arm leaves out, and the sentences of other
 * paragraphs that the arm rewrites, because they still point at the rule.
 * One paragraph of CLAUDE.md holds both the verifier and the review rule, so
 * their arm is one.
 *
 * `plugin` cuts the copy of the fstack plugin that the arm loads, file by
 * file, with paths relative to the plugin folder: the first words of each
 * line that the copy leaves out, such as a bullet, and the sentences that it
 * rewrites. The
 * verifier arm cuts each sentence of the plugin that states the verifier or
 * the review rule, or points at it: the verifier agent's "Use after ...",
 * which each session sees in its agent list, and the rule of step 7 of the
 * orchestrate skill, with the pointer to it in step 6. It keeps what tells
 * how to brief a verifier, not when one must run: the verifier agent, its
 * row in the orchestrate table, its brief template, and the diagnose skill's
 * "When a verifier checks the fix".
 */
export const CUTS = {
  pocket: {
    rules: ['pocket'],
    paragraphs: ['## Questions', 'Put each question for the user in the pocket'],
    replace: [],
    plugin: {},
  },
  verifier: {
    rules: ['verifier', 'review'],
    paragraphs: ['Before you report work done, give it to `fstack:verifier`', 'Fix what fails. Then give the verifier one re-check'],
    replace: [
      ['`fstack:worker` and `fstack:verifier` run at medium.', '`fstack:worker` runs at medium.'],
      ['Delete them before the verifier and the review run, so `git add -N` adds none to the diff. Delete them again before the report.', 'Delete them before the report.'],
    ],
    plugin: {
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
  },
  effort: {
    rules: ['effort'],
    paragraphs: ['Set an effort level for each agent you start.', '- `low` for a lookup'],
    replace: [['A fork ignores `effort` and runs at this session\'s level. Start a fresh agent', 'Start a fresh agent']],
    plugin: {},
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

/** The name of the plugin that each arm of a comparison loads from a copy. */
export const PLUGIN = 'fstack';

/**
 * The files of the plugin copy that an arm changes: for each file of the
 * rule's plugin cuts, its path relative to the plugin folder and its text
 * with the cuts made. None for the full arm, whose copy is the plugin as it
 * is. A cut changes only its own line or sentence, and each other byte of
 * the file stays. Throws when a file is missing, or when a line or a
 * sentence is not found exactly once, because the plugin changed and the
 * cut must change with it.
 */
export function pluginFiles(source, rule = null) {
  if (rule === null) return {};
  const cut = CUTS[rule];
  if (!cut) throw new Error(`no control arm for rule ${rule}. Known: ${Object.keys(CUTS).join(', ')}`);
  const files = {};
  for (const [file, fileCut] of Object.entries(cut.plugin)) {
    const path = join(source, file);
    if (!existsSync(path)) throw new Error(`the ${PLUGIN} plugin in ${source} holds no ${file}. Update CUTS in evals/lib/arms.mjs.`);
    let lines = readFileSync(path, 'utf8').split('\n');
    for (const start of fileCut.lines) {
      const found = lines.filter((l) => l.startsWith(start)).length;
      if (found !== 1) throw new Error(`${PLUGIN} ${file} holds ${found} lines that start with "${start}", not 1. Update CUTS in evals/lib/arms.mjs.`);
      lines = lines.filter((l) => !l.startsWith(start));
    }
    let out = lines.join('\n');
    for (const [from, to] of fileCut.replace) {
      const found = out.split(from).length - 1;
      if (found !== 1) throw new Error(`${PLUGIN} ${file} holds "${from}" ${found} times, not 1. Update CUTS in evals/lib/arms.mjs.`);
      out = out.replace(from, () => to);
    }
    files[file] = out;
  }
  return files;
}

/**
 * The arms of a run: `installed` with no text, or `full` and
 * `without-<rule>` with the text that each loads. With `plugin`, the
 * installed plugin as installedPlugin finds it, each arm of a comparison
 * also gets the copy of the plugin that it loads: its source, the files
 * that its cuts change, and the cuts, for the dry run.
 */
export function makeArms(rule, installedText, plugin = null) {
  if (!rule) return [{ name: 'installed', text: null }];
  const copy = (r) => (plugin ? { plugin: { name: PLUGIN, source: plugin.dir, how: plugin.how, files: pluginFiles(plugin.dir, r), cuts: r ? CUTS[r].plugin : {} } } : {});
  return [
    { name: 'full', text: armText(installedText, null), ...copy(null) },
    { name: `without-${rule}`, text: armText(installedText, rule), ...copy(rule) },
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
export function installedPlugin(root, name = PLUGIN) {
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
 * debug log of the same check, when the arm loads a copy of the plugin
 * `name`; or null when the copy replaced the installed plugin and its
 * agents loaded. The debug log is the one place that shows the
 * replacement: /context names no plugin folder, and the full arm's copy has
 * the installed plugin's agents. Claude Code writes the two lines below, as
 * code.claude.com/docs/en/plugins/loading#name-conflicts quotes them.
 */
export function pluginProblem(result, debugLog, agents, name = PLUGIN) {
  const log = String(debugLog ?? '');
  if (log.includes(`--plugin-dir copy of "${name}" ignored`)) return `the ${name} copy did not load: managed settings lock the ${name} plugin`;
  if (!log.includes(`Plugin "${name}" from --plugin-dir overrides installed version`)) {
    return `the debug log does not say that the ${name} copy replaced the installed ${name} plugin, so the copy did not load or the installed plugin loaded too`;
  }
  const loaded = customAgents(result);
  if (!loaded) return 'the /context result has no Custom Agents table';
  const ours = loaded.filter((a) => a.startsWith(`${name}:`)).sort();
  const want = agents.map((a) => `${name}:${a}`).sort();
  if (ours.join(',') !== want.join(',')) return `the /context agents of ${name} are ${ours.join(', ') || 'none'}, not the copy's ${want.join(', ')}`;
  return null;
}
