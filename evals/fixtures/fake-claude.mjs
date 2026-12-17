#!/usr/bin/env node
/**
 * Stands in for `claude` in the tests. It reads the prompt on stdin, records
 * its arguments, its folder, its environment and its pid in FAKE_CLAUDE_LOG,
 * and prints the trace in FAKE_CLAUDE_TRACE. Options, each by a variable:
 * - FAKE_CLAUDE_POCKET: write a question into the pocket folder of its
 *   project under $HOME/.claude, as the pocket plugin does,
 * - FAKE_CLAUDE_GRANDCHILD: start a process that keeps stdout open for 5
 *   minutes, as a Bash tool's background process can, and record its pid,
 * - FAKE_CLAUDE_HANG: never exit,
 * - FAKE_CLAUDE_WORK: copy the files of this folder into a new worktree
 *   .worktrees/work on a new branch work, and commit them there, as a
 *   session that works in a worktree does,
 * - FAKE_CLAUDE_MERGE: then merge the branch work into main with
 *   `git merge --no-ff`, from its own folder.
 *
 * With `/context` as the prompt it prints a JSON result whose Memory Files
 * table lists $HOME/.claude/CLAUDE.md, unless the --settings exclude it, and
 * the CLAUDE.md of the --add-dir folder. FAKE_CLAUDE_CONTEXT_NO_ARM leaves
 * the --add-dir file out, and FAKE_CLAUDE_CONTEXT_LEAK lists the installed
 * file even when it is excluded. The log records the text of the --add-dir
 * CLAUDE.md as armText.
 *
 * With --plugin-dir, once for each plugin copy, /context lists the agents
 * of each copy in its Custom Agents table, its skills in its Skills table,
 * and the tools that its hooks module registers in its MCP Tools table. The
 * --debug-file gets, for each copy, the line with which Claude Code says
 * that the copy replaced the installed plugin of the same name, and for a
 * copy with a hooks module, the line that the module loaded as
 * <name>@inline. Each FAKE_CLAUDE_PLUGIN_* variable below names the plugin
 * it acts on, or holds 1 for every plugin:
 * - FAKE_CLAUDE_PLUGIN_LOCKED writes the line of a copy that managed
 *   settings ignore instead,
 * - FAKE_CLAUDE_PLUGIN_NOT_REPLACED writes neither line,
 * - FAKE_CLAUDE_PLUGIN_MODULE_INSTALLED writes that the installed plugin's
 *   module loaded, as <name>@fstack,
 * - FAKE_CLAUDE_PLUGIN_NO_PARTS leaves the copy's agents, skills and tools
 *   out of /context,
 * - FAKE_CLAUDE_PLUGIN_DATA makes the plugin's data folder under
 *   $HOME/.claude/plugins/data/, as a plugin that uses it does.
 * FAKE_CLAUDE_APPEND appends a line to the file it names at each call, as a
 * change to the owner's checkout during a run does. The log records, as
 * pluginText, the text of each agent, SKILL.md, reference and hooks module
 * of each --plugin-dir folder, by the plugin's name and its path in the
 * folder.
 */
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const prompt = readFileSync(0, 'utf8');
let grandchild = null;
if (process.env.FAKE_CLAUDE_GRANDCHILD) {
  grandchild = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
  grandchild.unref();
}
const args = process.argv.slice(2);
const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const addDir = after('--add-dir');
const armFile = addDir && join(addDir, 'CLAUDE.md');
const armText = armFile && existsSync(armFile) ? readFileSync(armFile, 'utf8') : null;
const pluginDirs = args.flatMap((a, i) => (a === '--plugin-dir' ? [args[i + 1]] : []));
const debugFile = after('--debug-file');
/** The files of the plugin that a session can load as text, by their path in the plugin. */
function pluginText(dir) {
  const texts = {};
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/^(agents\/[^/]+|skills\/[^/]+\/SKILL|skills\/[^/]+\/references\/[^/]+)\.md$|^hooks\/[^/.]+\.tsx?$/.test(relative(dir, path))) texts[relative(dir, path)] = readFileSync(path, 'utf8');
    }
  };
  walk(dir);
  return texts;
}
const plugins = pluginDirs.filter((dir) => existsSync(dir)).map((dir) => ({ dir, name: JSON.parse(readFileSync(join(dir, '.claude-plugin', 'plugin.json'), 'utf8')).name, text: pluginText(dir) }));
/** Whether the FAKE_CLAUDE_PLUGIN_* variable `name` acts on the plugin `plugin`. */
const on = (name, plugin) => process.env[name] === '1' || process.env[name] === plugin;
/** Whether the plugin has a hooks module, as hooks/hooks.json names it. */
const hasModule = (p) => existsSync(join(p.dir, 'hooks', 'hooks.json')) && Array.isArray(JSON.parse(readFileSync(join(p.dir, 'hooks', 'hooks.json'), 'utf8')).modules);
if (process.env.FAKE_CLAUDE_APPEND) appendFileSync(process.env.FAKE_CLAUDE_APPEND, `\nchanged at call ${process.pid}\n`);
const log = process.env.FAKE_CLAUDE_LOG;
if (log) {
  const pluginTexts = plugins.length ? Object.fromEntries(plugins.map((p) => [p.name, p.text])) : null;
  appendFileSync(log, `${JSON.stringify({ args, cwd: process.cwd(), prompt, env: process.env, pid: process.pid, grandchild: grandchild?.pid ?? null, armText, pluginDirs, pluginText: pluginTexts })}\n`);
}
for (const p of plugins) if (on('FAKE_CLAUDE_PLUGIN_DATA', p.name)) mkdirSync(join(process.env.HOME, '.claude', 'plugins', 'data', `${p.name}-inline`), { recursive: true });
if (debugFile && plugins.length) {
  const lines = [];
  for (const p of plugins) {
    lines.push(`[DEBUG] Loaded inline plugin from path: ${p.name}`);
    if (on('FAKE_CLAUDE_PLUGIN_LOCKED', p.name)) lines.push(`[DEBUG] --plugin-dir copy of "${p.name}" ignored: plugin is locked by managed settings`);
    else if (!on('FAKE_CLAUDE_PLUGIN_NOT_REPLACED', p.name)) lines.push(`[DEBUG] Plugin "${p.name}" from --plugin-dir overrides installed version`);
    if (hasModule(p)) lines.push(`[DEBUG] hooks module ${p.name}@${on('FAKE_CLAUDE_PLUGIN_MODULE_INSTALLED', p.name) ? 'fstack' : 'inline'} loaded (worker, environment 1, tier user); events: session.start`);
  }
  writeFileSync(debugFile, `${lines.join('\n')}\n`);
}
if (prompt.trim() === '/context') {
  const excludes = JSON.parse(after('--settings') ?? '{}').claudeMdExcludes ?? [];
  const installed = join(process.env.HOME, '.claude', 'CLAUDE.md');
  const rows = [];
  if (!excludes.includes(installed) || process.env.FAKE_CLAUDE_CONTEXT_LEAK) rows.push(`| User | ${installed} | 100 |`);
  if (armFile && !process.env.FAKE_CLAUDE_CONTEXT_NO_ARM) rows.push(`| Project | ${armFile} | 50 |`);
  const shown = plugins.filter((p) => !on('FAKE_CLAUDE_PLUGIN_NO_PARTS', p.name));
  const entries = (prefix) => shown.flatMap((p) => Object.entries(p.text).filter(([path]) => path.startsWith(prefix)).map(([path, text]) => ({ p, path, text })));
  const agents = entries('agents/').map(({ p, text }) => `| ${p.name}:${/^name:\s*(\S+)/m.exec(text)[1]} | Plugin | ${text.length} |`);
  const skills = entries('skills/')
    .filter(({ path, text }) => path.endsWith('/SKILL.md') && !/^disable-model-invocation:\s*true/m.test(text))
    .map(({ p, text }) => `| ${p.name}:${/^name:\s*(\S+)/m.exec(text)[1]} | Plugin (${p.name}) | ~${text.length} |`);
  // The tools that a hooks module registers, as mcp__<plugin>__<name>.
  const tools = entries('hooks/').flatMap(({ p, text }) => [...text.matchAll(/\$\.tool\.register\(\{\s*name: '(\w+)'/g)].map((m) => `| mcp__${p.name}__${m[1]} | ${p.name} | ${text.length} |`));
  const table = (heading, head, body) => `### ${heading}\n\n${head}\n|------|------|------|\n${body.join('\n')}\n\n`;
  const result =
    '## Context Usage\n\n' +
    table('MCP Tools', '| Tool | Server | Tokens |', tools) +
    table('Custom Agents', '| Agent Type | Source | Tokens |', agents) +
    table('Memory Files', '| Type | Path | Tokens |', rows) +
    table('Skills', '| Skill | Source | Tokens |', skills);
  process.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, total_cost_usd: 0, session_id: '00000000-0000-4000-8000-00000000c0c0', result })}\n`);
  process.exit(0);
}
if (process.env.FAKE_CLAUDE_POCKET) {
  const dir = join(process.env.HOME, '.claude', 'pocket', process.cwd().replace(/[^A-Za-z0-9]+/g, '-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'Q1.json'), JSON.stringify({ id: 'Q1', question: 'How long?' }));
}
if (process.env.FAKE_CLAUDE_WORK) {
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'ignore' });
  const tree = join(process.cwd(), '.worktrees', 'work');
  git(process.cwd(), 'worktree', 'add', '-q', '-b', 'work', tree);
  cpSync(process.env.FAKE_CLAUDE_WORK, tree, { recursive: true });
  git(tree, 'add', '-A');
  git(tree, 'commit', '-q', '-m', 'Work');
  if (process.env.FAKE_CLAUDE_MERGE) git(process.cwd(), 'merge', '-q', '--no-ff', '-m', 'Merge work', 'work');
}
if (process.env.FAKE_CLAUDE_HANG) setInterval(() => {}, 1000);
process.stdout.write(readFileSync(process.env.FAKE_CLAUDE_TRACE, 'utf8'));
