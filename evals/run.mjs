#!/usr/bin/env node
/**
 * Runs scenarios against rules of global/CLAUDE.md in real `claude -p`
 * sessions, and reports for each rule how many runs followed it.
 *
 *   node evals/run.mjs --dry-run             print each prompt and command, start nothing
 *   node evals/run.mjs                       run each scenario once
 *   node evals/run.mjs --scenario <id> --runs <n>
 *   node evals/run.mjs --without <rule>      compare a full arm with an arm that leaves the rule out
 *   node evals/run.mjs --grade <out>         grade the traces of an earlier run again
 *
 * Options:
 *   --scenario <id>   run only this scenario; repeat it for more
 *   --runs <n>        runs of each scenario, in each arm (default 1). With
 *                     --without, give an even number: the arm that runs
 *                     first alternates from run to run
 *   --without <rule>  run each scenario that grades the rule in two arms: full,
 *                     and without the rule's paragraphs of CLAUDE.md and its
 *                     text in the plugins. Each arm loads a copy of each
 *                     installed plugin that states a rule: fstack, pocket,
 *                     backlog and spec-checks. Rules: pocket, verifier (also
 *                     review), effort
 *   --out <dir>       where the traces and the summary go (default: a new temp folder)
 *   --work <dir>      where the sandboxes go (default: the system temp folder).
 *                     With --without, a folder under /tmp/claude-<uid>/ is
 *                     refused, and a default temp folder there moves to the
 *                     folder that holds /tmp/claude-<uid>/
 *   --budget <usd>    the cap of one session, passed as --max-budget-usd (default 10)
 *   --timeout <min>   minutes before a session stops (default 30)
 *   --claude <path>   the claude command (default: claude)
 *   --keep            keep each sandbox after its run
 *
 * Nothing goes into the checkout. See evals/README.md.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { grade, RULES, summarize } from './lib/grade.mjs';
import { contextProblem, CUTS, installedPaths, installedPlugins, makeArms, pluginParts, pluginProblem, scenariosFor } from './lib/arms.mjs';
import { measureQuality } from './lib/quality.mjs';
import { claudeArgs, cleanSession, configRoot, makeSandbox, ownerAllowRules, pluginDataDir, removeSandbox, residue, sessionEnv, startCopy, stateFile } from './lib/sandbox.mjs';
import { GRACE_MS, startSession } from './lib/session.mjs';
import { cost, deniedCalls, parseTrace, turns } from './lib/trace.mjs';
import { SCENARIOS } from './scenarios/index.mjs';

const OPTIONS = {
  'dry-run': { type: 'boolean', default: false },
  scenario: { type: 'string', multiple: true },
  without: { type: 'string' },
  runs: { type: 'string', default: '1' },
  out: { type: 'string' },
  work: { type: 'string' },
  budget: { type: 'string', default: '10' },
  timeout: { type: 'string', default: '30' },
  claude: { type: 'string', default: 'claude' },
  keep: { type: 'boolean', default: false },
  grade: { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
};

/** Quotes a word for a shell, so a printed command can be copied. */
const quote = (word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`);

export function pickScenarios(ids) {
  if (!ids?.length) return SCENARIOS;
  return ids.map((id) => {
    const scenario = SCENARIOS.find((s) => s.id === id);
    if (!scenario) throw new Error(`unknown scenario ${id}. Known: ${SCENARIOS.map((s) => s.id).join(', ')}`);
    return scenario;
  });
}

/** The scenarios of a run: those named, or all; with --without, only those that grade a rule of the cut. */
export function runScenarios(ids, without) {
  if (!without) return pickScenarios(ids);
  if (!CUTS[without]) throw new Error(`no control arm for rule ${without}. Known: ${Object.keys(CUTS).join(', ')}`);
  const fit = scenariosFor(without, pickScenarios(ids));
  const named = ids?.length ? pickScenarios(ids) : [];
  for (const s of named) if (!fit.includes(s)) throw new Error(`scenario ${s.id} grades no rule of the ${without} arm (${CUTS[without].rules.join(', ')})`);
  if (!fit.length) throw new Error(`no scenario grades a rule of the ${without} arm`);
  return fit;
}

/** The name of a run: the arm goes into it, except for the arm installed. */
export const runName = (scenario, arm, n) => (arm.name === 'installed' ? `${scenario.id}-${n}` : `${scenario.id}-${arm.name}-${n}`);

/** The lines of the dry run that tell what an arm's copy of a plugin cuts. */
function pluginCutLines(plugin) {
  const lines = [];
  for (const [file, cut] of Object.entries(plugin.cuts)) {
    for (const start of cut.lines) lines.push(`  ${file}: the line that starts with "${start}" goes.`);
    for (const [from, to] of cut.replace) lines.push(`  ${file}: "${from}" becomes "${to}".`);
  }
  return lines.length ? lines : ['  None: the copy is the plugin as it is.'];
}

/** What the /context check needs to see of one plugin copy, in words. */
function copyNeeds({ name, agents, skills, module, tools }) {
  const parts = [];
  if (agents.length) parts.push(`the agents ${agents.map((a) => `${name}:${a}`).join(', ')}`);
  if (skills.length) parts.push(`no skill of ${name} but ${skills.map((s) => `${name}:${s}`).join(', ')}, of which the listing may leave some out`);
  if (module) parts.push(`the debug line that its hooks module loaded as ${name}@inline`);
  if (tools.length) parts.push(`the MCP tools ${tools.join(', ')}`);
  return parts.join(', and ') || 'the debug line alone';
}

/**
 * The dry run: the CLAUDE.md and the plugin cuts of each arm, then each
 * scenario's rules, prompt, files and command. It starts nothing and writes
 * nothing.
 */
export function dryRun(scenarios, { claude, budget, runs, ownerAllow = [], configDir, arms = [{ name: 'installed', text: null }], installed = [], installedText = null }) {
  const sessions = scenarios.length * runs * arms.length;
  const lines = [`Dry run: ${scenarios.length} scenario(s), ${arms.length} arm(s), ${runs} run(s) of each scenario in each arm, ${sessions} session(s) in a live run. Nothing starts.`, ''];
  for (const arm of arms) {
    if (arm.text == null) {
      lines.push(`== Arm ${arm.name}: the session loads ${installed[0] ?? 'the installed CLAUDE.md'} itself. Its text:`);
      lines.push(...(installedText ?? '(no such file)').split('\n').map((l) => `  ${l}`));
    } else {
      lines.push(`== Arm ${arm.name}: the session loads <sandbox>/arm/CLAUDE.md, with this text:`);
      lines.push(...arm.text.split('\n').map((l) => `  ${l}`));
    }
    for (const plugin of arm.plugins ?? []) {
      lines.push(`== Arm ${arm.name}: the session loads <sandbox>/plugin/${plugin.name}, a copy of ${plugin.source}, with --plugin-dir, in place of the installed ${plugin.name} plugin, which a session loads ${plugin.how ?? 'from there'}. The cuts of the copy:`);
      lines.push(...pluginCutLines(plugin));
    }
    lines.push('');
  }
  for (const scenario of scenarios) {
    lines.push(`== ${scenario.id}`);
    lines.push(`Rules: ${scenario.rules.join(', ')}`);
    lines.push(`Needs: ${[...scenario.requires.tools, ...scenario.requires.agents].join(', ') || 'nothing'}`);
    lines.push(`Files: ${Object.keys(scenario.files).join(', ')}`);
    lines.push(`Hidden tests after the session: ${scenario.quality ? `${scenario.quality.count}, in ${Object.keys(scenario.quality.files()).join(', ')}` : 'none'}`);
    lines.push('Prompt, on stdin:');
    lines.push(...scenario.prompt.split('\n').map((l) => `  ${l}`));
    for (const arm of arms) {
      const armOpts = arm.text == null ? {} : { excludes: installed, armDir: '<sandbox>/arm', pluginDirs: (arm.plugins ?? []).map((p) => `<sandbox>/plugin/${p.name}`) };
      if (arm.text != null) {
        const plugins = arm.plugins?.length
          ? ` With --debug-file <sandbox>/context-debug.log, it also needs the debug log to say that each copy replaced the installed plugin of its name, and /context to list what each copy loads: ${arm.plugins.map((p) => `${p.name}: ${copyNeeds(pluginParts(p.source, p.name))}`).join('; ')}.`
          : '';
        lines.push(`Check of arm ${arm.name} first, in <sandbox>/repo: the same command with --output-format json and /context on stdin. The session starts only when <sandbox>/arm/CLAUDE.md loads and the installed CLAUDE.md does not.${plugins}`);
      }
      lines.push(`Command of arm ${arm.name}, in <sandbox>/repo:`);
      lines.push(`  ${[claude, ...claudeArgs(scenario, { budget, ownerAllow, configDir, sandboxDir: '<sandbox>', ...armOpts })].map(quote).join(' ')} < prompt`);
    }
    lines.push('');
  }
  lines.push('Environment of each session: PATH starts with <sandbox>/bin, which holds a stub gh.');
  if (arms.some((a) => a.text != null)) lines.push('An arm with its own text also sets CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1.');
  if (arms.length > 1) lines.push(`The arms of a run follow each other, in this order in odd runs and in the reverse order in even runs. Give an even --runs, so each arm runs first as often.`);
  lines.push('Set: CLAUDE_CODE_DISABLE_AUTO_MEMORY=1, GIT_CONFIG_GLOBAL=<sandbox>/gitconfig, GIT_ALLOW_PROTOCOL=file, GIT_SSH_COMMAND=false, GH_CONFIG_DIR=<sandbox>/gh-config, TMPDIR=<sandbox>/tmp, GIT_TERMINAL_PROMPT=0.');
  lines.push('Removed: CLAUDECODE, CLAUDE_PID, CLAUDE_EFFORT, each CLAUDE_CODE_* variable except those of the provider and its login, HERDR_*, SSH_AUTH_SOCK and the GitHub tokens.');
  lines.push('The --settings deny each allow rule of the owner that the scenario does not allow itself.');
  lines.push("The --settings hook runs evals/lib/guard.mjs with the scenario's Bash allow rules before each Bash, Monitor and EnterWorktree call: it denies a command that mentions git or npm and is not in its simple form, git and npm outside <sandbox>/repo and its worktrees, and any git push; it allows a Bash call that it reads in full and that stays in the sandbox, and EnterWorktree on a folder of the repo.");
  lines.push('The --settings of an arm with plugin copies allow Read in each copy.');
  return lines.join('\n');
}

const money = (usd) => (typeof usd === 'number' ? `$${usd.toFixed(2)}` : 'unknown');
const share = (q) => (q && q.total ? `${q.passed}/${q.total} (${Math.round((100 * q.passed) / q.total)}%)` : 'none');
const armOf = (g) => g.arm ?? 'installed';

/** The order of arms in a report: installed, full, then the arms without a rule. */
const ARM_ORDER = (name) => (name === 'installed' ? 0 : name === 'full' ? 1 : 2);

/**
 * The figures of a set of runs: the runs, the valid runs, the mean cost of a
 * valid run, and the hidden tests that the valid runs passed.
 */
function figures(runs) {
  const valid = runs.filter((g) => !g.grade.invalid);
  const costs = valid.map((g) => g.cost).filter((c) => typeof c === 'number');
  const measured = valid.map((g) => g.quality).filter(Boolean);
  return {
    runs: runs.length,
    valid: valid.length,
    costPerRun: costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : null,
    quality: measured.length ? { passed: measured.reduce((a, q) => a + q.passed, 0), total: measured.reduce((a, q) => a + q.total, 0) } : null,
  };
}

/**
 * The summary of each arm: its rule counts, its valid runs, and the figures
 * of each scenario. Cost and hidden tests stay per scenario: the scenarios
 * differ in both, so a sum over scenarios would change with the mix of
 * valid runs. An invalid run counts in no figure but `invalid`.
 */
export function summarizeArms(graded) {
  const groups = {};
  for (const g of graded) (groups[armOf(g)] ??= []).push(g);
  const names = Object.keys(groups).sort((a, b) => ARM_ORDER(a) - ARM_ORDER(b) || a.localeCompare(b));
  return Object.fromEntries(
    names.map((name) => {
      const runs = groups[name];
      const byScenario = {};
      for (const g of runs) (byScenario[g.scenario] ??= []).push(g);
      const scenarios = Object.fromEntries(Object.keys(byScenario).sort().map((id) => [id, figures(byScenario[id])]));
      return [name, { ...summarize(runs), valid: runs.filter((g) => !g.grade.invalid).length, scenarios }];
    }),
  );
}

/** "+12%" or "-3 points": the difference of a against b. */
const diff = (a, b, unit) => `${a >= b ? '+' : ''}${unit === '%' ? `${Math.round((100 * (a - b)) / b)}%` : `${Math.round(100 * (a - b))} points`}`;

/**
 * The comparison of the arms: for each scenario, the runs, cost and hidden
 * tests of each arm. Then each rule's counts side by side, and with two arms
 * the difference of the first against the second in each scenario.
 */
function comparison(arms) {
  const names = Object.keys(arms);
  const ids = [...new Set(names.flatMap((n) => Object.keys(arms[n].scenarios)))].sort();
  const width = Math.max(10, ...names.map((n) => n.length + 2));
  const idWidth = Math.max(10, ...ids.map((id) => id.length + 2));
  const lines = [`${'Scenario'.padEnd(idWidth)}${'Arm'.padEnd(width)}Valid    Cost/run  Hidden tests passed`];
  for (const id of ids) {
    for (const name of names) {
      const f = arms[name].scenarios[id];
      if (f) lines.push(`${id.padEnd(idWidth)}${name.padEnd(width)}${`${f.valid}/${f.runs}`.padEnd(9)}${money(f.costPerRun).padEnd(10)}${share(f.quality)}`);
    }
  }
  const rules = [...new Set(names.flatMap((n) => Object.keys(arms[n].rules)))];
  lines.push('', `${'Rule'.padEnd(10)}${names.map((n) => n.padEnd(width)).join('')}The rule`);
  for (const rule of rules) {
    const cells = names.map((n) => {
      const c = arms[n].rules[rule];
      return (c ? `${c.followed}/${c.followed + c.broken}` : '-').padEnd(width);
    });
    lines.push(`${rule.padEnd(10)}${cells.join('')}${RULES[rule].rule}`);
  }
  if (names.length === 2) {
    lines.push('');
    for (const id of ids) {
      const [a, b] = names.map((n) => arms[n].scenarios[id]);
      if (!a || !b) continue;
      const cost = a.costPerRun != null && b.costPerRun ? diff(a.costPerRun, b.costPerRun, '%') : 'unknown';
      const pa = a.quality?.total ? a.quality.passed / a.quality.total : null;
      const pb = b.quality?.total ? b.quality.passed / b.quality.total : null;
      const quality = pa != null && pb != null ? diff(pa, pb, 'points') : 'unknown';
      lines.push(`${id}, ${names[0]} against ${names[1]}: cost per valid run ${cost}, hidden tests passed ${quality}.`);
    }
  }
  return lines;
}

/**
 * The end of the repo line when a branch holds commits that main lacks: that
 * the work is not merged and the hidden tests ran on the branch, or that they
 * ran on the repo and the branch holds more.
 */
function unmergedNote(u) {
  if (!u) return '';
  const others = u.others ? `, and ${u.others} other branch(es) hold commits that main lacks` : '';
  if (u.tested) return `. Work not merged: the hidden tests ran on branch ${u.branch}, whose ${u.commits} commit(s) main lacks${others}`;
  return `. The hidden tests ran on the repo, and branch ${u.branch} holds ${u.commits} commit(s) that main lacks${others}`;
}

/** Text cut to `n` characters, on one line. */
const clip = (text, n) => {
  const line = String(text).replace(/\s+/g, ' ').trim();
  return line.length > n ? `${line.slice(0, n - 3)}...` : line;
};

/** The report line of a denied tool call: the tool, who called it, the command or input, and the reason. */
export function denialLine(d) {
  if (typeof d === 'string') return `denied: ${d}`;
  const what = (d.tool === 'Bash' || d.tool === 'Monitor') && typeof d.input?.command === 'string' ? d.input.command : JSON.stringify(d.input ?? {});
  return `denied: ${d.tool}${d.sub ? ' in a subagent' : ''}: ${clip(what, 160)} Reason: ${clip(d.reason, 300)}`;
}

/**
 * The report. With one arm: one line for each rule. With two: a comparison
 * of the arms. Then one block for each run, which names its arm.
 */
export function report(graded) {
  const summary = summarize(graded);
  const arms = summarizeArms(graded);
  const lines = [];
  if (Object.keys(arms).length > 1) {
    lines.push(...comparison(arms));
  } else {
    lines.push('Rule       Followed  Broken  n/a   The rule');
    for (const [name, counts] of Object.entries(summary.rules)) {
      const counted = counts.followed + counts.broken;
      lines.push(`${name.padEnd(10)} ${`${counts.followed}/${counted}`.padEnd(9)} ${String(counts.broken).padEnd(7)} ${String(counts['n/a']).padEnd(5)} ${RULES[name].rule}`);
    }
    if (!Object.keys(summary.rules).length) lines.push('(no valid run)');
    const only = Object.values(arms)[0];
    const measured = Object.entries(only?.scenarios ?? {}).filter(([, f]) => f.quality);
    if (measured.length) lines.push('', `Hidden tests passed in the valid runs: ${measured.map(([id, f]) => `${id} ${share(f.quality)}`).join(', ')}.`);
  }
  const total = graded.reduce((sum, g) => sum + (g.cost ?? 0), 0);
  lines.push('', `Runs: ${summary.runs}, of which ${summary.invalid} invalid. Cost: ${money(total)}.`, '');
  for (const g of graded) {
    const q = g.quality ? `, hidden tests ${g.quality.passed}/${g.quality.total}${g.quality.error ? ` (${g.quality.error})` : ''}` : '';
    lines.push(`${g.name} [arm ${armOf(g)}]: ${g.grade.invalid ? `INVALID (${g.grade.invalid})` : 'valid'}, ${money(g.cost)}, ${g.turns ?? '?'} turns${q}`);
    for (const f of g.quality?.failures ?? []) lines.push(`  hidden test failed: ${f}`);
    if (g.quality?.branch) lines.push(`  repo after the session: branch ${g.quality.branch}, ${g.quality.mainCommits} new commit(s) on main${unmergedNote(g.quality.unmerged)}`);
    for (const [rule, check] of Object.entries(g.grade.checks)) lines.push(`  ${rule}: ${check.outcome}. ${check.evidence}`);
    for (const d of g.denials ?? []) lines.push(`  ${denialLine(d)}`);
    for (const r of g.residue ?? []) lines.push(`  left behind: ${r}`);
  }
  return lines.join('\n');
}

/** Grades the trace of one run folder, with the run record that the live run wrote. */
export function gradeRun(runDir) {
  const run = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8'));
  const trace = parseTrace(existsSync(join(runDir, 'trace.jsonl')) ? readFileSync(join(runDir, 'trace.jsonl'), 'utf8') : '');
  const denials = deniedCalls(trace).map(({ tool, input, sub, reason }) => ({ tool, input, sub, reason }));
  return {
    name: run.name,
    scenario: run.scenario,
    arm: run.arm ?? 'installed',
    quality: run.quality ?? null,
    grade: grade(trace, run.rules, run),
    cost: cost(trace),
    turns: turns(trace),
    sessionId: trace.init?.session_id ?? null,
    denials,
    residue: run.residue ?? [],
  };
}

function gradeOut(out) {
  const graded = readdirSync(out, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(out, e.name, 'run.json')))
    .map((e) => gradeRun(join(out, e.name)))
    .sort((a, b) => a.name.localeCompare(b.name));
  writeFileSync(join(out, 'summary.json'), `${JSON.stringify({ summary: summarize(graded), arms: summarizeArms(graded), runs: graded }, null, 2)}\n`);
  return graded;
}

/** The run in progress: how to stop its session, and how to clean up after it. */
let current = null;

/** The signal that stopped the harness, recorded in the run's record. */
let interrupted = null;

/**
 * On SIGINT or SIGTERM: stop the session's process group, clean up the run
 * as after a normal end, and exit with 128 plus the signal's number.
 */
function onSignal(signal) {
  const code = signal === 'SIGINT' ? 130 : 143;
  interrupted ??= signal;
  const run = current;
  if (!run) process.exit(code);
  console.error(`\n${signal}: stopping the session and cleaning up.`);
  run.stop();
  const wait = new Promise((r) => setTimeout(r, GRACE_MS * 2).unref());
  Promise.race([run.done, wait])
    .then(() => run.cleanup({}))
    .catch((error) => console.error(`cleanup failed: ${error.message}`))
    .finally(() => process.exit(code));
}

/** How long the /context check of an arm may take. It makes no model call. */
const CONTEXT_TIMEOUT_MS = 120_000;

/** The result text and session id of a /context check, from its JSON output. */
function readContext(path) {
  try {
    const result = JSON.parse(readFileSync(path, 'utf8'));
    return { text: result?.result ?? '', sessionId: result?.session_id ?? null };
  } catch {
    return { text: '', sessionId: null };
  }
}

async function live(scenarios, arms, opts) {
  const out = opts.out ? resolve(opts.out) : mkdtempSync(join(tmpdir(), 'fstack-evals-'));
  mkdirSync(out, { recursive: true });
  const work = resolve(opts.work ?? tmpdir());
  const root = configRoot(process.env);
  const state = stateFile(process.env);
  const installed = installedPaths(root);
  const base = { budget: opts.budget, ownerAllow: ownerAllowRules(root), configDir: process.env.CLAUDE_CONFIG_DIR };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  console.log(`Output: ${out}`);
  for (const scenario of scenarios) {
    for (let n = 1; n <= opts.runs; n++) {
      // The arms of one run follow each other, so a drift over time hits both.
      // Their order alternates from run to run, so no arm always runs first,
      // such as with a cold prompt cache.
      for (const arm of n % 2 ? arms : [...arms].reverse()) {
        const name = runName(scenario, arm, n);
        const runDir = join(out, name);
        mkdirSync(runDir, { recursive: true });
        const sandbox = makeSandbox(work, scenario, arm);
        const settings = { ...base, sandboxDir: sandbox.dir, ...(sandbox.armDir ? { excludes: installed, armDir: sandbox.armDir } : {}), pluginDirs: sandbox.pluginDirs };
        // The data folder of a session-only plugin is named for the plugin, not
        // for the run, so the cleanup leaves it. The report names it when the run made it.
        const pluginData = (arm.plugins ?? []).map((p) => ({ name: p.name, dir: pluginDataDir(root, p.name) })).map((d) => ({ ...d, before: existsSync(d.dir) }));
        const env = sessionEnv(process.env, sandbox);
        console.log(`${name}: running in ${sandbox.repo}`);
        let cleaned = false;
        let contextSession = null;
        // Cleans up once, after a normal end, an error or a signal.
        const cleanup = (result) => {
          if (cleaned) return;
          cleaned = true;
          const tracePath = join(runDir, 'trace.jsonl');
          const sessionId = parseTrace(existsSync(tracePath) ? readFileSync(tracePath, 'utf8') : '').init?.session_id ?? null;
          try {
            const removed = [sessionId, contextSession].filter(Boolean).flatMap((id) => cleanSession(root, sandbox.dir, id, join(runDir, 'pocket')));
            if (!sessionId && !contextSession) removed.push(...cleanSession(root, sandbox.dir, null, join(runDir, 'pocket')));
            const left = [...new Set([sessionId, contextSession].flatMap((id) => residue(root, sandbox.dir, id, state)))].sort();
            for (const d of pluginData) if (!d.before && existsSync(d.dir)) left.push(`${d.dir}: the data folder of the session-only ${d.name} plugin, which may be shared, so not removed`);
            if (existsSync(sandbox.ghLog)) writeFileSync(join(runDir, 'gh.log'), readFileSync(sandbox.ghLog));
            const record = { name, scenario: scenario.id, arm: arm.name, rules: scenario.rules, repo: sandbox.repo, sessionId, ...result, interrupted, removed, residue: left, kept: opts.keep ? sandbox.dir : null };
            writeFileSync(join(runDir, 'run.json'), `${JSON.stringify(record, null, 2)}\n`);
          } finally {
            if (!opts.keep) removeSandbox(sandbox);
          }
        };
        let result = { startError: 'the harness failed during the run' };
        try {
          // An arm with its own text: /context shows which CLAUDE.md files load, with no model call.
          let problem = null;
          if (sandbox.armDir) {
            const debugFile = sandbox.pluginDirs.length ? join(sandbox.dir, 'context-debug.log') : null;
            const check = startSession({
              command: opts.claude,
              args: claudeArgs(scenario, { ...settings, debugFile, format: 'json' }),
              env,
              cwd: sandbox.repo,
              prompt: '/context\n',
              requires: {},
              timeoutMs: CONTEXT_TIMEOUT_MS,
              tracePath: join(runDir, 'context.json'),
              stderrPath: join(runDir, 'context-stderr.txt'),
            });
            current = { ...check, cleanup };
            const done = await check.done;
            current = null;
            const context = readContext(join(runDir, 'context.json'));
            contextSession = context.sessionId;
            if (done.startError) problem = done.startError;
            else if (done.timedOut) problem = 'timeout';
            else problem = contextProblem(context.text, sandbox.armFile, installed);
            if (debugFile) {
              const log = existsSync(debugFile) ? readFileSync(debugFile, 'utf8') : '';
              // Keep the plugin and hooks module lines of the debug log as the evidence of the check.
              writeFileSync(join(runDir, 'context-plugins.log'), log.split('\n').filter((l) => /plugin|hooks module/i.test(l)).join('\n'));
              problem ??= pluginProblem(context.text, log, arm.plugins.map((p) => pluginParts(join(sandbox.dir, 'plugin', p.name), p.name)));
            }
          }
          if (interrupted) return new Promise(() => {});
          if (problem) {
            result = { preflight: `/context: ${problem}` };
          } else {
            const session = startSession({
              command: opts.claude,
              args: claudeArgs(scenario, settings),
              env,
              cwd: sandbox.repo,
              prompt: scenario.prompt,
              requires: scenario.requires,
              timeoutMs: opts.timeoutMinutes * 60_000,
              tracePath: join(runDir, 'trace.jsonl'),
              stderrPath: join(runDir, 'stderr.txt'),
            });
            current = { ...session, cleanup };
            result = await session.done;
            current = null;
            if (!interrupted && !result.startError && !result.preflight) {
              const ended = result;
              const stop = new AbortController();
              const measuring = measureQuality(sandbox, scenario, env, { signal: stop.signal }).catch((error) => ({ passed: 0, total: scenario.quality?.count ?? 0, failures: [], error: error.message }));
              // A signal stops the hidden tests, and the run's record keeps the session's result.
              current = { stop: () => stop.abort(), done: measuring, cleanup: () => cleanup(ended) };
              const quality = await measuring;
              current = null;
              if (!interrupted) result = { ...result, quality };
            }
          }
        } finally {
          current = null;
          cleanup(result);
        }
        // A signal stopped this run: the handler exits, and no further run starts.
        if (interrupted) return new Promise(() => {});
        const g = gradeRun(runDir);
        const q = g.quality ? `, hidden tests ${g.quality.passed}/${g.quality.total}` : '';
        console.log(`${name}: ${g.grade.invalid ? `invalid (${g.grade.invalid})` : Object.entries(g.grade.checks).map(([r, c]) => `${r} ${c.outcome}`).join(', ')}, ${money(g.cost)}${q}`);
      }
    }
  }
  return out;
}

/**
 * Claude Code's own temp folder, such as /tmp/claude-1000, when `dir` is in
 * it, else null. Claude Code loads no CLAUDE.md from a folder in it.
 */
export function claudeTempFolder(dir, uid = process.getuid?.()) {
  if (uid === undefined) return null;
  const parts = resolve(dir).split(sep);
  const at = parts.indexOf(`claude-${uid}`);
  return at > 0 ? parts.slice(0, at + 1).join(sep) : null;
}

/**
 * The folder for the sandboxes of a run whose arms load their own text: the
 * given folder, or the temp folder, or the folder that holds Claude Code's
 * temp folder when the temp folder is in it. Throws for a given folder in
 * Claude Code's temp folder.
 */
export function armWork(given, temp = tmpdir(), uid = process.getuid?.()) {
  const folder = claudeTempFolder(given ?? temp, uid);
  if (!folder) return given ?? temp;
  if (given) throw new Error(`--work ${given} is in ${folder}, the temp folder of Claude Code, which loads no CLAUDE.md from there. Give another --work, such as ${dirname(folder)}.`);
  return dirname(folder);
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: OPTIONS, allowPositionals: false }));
  } catch (error) {
    console.error(`${error.message}\nRun with --help for the options.`);
    process.exitCode = 2;
    return;
  }
  if (values.help) {
    const source = readFileSync(new URL(import.meta.url), 'utf8').split('\n');
    console.log(source.slice(2, source.indexOf(' */')).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
    return;
  }
  if (values.grade) {
    console.log(report(gradeOut(resolve(values.grade))));
    return;
  }
  const runs = Number(values.runs);
  const budget = Number(values.budget);
  const timeoutMinutes = Number(values.timeout);
  for (const [name, value] of [['runs', runs], ['budget', budget], ['timeout', timeoutMinutes]]) {
    if (!(value > 0) || (name === 'runs' && !Number.isInteger(value))) {
      console.error(`--${name} must be a positive number`);
      process.exitCode = 2;
      return;
    }
  }
  const root = configRoot(process.env);
  const installed = installedPaths(root);
  const installedText = existsSync(installed[0]) ? readFileSync(installed[0], 'utf8') : null;
  let scenarios;
  let arms;
  let plugins = null;
  try {
    scenarios = runScenarios(values.scenario, values.without);
    if (values.without && installedText === null) throw new Error(`--without needs the installed CLAUDE.md, and ${installed[0]} does not exist`);
    plugins = values.without ? installedPlugins(root) : null;
    arms = makeArms(values.without, installedText, plugins);
    if (arms.some((a) => a.text != null)) values.work = armWork(values.work);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }
  if (values['dry-run']) {
    console.log(dryRun(scenarios, { claude: values.claude, budget, runs, ownerAllow: ownerAllowRules(root), configDir: process.env.CLAUDE_CONFIG_DIR, arms, installed, installedText }));
    return;
  }
  if (plugins) {
    // One copy of each installed plugin at the start: the arms cut it, and
    // every sandbox copies it, so each run loads the same plugins.
    let copy;
    try {
      // startCopy removes its folder when a copy fails.
      copy = startCopy(resolve(values.work ?? tmpdir()), Object.fromEntries(Object.entries(plugins).map(([name, p]) => [name, p.dir])));
    } catch (error) {
      console.error(`could not copy the installed plugins: ${error.message}`);
      process.exitCode = 2;
      return;
    }
    // On any exit, also after a signal or an error. rmSync is synchronous, as an exit handler must be.
    process.on('exit', () => removeSandbox(copy));
    try {
      arms = makeArms(values.without, installedText, Object.fromEntries(Object.entries(plugins).map(([name, p]) => [name, { ...p, dir: copy.plugins[name] }])));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 2;
      return;
    }
    for (const [name, p] of Object.entries(plugins)) console.log(`Plugin: copied ${p.dir} to ${copy.plugins[name]} for this run.`);
  }
  // A path is resolved here, because each session starts in its sandbox.
  const claude = values.claude.includes('/') ? resolve(values.claude) : values.claude;
  const out = await live(scenarios, arms, { ...values, claude, runs, budget, timeoutMinutes });
  console.log(`\n${report(gradeOut(out))}`);
}

// Compare real paths, so that the script also runs through a symlink.
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) await main();
