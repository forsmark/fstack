import { expect, mock, test } from 'claude-code/testing'

const IDLE_MS = 55 * 60 * 1000
const MAX_PINGS = 8

type Engine = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]
type Raise = {
  turn: { complete: (i: never) => Promise<unknown> }
  prompt: { submit: (i: never) => Promise<unknown> }
  tool: { call: (i: never) => Promise<unknown> }
}
type World = {
  cacheRead?: number
  forkMs?: number // How long a ping's fork takes on the mocked clock.
  isPromptDropped?: boolean // The prompt.submit beneath drops a plugin's prompt, as a settings hook can.
}

// Stands for the engine beneath the mod. Returns what the mod did.
function engine(on: Engine, world: World = {}) {
  const seen = {
    forks: 0,
    prompts: [] as { text: string; origin?: { kind: string; name?: string } }[],
    statuses: [] as (string | undefined)[],
    clock: mock.clock(on, { now: 0 }),
  }
  on('model.fork', async () => {
    seen.forks++
    if (world.forkMs) await seen.clock.sleep(world.forkMs)
    const read = world.cacheRead ?? 120_000
    const usage = { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: read, cache_creation_input_tokens: 0 }
    return { value: { isAnswered: true, text: 'ok', usage } } as never
  })
  on('prompt.submit', (_, e) => {
    if (world.isPromptDropped && (e.origin as { kind?: string } | undefined)?.kind === 'plugin') {
      return { drop: 'blocked by a settings hook' } as never
    }
    seen.prompts.push({ text: e.text, origin: e.origin as never })
    return { text: e.text } as never
  })
  on('tool.call', () => ({ result: 'loaded' }) as never)
  on('turn.complete', (_, e) => ({ text: (e as { text?: string }).text ?? '' }) as never)
  on('ui.status', (_, e) => {
    seen.statuses.push((e as { text?: string }).text)
    return { value: undefined }
  })
  return seen
}

const mainTurnEnds = ($: Raise) => $.turn.complete({ turnId: 't', reason: 'answer', text: 'done' } as never)
const handoffs = (seen: ReturnType<typeof engine>) => seen.prompts.filter(p => p.text.includes('fstack:handoff'))

test('after the last ping, the next timer asks for a handoff instead of a ping', async ($, on) => {
  const seen = engine(on)
  await mainTurnEnds($)
  await seen.clock.advance(MAX_PINGS * IDLE_MS)
  expect(seen.forks).toBe(MAX_PINGS)
  expect(handoffs(seen)).toEqual([])
  expect(seen.statuses.at(-1)).toContain('handoff next')
  await seen.clock.advance(IDLE_MS)
  expect(seen.forks).toBe(MAX_PINGS)
  expect(handoffs(seen).length).toBe(1)
  expect(handoffs(seen)[0]!.text).toContain('idle for about 8 hours')
  expect(handoffs(seen)[0]!.text).toContain('lapses in about 5 minutes')
})

test('the handoff turn starts no new pings, and the next prompt from the person does', async ($, on) => {
  const seen = engine(on)
  await mainTurnEnds($)
  await seen.clock.advance((MAX_PINGS + 1) * IDLE_MS)
  expect(handoffs(seen).length).toBe(1)
  // The handoff turn ends: the mod lets the cache lapse.
  await mainTurnEnds($)
  await seen.clock.advance(10 * IDLE_MS)
  expect(seen.forks).toBe(MAX_PINGS)
  expect(handoffs(seen).length).toBe(1)
  expect(seen.statuses.at(-1)).toContain('stopped after the handoff')
  // The person comes back: their turn ends, and the pings start over.
  await $.prompt.submit({ text: 'go on', origin: { kind: 'composer' } } as never)
  await mainTurnEnds($)
  await seen.clock.advance(IDLE_MS)
  expect(seen.forks).toBe(MAX_PINGS + 1)
})

test('the handoff prompt comes from this mod, so its own hook keeps the handoff state', async ($, on) => {
  const seen = engine(on)
  await mainTurnEnds($)
  await seen.clock.advance((MAX_PINGS + 1) * IDLE_MS)
  expect(handoffs(seen)[0]!.origin).toEqual(expect.objectContaining({ kind: 'plugin', name: 'cache-warmer' }))
})

test('a ping that reads no cache stops the pings, with no handoff', async ($, on) => {
  const seen = engine(on, { cacheRead: 0 })
  await mainTurnEnds($)
  await seen.clock.advance(20 * IDLE_MS)
  expect(seen.forks).toBe(1)
  expect(handoffs(seen)).toEqual([])
  expect(seen.statuses.at(-1)).toContain('cache had lapsed')
})

test('a prompt from the person ends the idle time, so no handoff follows', async ($, on) => {
  const seen = engine(on)
  await mainTurnEnds($)
  await seen.clock.advance(3 * IDLE_MS)
  await $.prompt.submit({ text: 'still here', origin: { kind: 'composer' } } as never)
  await seen.clock.advance(20 * IDLE_MS)
  expect(seen.forks).toBe(3)
  expect(handoffs(seen)).toEqual([])
})

test('a handoff that Claude writes with the handoff skill stops the pings, so no second handoff follows', async ($, on) => {
  const seen = engine(on)
  // usage-limits asked for a handoff, and Claude loads the skill in the main loop.
  await $.tool.call({ tool: 'Skill', skill: 'fstack:handoff', tool_use_id: 'u1' } as never)
  await mainTurnEnds($)
  await seen.clock.advance(20 * IDLE_MS)
  expect(seen.forks).toBe(0)
  expect(handoffs(seen)).toEqual([])
})

test('a subagent that loads the handoff skill does not stop the pings', async ($, on) => {
  const seen = engine(on)
  await $.tool.call({ tool: 'Skill', skill: 'fstack:handoff', tool_use_id: 'u2', agentId: 'a1' } as never)
  await mainTurnEnds($)
  await seen.clock.advance(IDLE_MS)
  expect(seen.forks).toBe(1)
})

test('a background task during the handoff turn does not start the pings again', async ($, on) => {
  const seen = engine(on)
  await mainTurnEnds($)
  await seen.clock.advance((MAX_PINGS + 1) * IDLE_MS)
  expect(handoffs(seen).length).toBe(1)
  await $.prompt.submit({ text: 'task done', origin: { kind: 'task-notification' } } as never)
  await mainTurnEnds($)
  await seen.clock.advance(20 * IDLE_MS)
  expect(seen.forks).toBe(MAX_PINGS)
  expect(handoffs(seen).length).toBe(1)
})

test('a refused handoff prompt stops the warmer and says so', async ($, on) => {
  const seen = engine(on, { isPromptDropped: true })
  await mainTurnEnds($)
  await seen.clock.advance((MAX_PINGS + 1) * IDLE_MS)
  expect(handoffs(seen)).toEqual([])
  expect(seen.statuses.at(-1)).toContain('the handoff prompt was refused')
  await seen.clock.advance(20 * IDLE_MS)
  expect(seen.forks).toBe(MAX_PINGS)
})

test('a prompt while a ping runs ends the idle time, and the ping arms no timer', async ($, on) => {
  const seen = engine(on, { forkMs: 1000 })
  await mainTurnEnds($)
  await seen.clock.advance(IDLE_MS)
  expect(seen.forks).toBe(1)
  await $.prompt.submit({ text: 'back', origin: { kind: 'composer' } } as never)
  await seen.clock.advance(3 * IDLE_MS)
  expect(seen.forks).toBe(1)
  expect(seen.statuses.some(t => t?.includes('kept warm'))).toBe(false)
})
