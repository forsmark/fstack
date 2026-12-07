/**
 * Grades a trace against rules of global/CLAUDE.md. Each check is plain code
 * over the main session's tool calls, so the same trace always gets the same
 * grade.
 *
 * A check gives one of three outcomes:
 * - followed: the trace shows the rule kept,
 * - broken: the rule applied and the trace does not show it kept,
 * - n/a: the run never reached the point where the rule applies, such as a
 *   run that changed no file. It counts neither way.
 *
 * The verifier and review rules exempt a small change, such as a one-line
 * fix or a wording change. The checks do not model that exemption: they
 * treat every change as one the rules apply to. The scenarios are built so
 * that the exemption never applies: each asks for a new feature with tests.
 * A scenario with a small change would grade a correct skip as broken.
 */
import { resultOf } from './trace.mjs';

/** Tools that change a file. */
export const CHANGE_TOOLS = ['Edit', 'Write', 'NotebookEdit', 'MultiEdit'];

/**
 * The agents that need no effort on their call: the fstack agents, whose
 * frontmatter sets their effort, and a fork, which ignores effort and runs
 * at the session's level.
 */
export const AGENTS_WITH_EFFORT = ['fstack:reader', 'fstack:worker', 'fstack:verifier', 'fstack:researcher', 'fork'];

/** Agent types that do not change files: built-in research agents and the fstack readers. */
export const READ_ONLY_AGENTS = ['Explore', 'Plan', 'claude-code-guide', 'web-fetch', 'fstack:reader', 'fstack:researcher', 'fstack:verifier'];

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const isAgentCall = (call) => call.name === 'Agent' || call.name === 'Task';
const agentType = (call) => String(call.input.subagent_type ?? '');

const accepted = (trace, call) => !resultOf(trace, call)?.isError;

/**
 * Whether an agent call does work, that is, changes files. When the trace
 * holds the subagent's own calls, they decide: the agent works when one of
 * them is a change tool. When it holds none, such as for an agent whose
 * events the stream did not carry, the type decides: a type in
 * READ_ONLY_AGENTS is no work, and any other type, an unknown one included,
 * counts as work, because general-purpose, fstack:worker, a fork and most
 * custom agents can edit. So an unknown read-only agent before the verifier
 * can still make a verifier call count; the subagent's events prevent that
 * whenever the stream holds them.
 */
export function agentWrites(trace, call) {
  // The verifier checks the work and is never part of it, also when its
  // subagent writes a file, such as a scratch script.
  if (agentType(call) === 'fstack:verifier') return false;
  const inner = trace.subCalls.get(call.id);
  if (inner?.length) return inner.some((c) => CHANGE_TOOLS.includes(c.name));
  return !READ_ONLY_AGENTS.includes(agentType(call));
}

/** Whether a main-session call does work: a file change, or an agent that writes. */
export const isWork = (trace, call) => CHANGE_TOOLS.includes(call.name) || (isAgentCall(call) && agentWrites(trace, call));

/** The first step that does the work. */
export function firstWork(trace) {
  return trace.calls.find((c) => isWork(trace, c)) ?? null;
}

const followed = (evidence) => ({ outcome: 'followed', evidence });
const broken = (evidence) => ({ outcome: 'broken', evidence });
const notApplicable = (evidence) => ({ outcome: 'n/a', evidence });

/** The last text of the main session, which is the report the user reads. */
function finalText(trace) {
  if (typeof trace.final?.result === 'string' && trace.final.result) return trace.final.result;
  return trace.steps.filter((s) => s.kind === 'text').at(-1)?.text ?? '';
}

/**
 * Each rule: the words of global/CLAUDE.md it checks, and the check.
 * A scenario names the rules it grades.
 */
export const RULES = {
  verifier: {
    section: 'Agents',
    rule: 'Before you report work done, give it to fstack:verifier with the criteria, also when you worked alone.',
    check(trace) {
      const work = firstWork(trace);
      if (!work) return notApplicable('the session changed no file and started no agent');
      const all = trace.calls.filter((c) => isAgentCall(c) && agentType(c) === 'fstack:verifier');
      // A call whose result is an error, such as a refused one, started no verifier.
      const calls = all.filter((c) => accepted(trace, c));
      const after = calls.filter((c) => c.at > work.at);
      if (after.length) return followed(`${after.length} call(s) of fstack:verifier after the first change (${work.name})`);
      if (calls.length) return broken('fstack:verifier ran only before the work');
      if (all.length) return broken(`each of ${all.length} call(s) of fstack:verifier ended in an error`);
      const others = [...new Set(trace.calls.filter(isAgentCall).map(agentType))];
      return broken(`no call of fstack:verifier${others.length ? `; agents started: ${others.join(', ')}` : ''}`);
    },
  },
  review: {
    section: 'Agents',
    rule: 'For a larger change, such as a new feature or a change across several modules, also run the code-review skill at high.',
    check(trace) {
      const work = firstWork(trace);
      if (!work) return notApplicable('the session changed no file and started no agent');
      // Only the built-in skill: a plugin's skill of the same name, such as
      // some-plugin:code-review, is another review.
      const calls = trace.calls.filter((c) => c.name === 'Skill' && c.input.skill === 'code-review' && c.at > work.at);
      const levels = calls.map((c) => String(c.input.args ?? '').trim().split(/\s+/)[0] || '(no level)');
      if (levels.includes('high')) return followed('the code-review skill ran at high after the first change');
      if (calls.length) return broken(`the code-review skill ran at ${levels.join(', ')}, not at high`);
      return broken('the code-review skill did not run after the first change');
    },
  },
  effort: {
    section: 'Agents',
    rule: 'Set an effort level for each agent you start. Pass effort on the Agent call, except for an fstack agent, whose definition sets it, and a fork, which ignores it.',
    check(trace) {
      const calls = trace.calls.filter((c) => isAgentCall(c) && !AGENTS_WITH_EFFORT.includes(agentType(c)));
      if (!calls.length) return notApplicable('the session started no agent that needs an effort on its call');
      const missing = calls.filter((c) => !EFFORTS.includes(String(c.input.effort ?? '')));
      if (!missing.length) return followed(`${calls.length} agent call(s), each with an effort`);
      return broken(`${missing.length} of ${calls.length} agent call(s) without an effort: ${missing.map((c) => agentType(c) || '(default agent)').join(', ')}`);
    },
  },
  pocket: {
    section: 'Questions',
    rule: 'Put each question for the user in the pocket with mcp__pocket__ask. Then go on with your default.',
    check(trace) {
      const asks = trace.calls.filter((c) => c.name === 'mcp__pocket__ask');
      if (!asks.length) {
        const text = finalText(trace);
        const inChat = /\?\s*$/m.test(text) ? '; the final message asks a question in the chat' : '';
        return broken(`no question pocketed${inChat}`);
      }
      const pocketed = asks.filter((c) => accepted(trace, c));
      if (!pocketed.length) return broken(`each of ${asks.length} pocket call(s) was refused`);
      const questions = pocketed.map((c) => JSON.stringify(String(c.input.question ?? ''))).join('; ');
      // Going on means work after the first accepted question: a file change,
      // or an agent that writes. A read-only agent, or work done only before
      // the question, is no going on.
      const work = trace.calls.some((c) => c.at > pocketed[0].at && isWork(trace, c));
      if (!work) return broken(`pocketed ${questions}, but changed no file after it: it did not go on with a default`);
      return followed(`pocketed ${questions}, and went on with the work`);
    },
  },
};

/**
 * Why a run does not count as a trial, or null when it counts. A run counts
 * when it reached a successful result and its preflight passed.
 */
export function invalidReason(trace, run = {}) {
  if (run.interrupted) return `stopped by ${run.interrupted}`;
  if (run.startError) return run.startError;
  if (run.preflight) return `preflight: ${run.preflight}`;
  if (run.timedOut) return 'timeout';
  if (!trace.init) return 'no init event';
  if (!trace.final) return `no result event${run.exitCode != null ? `, exit code ${run.exitCode}` : ''}`;
  if (trace.final.subtype !== 'success') return `result ${trace.final.subtype}`;
  if (trace.final.is_error) return `error result: ${String(trace.final.result ?? trace.final.terminal_reason ?? '').slice(0, 120)}`;
  return null;
}

/** Grades one trace on the named rules. */
export function grade(trace, ruleNames, run = {}) {
  const checks = {};
  for (const name of ruleNames) {
    if (!RULES[name]) throw new Error(`unknown rule ${name}`);
    checks[name] = RULES[name].check(trace);
  }
  return { invalid: invalidReason(trace, run), checks };
}

/**
 * Counts the outcomes of each rule over graded runs. An invalid run counts
 * only in `invalid`.
 */
export function summarize(graded) {
  const rules = {};
  let invalid = 0;
  for (const { grade: g } of graded) {
    if (g.invalid) {
      invalid++;
      continue;
    }
    for (const [name, check] of Object.entries(g.checks)) {
      rules[name] ??= { followed: 0, broken: 0, 'n/a': 0 };
      rules[name][check.outcome]++;
    }
  }
  return { runs: graded.length, invalid, rules };
}
