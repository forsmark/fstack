import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

// The 1-hour prompt cache lapses an hour after its last read. Ping it a few
// minutes short of that, while the session sits idle, with a fork of the
// session's own last request: same prefix, so a cache read that resets the TTL,
// and nothing is added to the transcript.
//
// After MAX_PINGS pings the mod stops paying to keep the cache. One more timer
// asks Claude for a handoff while the cache still holds, so the handoff turn
// reads the warm cache and does not write it again. After a handoff the mod
// lets the cache lapse until the person's next prompt.
const IDLE_MS = 55 * 60 * 1000
const MAX_PINGS = 8
const PING_PROMPT = 'Keep-alive ping. Reply with the single word: ok'
const IDLE_HOURS = Math.round(((MAX_PINGS + 1) * IDLE_MS) / 3_600_000)
const LAPSE_MINUTES = Math.round((60 * 60 * 1000 - IDLE_MS) / 60_000)
const HANDOFF_PROMPT = `This session sat idle for about ${IDLE_HOURS} hours, and its prompt cache lapses in about ${LAPSE_MINUTES} minutes. Write a handoff now with the fstack:handoff skill, so that a fresh session can continue the work. Then stop.`
// A handoff skill of any plugin, such as fstack:handoff.
const HANDOFF_SKILL = /(^|:)handoff$/
// The person's own prompts: typed at the terminal, or sent through Remote Control.
const PERSON_ORIGINS = new Set(['composer', 'bridge'])

// True once a handoff was asked for or written: then the mod keeps the cache
// warm no longer, until the person's next prompt. It is in the session's state,
// so a reload during the handoff turn keeps it.
const done = atom({ plugin: 'cache-warmer', key: 'done' } as const, false, { shape: 'done-1' })

// Module state. A hot reload starts it over and drops the pending timer.
let timer: Timer | undefined
let pings = 0
let generation = 0 // Moves on at each disarm, so a ping in flight sees that its idle time ended.

function disarm() {
  generation++
  timer?.cancel()
  timer = undefined
}

function arm($: EngineInterface) {
  disarm()
  const armed = generation
  timer = $.clock.after(IDLE_MS, () => {
    void ping($, armed).catch(() => stop($, 'the ping failed, stopped'))
  })
}

function stop($: EngineInterface, why: string) {
  disarm()
  $.ui.status(`cache-warmer: ${why}`)
}

async function ping($: EngineInterface, armed: number) {
  timer = undefined
  if (pings >= MAX_PINGS) return handOff($)
  const r = await $.model.fork({ prompt: PING_PROMPT })
  // A prompt came while the ping ran: the idle time is over.
  if (armed !== generation) return
  if (!r.isAnswered) return stop($, `stopped (${r.reason})`)

  pings++
  const read = r.usage.cache_read_input_tokens
  // No cache read means the entry had already lapsed (or the TTL is 5 min):
  // further pings would only pay to rebuild it.
  if (read === 0) return stop($, 'cache had lapsed, stopped')

  const kTokens = Math.round(read / 1000)
  const next = pings >= MAX_PINGS ? ', handoff next' : ''
  $.ui.status(`cache-warmer: kept warm ${pings}/${MAX_PINGS} (${kTokens}k)${next}`)
  arm($)
}

// The last timer: a turn that writes the handoff. A cache that already lapsed,
// or a ping that failed, gets no handoff: the turn would write the whole
// context to the cache again, or fail the same way. A refused prompt resolves
// with `drop`. The mod stops either way, so it never asks twice.
async function handOff($: EngineInterface) {
  try {
    await update($, done, () => true)
    $.ui.status('cache-warmer: the cache lapses soon, asking for a handoff')
    const entered = await $.prompt.submit({ text: HANDOFF_PROMPT })
    if (entered.drop !== undefined) stop($, 'the handoff prompt was refused, stopped')
  } catch {
    stop($, 'the handoff prompt was refused, stopped')
  }
}

export const register: Register = on => {
  // Main loop only: a subagent's turn ending says nothing about the session being idle.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      if (await read($, done)) {
        stop($, 'stopped after the handoff, the cache lapses')
      } else {
        pings = 0
        arm($)
      }
    }
    return next(e)
  })

  // Any prompt ends the idle time. Only the person's own prompt ends the stop
  // after a handoff: a background task or another plugin leaves it.
  // The engine always sets the origin. The `?.` keeps the hook running if a host does not.
  on('prompt.submit', async ($, e, next) => {
    disarm()
    if (pings > 0) $.ui.status(undefined)
    pings = 0
    if (PERSON_ORIGINS.has(e.origin?.kind) && (await read($, done))) {
      await update($, done, () => false)
      $.ui.status(undefined)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // A handoff that Claude writes in the main loop, asked for by this mod, by
  // usage-limits or by the person, ends the warming: nothing would read the cache.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    if (e.agentId === undefined && HANDOFF_SKILL.test(e.skill)) await update($, done, () => true)
    return next(e)
  }).catch(($, e, next) => next(e))
}
