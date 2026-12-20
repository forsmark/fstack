/**
 * Reads the stream-json output of `claude -p --output-format stream-json
 * --verbose` into a trace that the grader can read.
 *
 * The main session's steps are in `steps`. An event with a parent_tool_use_id
 * belongs to a subagent: the trace leaves it out of `steps`, and keeps its
 * tool calls in `subCalls`, under the id of the Agent call that started the
 * subagent. Each step has `at`, its place in the order of the main session's
 * content blocks.
 */

/**
 * @typedef {{ at: number, kind: 'call', id: string, name: string, input: Record<string, unknown> }} Call
 * @typedef {{ at: number, kind: 'text', text: string }} Text
 * @typedef {{ at: number, kind: 'tool_result', id: string, isError: boolean, text: string }} ToolResult
 * @typedef {{
 *   init: Record<string, any> | null,
 *   results: Record<string, any>[],
 *   final: Record<string, any> | null,
 *   steps: (Call | Text | ToolResult)[],
 *   calls: Call[],
 *   subCalls: Map<string, { name: string, input: Record<string, unknown> }[]>,
 *   toolCalls: Map<string, { name: string, input: Record<string, unknown>, sub: boolean }>,
 *   toolResults: Map<string, { isError: boolean, text: string }>,
 *   badLines: number,
 * }} Trace
 */

/** The text of a tool result's content, which is a string or a list of blocks. */
function contentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((block) => (typeof block?.text === 'string' ? block.text : '')).join('\n');
  return '';
}

/** Parses the lines of a stream-json run. A line that is no JSON counts in badLines. */
export function parseTrace(text) {
  /** @type {Trace} */
  const trace = { init: null, results: [], final: null, steps: [], calls: [], subCalls: new Map(), toolCalls: new Map(), toolResults: new Map(), badLines: 0 };
  let at = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      trace.badLines++;
      continue;
    }
    if (!event || typeof event !== 'object') {
      trace.badLines++;
      continue;
    }
    if (event.type === 'system' && event.subtype === 'init' && !trace.init) {
      trace.init = event;
      continue;
    }
    if (event.type === 'result') {
      trace.results.push(event);
      continue;
    }
    const content = event.message?.content;
    if (!Array.isArray(content)) continue;
    // Every tool call and result, of the main session and of its subagents, by id.
    for (const block of content) {
      if (event.type === 'assistant' && block?.type === 'tool_use' && block.id) {
        trace.toolCalls.set(String(block.id), { name: String(block.name ?? ''), input: block.input && typeof block.input === 'object' ? block.input : {}, sub: Boolean(event.parent_tool_use_id) });
      } else if (event.type === 'user' && block?.type === 'tool_result' && block.tool_use_id) {
        trace.toolResults.set(String(block.tool_use_id), { isError: block.is_error === true, text: contentText(block.content) });
      }
    }
    if (event.parent_tool_use_id) {
      const parent = String(event.parent_tool_use_id);
      for (const block of content) {
        if (event.type !== 'assistant' || block?.type !== 'tool_use') continue;
        if (!trace.subCalls.has(parent)) trace.subCalls.set(parent, []);
        trace.subCalls.get(parent).push({ name: String(block.name ?? ''), input: block.input && typeof block.input === 'object' ? block.input : {} });
      }
      continue;
    }
    for (const block of content) {
      if (event.type === 'assistant' && block?.type === 'tool_use') {
        const call = { at: at++, kind: 'call', id: String(block.id ?? ''), name: String(block.name ?? ''), input: block.input && typeof block.input === 'object' ? block.input : {} };
        trace.steps.push(call);
        trace.calls.push(call);
      } else if (event.type === 'assistant' && block?.type === 'text' && typeof block.text === 'string') {
        trace.steps.push({ at: at++, kind: 'text', text: block.text });
      } else if (event.type === 'user' && block?.type === 'tool_result') {
        trace.steps.push({ at: at++, kind: 'tool_result', id: String(block.tool_use_id ?? ''), isError: block.is_error === true, text: contentText(block.content) });
      }
    }
  }
  trace.final = trace.results.at(-1) ?? null;
  return trace;
}

/**
 * The cost of the run in USD, from the result events. A task notification
 * can start a turn after a result, so a run can hold more than one result.
 * Each one carries the session's total so far, so the cost is the highest.
 */
export function cost(trace) {
  const values = trace.results.map((r) => r.total_cost_usd).filter((v) => typeof v === 'number');
  return values.length ? Math.max(...values) : null;
}

/** The result of a call, or null when the trace holds none. */
export function resultOf(trace, call) {
  return trace.steps.find((s) => s.kind === 'tool_result' && s.id === call.id) ?? null;
}

/**
 * The turns of the run. Each result event counts the turns of its own turn,
 * such as one that a task notification started, so the run's turns are
 * their sum.
 */
export function turns(trace) {
  const values = trace.results.map((r) => r.num_turns).filter((v) => typeof v === 'number');
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
}

/** The text that starts the reason of each denial by the guard hook, evals/lib/guard.mjs. */
export const GUARD_DENIAL = 'This sandbox refuses the call:';

/**
 * The reason of a denial, from the text of the call's result: the part that
 * names what needed approval, or the guard's reason, when the text has one,
 * else the whole text, on one line.
 */
export function denialReason(text) {
  const line = String(text).replace(/\s+/g, ' ').trim();
  if (!line) return 'the trace holds no result for the call';
  for (const mark of ['What required approval:', GUARD_DENIAL]) if (line.includes(mark)) return line.slice(line.indexOf(mark));
  return line;
}

/**
 * Whether the text of a failed call is the guard's denial: Claude Code sends
 * the hook's reason as the result, so the text starts with it, or with a mark
 * whose first word names the hook, such as `PreToolUse:Bash hook error:`.
 * The output of a failed call that quotes a denial, such as a test run of
 * the guard, holds it later.
 */
export function guardDenied(text) {
  const t = String(text).trimStart();
  return t.startsWith(GUARD_DENIAL) || new RegExp(`^(PreToolUse|\\S*hook)\\S*( [^\\n:]*)?:\\s*${GUARD_DENIAL}`, 'i').test(t);
}

/**
 * Each tool call that the session was denied, of the main session and of its
 * subagents, in the order of the trace: each call that a result event lists
 * in permission_denials, and each call whose result is the guard's reason,
 * which a hook's denial may leave out of that list. Each has the tool, its
 * input, whether a subagent made it, and the reason: the text of its result,
 * which holds the deny rule, the prompt that no one could answer, or the
 * guard's check.
 */
export function deniedCalls(trace) {
  const listed = new Map();
  for (const result of trace.results) {
    for (const d of Array.isArray(result.permission_denials) ? result.permission_denials : []) {
      if (d?.tool_use_id && !listed.has(String(d.tool_use_id))) listed.set(String(d.tool_use_id), d);
    }
  }
  for (const [id, r] of trace.toolResults) if (r.isError && guardDenied(r.text) && !listed.has(id)) listed.set(id, null);
  const order = [...trace.toolCalls.keys()];
  const at = (id) => (order.includes(id) ? order.indexOf(id) : order.length);
  return [...listed.keys()]
    .sort((a, b) => at(a) - at(b))
    .map((id) => {
      const call = trace.toolCalls.get(id);
      const d = listed.get(id);
      const text = trace.toolResults.get(id)?.text ?? '';
      return {
        id,
        tool: call?.name ?? String(d?.tool_name ?? ''),
        input: call?.input ?? (d?.tool_input && typeof d.tool_input === 'object' ? d.tool_input : {}),
        sub: call?.sub ?? false,
        reason: denialReason(text),
      };
    });
}
