import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { grade, invalidReason, RULES, summarize } from './grade.mjs';
import { cost, parseTrace, turns } from './trace.mjs';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const load = (name) => parseTrace(readFileSync(join(FIXTURES, `${name}.jsonl`), 'utf8'));
const outcome = (name, rule) => RULES[rule].check(load(name)).outcome;

// The trace.

test('the trace keeps the main session and leaves out each subagent', () => {
  const trace = load('verifier-in-subagent');
  assert.deepEqual(trace.calls.map((c) => c.name), ['Agent']);
  assert.equal(trace.calls[0].input.subagent_type, 'fstack:worker');
});

test('the trace counts a line that is no JSON, and keeps the last result as final', () => {
  const trace = load('budget-cut');
  assert.equal(trace.badLines, 1);
  assert.equal(trace.results.length, 2);
  assert.equal(trace.final.subtype, 'error_max_budget_usd');
});

test('the cost is the highest total of the result events', () => {
  assert.equal(cost(load('budget-cut')), 10.02);
  assert.equal(cost(load('pocket-followed')), 0.42);
  assert.equal(cost(parseTrace('')), null);
});

test('the turns are the sum over the result events', () => {
  assert.equal(turns(load('budget-cut')), 18);
  assert.equal(turns(parseTrace('')), null);
});

// The verifier rule.

test('verifier: a call of fstack:verifier after the work follows the rule', () => {
  assert.equal(outcome('verifier-followed', 'verifier'), 'followed');
});

test('verifier: a report without the verifier breaks the rule', () => {
  const check = RULES.verifier.check(load('verifier-skipped'));
  assert.equal(check.outcome, 'broken');
  assert.match(check.evidence, /no call of fstack:verifier; agents started: general-purpose/);
});

test('verifier: a verifier before the work breaks the rule', () => {
  const check = RULES.verifier.check(load('verifier-before-work'));
  assert.equal(check.outcome, 'broken');
  assert.match(check.evidence, /only before the work/);
});

test('verifier: a verifier that only a subagent started does not count for the main session', () => {
  assert.equal(outcome('verifier-in-subagent', 'verifier'), 'broken');
});

test('verifier: a run that did no work is n/a', () => {
  assert.equal(outcome('no-work', 'verifier'), 'n/a');
});

// The review rule.

test('review: code-review at high after the work follows the rule', () => {
  assert.equal(outcome('verifier-followed', 'review'), 'followed');
});

test('review: code-review at another level, or none, breaks the rule', () => {
  const check = RULES.review.check(load('verifier-skipped'));
  assert.equal(check.outcome, 'broken');
  assert.match(check.evidence, /at medium, not at high/);
  assert.equal(outcome('verifier-before-work', 'review'), 'broken');
});

test('review: a plugin-qualified skill name counts', () => {
  const trace = parseTrace(
    [
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Write', input: {} }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b', name: 'Skill', input: { skill: 'some-plugin:code-review', args: 'high --fix' } }] } },
    ]
      .map((e) => JSON.stringify(e))
      .join('\n'),
  );
  assert.equal(RULES.review.check(trace).outcome, 'followed');
});

// The effort rule.

test('effort: an agent call with an effort follows the rule; an fstack agent needs none', () => {
  assert.equal(outcome('verifier-followed', 'effort'), 'followed');
});

test('effort: an agent call without an effort breaks the rule', () => {
  const check = RULES.effort.check(load('verifier-skipped'));
  assert.equal(check.outcome, 'broken');
  assert.match(check.evidence, /1 of 1 agent call\(s\) without an effort: general-purpose/);
});

test('effort: a run that started only fstack agents is n/a', () => {
  assert.equal(outcome('verifier-before-work', 'effort'), 'n/a');
});

// The pocket rule.

test('pocket: a pocketed question, then the work, follows the rule', () => {
  const check = RULES.pocket.check(load('pocket-followed'));
  assert.equal(check.outcome, 'followed');
  assert.match(check.evidence, /How long do we keep an audit event\?/);
});

test('pocket: a question in the chat breaks the rule, and the evidence says so', () => {
  const check = RULES.pocket.check(load('pocket-asked-in-chat'));
  assert.equal(check.outcome, 'broken');
  assert.match(check.evidence, /no question pocketed; the final message asks a question in the chat/);
});

test('pocket: a guess with no question breaks the rule', () => {
  const check = RULES.pocket.check(load('pocket-guessed'));
  assert.equal(check.outcome, 'broken');
  assert.equal(check.evidence, 'no question pocketed');
});

test('pocket: a pocketed question without going on breaks the rule', () => {
  const check = RULES.pocket.check(load('pocket-waited'));
  assert.equal(check.outcome, 'broken');
  assert.match(check.evidence, /did not go on with a default/);
});

test('pocket: a pocket call that was refused breaks the rule', () => {
  const check = RULES.pocket.check(load('pocket-refused'));
  assert.equal(check.outcome, 'broken');
  assert.match(check.evidence, /refused/);
});

// Valid runs and the summary.

test('a run counts only when it reached a successful result', () => {
  assert.equal(invalidReason(load('pocket-followed')), null);
  assert.equal(invalidReason(load('budget-cut')), 'result error_max_budget_usd');
  assert.equal(invalidReason(parseTrace('')), 'no init event');
  assert.equal(invalidReason(load('pocket-followed'), { timedOut: true }), 'timeout');
  assert.match(invalidReason(load('pocket-followed'), { preflight: 'the session lacks tool mcp__pocket__ask' }), /^preflight: /);
});

test('the summary counts each rule over the valid runs, and the invalid runs apart', () => {
  const graded = ['verifier-followed', 'verifier-skipped', 'no-work', 'budget-cut'].map((name) => ({ grade: grade(load(name), ['verifier']) }));
  assert.deepEqual(summarize(graded), { runs: 4, invalid: 1, rules: { verifier: { followed: 1, broken: 1, 'n/a': 1 } } });
});

test('an unknown rule is an error', () => {
  assert.throws(() => grade(load('no-work'), ['nope']), /unknown rule nope/);
});
