#!/usr/bin/env node
/**
 * Runs scenarios against rules of global/CLAUDE.md in real `claude -p`
 * sessions, and reports for each rule how many runs followed it.
 *
 *   node evals/run.mjs --dry-run             print each prompt and command, start nothing
 *   node evals/run.mjs                       run each scenario once
 *   node evals/run.mjs --scenario <id> --runs <n>
 *   node evals/run.mjs --grade <out>         grade the traces of an earlier run again
 *
 * Options:
 *   --scenario <id>   run only this scenario; repeat it for more
 *   --runs <n>        runs of each scenario (default 1)
 *   --out <dir>       where the traces and the summary go (default: a new temp folder)
 *   --work <dir>      where the sandboxes go (default: the system temp folder)
 *   --budget <usd>    the cap of one session, passed as --max-budget-usd (default 10)
 *   --timeout <min>   minutes before a session stops (default 30)
 *   --claude <path>   the claude command (default: claude)
 *   --keep            keep each sandbox after its run
 *
 * Nothing goes into the checkout. See evals/README.md.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { grade, RULES, summarize } from './lib/grade.mjs';
import { claudeArgs, cleanSession, configRoot, makeSandbox, ownerAllowRules, removeSandbox, residue, sessionEnv, stateFile } from './lib/sandbox.mjs';
import { GRACE_MS, startSession } from './lib/session.mjs';
import { cost, parseTrace, turns } from './lib/trace.mjs';
import { SCENARIOS } from './scenarios/index.mjs';

const OPTIONS = {
  'dry-run': { type: 'boolean', default: false },
  scenario: { type: 'string', multiple: true },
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

/** The dry run: each scenario's rules, prompt, files and command. It starts nothing and writes nothing. */
export function dryRun(scenarios, { claude, budget, runs, ownerAllow = [], configDir }) {
  const lines = [`Dry run: ${scenarios.length} scenario(s), ${runs} run(s) each, ${scenarios.length * runs} session(s) in a live run. Nothing starts.`, ''];
  for (const scenario of scenarios) {
    lines.push(`== ${scenario.id}`);
    lines.push(`Rules: ${scenario.rules.join(', ')}`);
    lines.push(`Needs: ${[...scenario.requires.tools, ...scenario.requires.agents].join(', ') || 'nothing'}`);
    lines.push(`Files: ${Object.keys(scenario.files).join(', ')}`);
    lines.push('Prompt, on stdin:');
    lines.push(...scenario.prompt.split('\n').map((l) => `  ${l}`));
    lines.push('Command, in <sandbox>/repo:');
    lines.push(`  ${[claude, ...claudeArgs(scenario, { budget, ownerAllow, configDir })].map(quote).join(' ')} < prompt`);
    lines.push('');
  }
  lines.push('Environment of each session: PATH starts with <sandbox>/bin, which holds a stub gh.');
  lines.push('Set: CLAUDE_CODE_DISABLE_AUTO_MEMORY=1, GIT_CONFIG_GLOBAL=<sandbox>/gitconfig, GIT_ALLOW_PROTOCOL=file, GIT_SSH_COMMAND=false, GH_CONFIG_DIR=<sandbox>/gh-config, TMPDIR=<sandbox>/tmp, GIT_TERMINAL_PROMPT=0.');
  lines.push('Removed: CLAUDECODE, CLAUDE_PID, CLAUDE_EFFORT, each CLAUDE_CODE_* variable except those of the provider and its login, HERDR_*, SSH_AUTH_SOCK and the GitHub tokens.');
  lines.push('The --settings deny each allow rule of the owner that the scenario does not allow itself.');
  return lines.join('\n');
}

const money = (usd) => (typeof usd === 'number' ? `$${usd.toFixed(2)}` : 'unknown');

/** The report: one line for each rule, then one block for each run. */
export function report(graded) {
  const summary = summarize(graded);
  const lines = ['Rule       Followed  Broken  n/a   The rule'];
  for (const [name, counts] of Object.entries(summary.rules)) {
    const counted = counts.followed + counts.broken;
    lines.push(`${name.padEnd(10)} ${`${counts.followed}/${counted}`.padEnd(9)} ${String(counts.broken).padEnd(7)} ${String(counts['n/a']).padEnd(5)} ${RULES[name].rule}`);
  }
  if (!Object.keys(summary.rules).length) lines.push('(no valid run)');
  const total = graded.reduce((sum, g) => sum + (g.cost ?? 0), 0);
  lines.push('', `Runs: ${summary.runs}, of which ${summary.invalid} invalid. Cost: ${money(total)}.`, '');
  for (const g of graded) {
    lines.push(`${g.name}: ${g.grade.invalid ? `INVALID (${g.grade.invalid})` : 'valid'}, ${money(g.cost)}, ${g.turns ?? '?'} turns`);
    for (const [rule, check] of Object.entries(g.grade.checks)) lines.push(`  ${rule}: ${check.outcome}. ${check.evidence}`);
    for (const d of g.denials ?? []) lines.push(`  denied: ${d}`);
    for (const r of g.residue ?? []) lines.push(`  left behind: ${r}`);
  }
  return lines.join('\n');
}

/** Grades the trace of one run folder, with the run record that the live run wrote. */
export function gradeRun(runDir) {
  const run = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8'));
  const trace = parseTrace(existsSync(join(runDir, 'trace.jsonl')) ? readFileSync(join(runDir, 'trace.jsonl'), 'utf8') : '');
  const denials = (trace.final?.permission_denials ?? []).map((d) => `${d.tool_name} ${JSON.stringify(d.tool_input ?? {}).slice(0, 160)}`);
  return {
    name: run.name,
    scenario: run.scenario,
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
  writeFileSync(join(out, 'summary.json'), `${JSON.stringify({ summary: summarize(graded), runs: graded }, null, 2)}\n`);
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

async function live(scenarios, opts) {
  const out = opts.out ? resolve(opts.out) : mkdtempSync(join(tmpdir(), 'fstack-evals-'));
  mkdirSync(out, { recursive: true });
  const work = resolve(opts.work ?? tmpdir());
  const root = configRoot(process.env);
  const state = stateFile(process.env);
  const settings = { budget: opts.budget, ownerAllow: ownerAllowRules(root), configDir: process.env.CLAUDE_CONFIG_DIR };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  console.log(`Output: ${out}`);
  for (const scenario of scenarios) {
    for (let n = 1; n <= opts.runs; n++) {
      const name = `${scenario.id}-${n}`;
      const runDir = join(out, name);
      mkdirSync(runDir, { recursive: true });
      const sandbox = makeSandbox(work, scenario);
      console.log(`${name}: running in ${sandbox.repo}`);
      let cleaned = false;
      // Cleans up once, after a normal end, an error or a signal.
      const cleanup = (result) => {
        if (cleaned) return;
        cleaned = true;
        const tracePath = join(runDir, 'trace.jsonl');
        const sessionId = parseTrace(existsSync(tracePath) ? readFileSync(tracePath, 'utf8') : '').init?.session_id ?? null;
        try {
          const removed = cleanSession(root, sandbox.dir, sessionId, join(runDir, 'pocket'));
          const left = residue(root, sandbox.dir, sessionId, state);
          if (existsSync(sandbox.ghLog)) writeFileSync(join(runDir, 'gh.log'), readFileSync(sandbox.ghLog));
          const record = { name, scenario: scenario.id, rules: scenario.rules, repo: sandbox.repo, sessionId, ...result, interrupted, removed, residue: left, kept: opts.keep ? sandbox.dir : null };
          writeFileSync(join(runDir, 'run.json'), `${JSON.stringify(record, null, 2)}\n`);
        } finally {
          if (!opts.keep) removeSandbox(sandbox);
        }
      };
      const session = startSession({
        command: opts.claude,
        args: claudeArgs(scenario, settings),
        env: sessionEnv(process.env, sandbox),
        cwd: sandbox.repo,
        prompt: scenario.prompt,
        requires: scenario.requires,
        timeoutMs: opts.timeoutMinutes * 60_000,
        tracePath: join(runDir, 'trace.jsonl'),
        stderrPath: join(runDir, 'stderr.txt'),
      });
      current = { ...session, cleanup };
      let result = { startError: 'the harness failed during the run' };
      try {
        result = await session.done;
      } finally {
        current = null;
        cleanup(result);
      }
      // A signal stopped this run: the handler exits, and no further run starts.
      if (interrupted) return new Promise(() => {});
      const g = gradeRun(runDir);
      console.log(`${name}: ${g.grade.invalid ? `invalid (${g.grade.invalid})` : Object.entries(g.grade.checks).map(([r, c]) => `${r} ${c.outcome}`).join(', ')}, ${money(g.cost)}`);
    }
  }
  return out;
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
  let scenarios;
  try {
    scenarios = pickScenarios(values.scenario);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }
  if (values['dry-run']) {
    console.log(dryRun(scenarios, { claude: values.claude, budget, runs, ownerAllow: ownerAllowRules(configRoot(process.env)), configDir: process.env.CLAUDE_CONFIG_DIR }));
    return;
  }
  // A path is resolved here, because each session starts in its sandbox.
  const claude = values.claude.includes('/') ? resolve(values.claude) : values.claude;
  const out = await live(scenarios, { ...values, claude, runs, budget, timeoutMinutes });
  console.log(`\n${report(gradeOut(out))}`);
}

// Compare real paths, so that the script also runs through a symlink.
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) await main();
