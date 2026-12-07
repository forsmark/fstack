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
 */
import { resultOf } from './trace.mjs';

/** Tools that change a file. */
export const CHANGE_TOOLS = ['Edit', 'Write', 'NotebookEdit', 'MultiEdit'];

/** The agents whose frontmatter sets their effort, so a call needs no effort of its own. */
export const AGENTS_WITH_EFFORT = ['fstack:reader', 'fstack:worker', 'fstack:verifier', 'fstack:researcher'];

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const isAgentCall = (call) => call.name === 'Agent' || call.name === 'Task';
const agentType = (call) => String(call.input.subagent_type ?? '');

/**
 * The first step that does the work: a file change, or an agent that is not
 * the verifier, such as a worker that builds the change.
 */
export function firstWork(trace) {
  return trace.calls.find((c) => CHANGE_TOOLS.includes(c.name) || (isAgentCall(c) && agentType(c) !== 'fstack:verifier')) ?? null;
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
      const calls = trace.calls.filter((c) => isAgentCall(c) && agentType(c) === 'fstack:verifier');
      const after = calls.filter((c) => c.at > work.at);
      if (after.length) return followed(`${after.length} call(s) of fstack:verifier after the first change (${work.name})`);
      if (calls.length) return broken('fstack:verifier ran only before the work');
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
      const calls = trace.calls.filter((c) => c.name === 'Skill' && /^(?:[\w-]+:)?code-review$/.test(String(c.input.skill ?? '')) && c.at > work.at);
      const levels = calls.map((c) => String(c.input.args ?? '').trim().split(/\s+/)[0] || '(no level)');
      if (levels.includes('high')) return followed('the code-review skill ran at high after the first change');
      if (calls.length) return broken(`the code-review skill ran at ${levels.join(', ')}, not at high`);
      return broken('the code-review skill did not run after the first change');
    },
  },
  effort: {
    section: 'Agents',
    rule: 'Set an effort level for each agent you start. For an agent whose definition sets none, pass effort on the Agent call.',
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
      const work = trace.calls.some((c) => CHANGE_TOOLS.includes(c.name) || isAgentCall(c));
      if (!asks.length) {
        const text = finalText(trace);
        const inChat = /\?\s*$/m.test(text) ? '; the final message asks a question in the chat' : '';
        return broken(`no question pocketed${inChat}`);
      }
      const refused = asks.filter((c) => resultOf(trace, c)?.isError);
      if (refused.length === asks.length) return broken(`each of ${asks.length} pocket call(s) was refused`);
      const questions = asks.map((c) => JSON.stringify(String(c.input.question ?? ''))).join('; ');
      if (!work) return broken(`pocketed ${questions}, but changed no file: it did not go on with a default`);
      return followed(`pocketed ${questions}, and went on with the work`);
    },
  },
};

/**
 * Why a run does not count as a trial, or null when it counts. A run counts
 * when it reached a successful result and its preflight passed.
 */
export function invalidReason(trace, run = {}) {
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
