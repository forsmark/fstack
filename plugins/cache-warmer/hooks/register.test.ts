import { expect, mock, test } from 'claude-code/testing'

const IDLE_MS = 55 * 60 * 1000
const MAX_PINGS = 8

type Engine = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]
type Raise = {
  turn: { complete: (i: never) => Promise<unknown> }
  prompt: { submit: (i: never) => Promise<unknown> }
}

// Stands for the engine beneath the mod. Returns what the mod did.
function engine(on: Engine, cacheRead = 120_000) {
  const seen = {
    forks: 0,
    prompts: [] as { text: string; origin?: { kind: string; name?: string } }[],
    statuses: [] as (string | undefined)[],
    cacheRead,
    clock: mock.clock(on, { now: 0 }),
  }
  on('model.fork', () => {
    seen.forks++
    const usage = { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: seen.cacheRead, cache_creation_input_tokens: 0 }
    return { value: { isAnswered: true, text: 'ok', usage } } as never
  })
  on('prompt.submit', (_, e) => {
    seen.prompts.push({ text: e.text, origin: e.origin as never })
    return { text: e.text } as never
  })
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
  // The handoff turn ends: the cache is left to lapse.
  await mainTurnEnds($)
  await seen.clock.advance(10 * IDLE_MS)
  expect(seen.forks).toBe(MAX_PINGS)
  expect(handoffs(seen).length).toBe(1)
  expect(seen.statuses.at(-1)).toContain('left to lapse')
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
  const seen = engine(on, 0)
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
