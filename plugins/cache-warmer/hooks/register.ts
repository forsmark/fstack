import type { EngineInterface, Register, Timer } from 'claude-code'

// The 1-hour prompt cache lapses an hour after its last read. Ping it a few
// minutes short of that, while the session sits idle, with a fork of the
// session's own last request: same prefix, so a cache read that resets the TTL,
// and nothing is added to the transcript.
//
// After MAX_PINGS pings the mod stops paying to keep the cache. The cache then
// lapses, so one more timer asks Claude for a handoff while the cache still
// holds: the handoff turn reads the warm cache instead of writing it again.
const IDLE_MS = 55 * 60 * 1000
const MAX_PINGS = 8
const PING_PROMPT = 'Keep-alive ping. Reply with the single word: ok'
const IDLE_HOURS = Math.round(((MAX_PINGS + 1) * IDLE_MS) / 3_600_000)
const HANDOFF_PROMPT = `This session sat idle for about ${IDLE_HOURS} hours, and its prompt cache lapses in about ${Math.round((60 * 60 * 1000 - IDLE_MS) / 60_000)} minutes. Write a handoff now with the fstack:handoff skill, so that a fresh session can go on with the work. Then stop.`
const PLUGIN = 'cache-warmer'

// Module state; a hot reload starts it over and drops the pending timer.
let timer: Timer | undefined
let pings = 0
let isHandingOff = false // The current turn is the handoff that this mod asked for.

function disarm() {
  timer?.cancel()
  timer = undefined
}

function arm($: EngineInterface) {
  disarm()
  timer = $.clock.after(IDLE_MS, () => void ping($))
}

function stop($: EngineInterface, why: string) {
  disarm()
  $.ui.status(`cache-warmer: ${why}`)
}

async function ping($: EngineInterface) {
  timer = undefined
  if (pings >= MAX_PINGS) return handOff($)
  const r = await $.model.fork({ prompt: PING_PROMPT })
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

// The last timer: a turn that writes the handoff, then no new pings. A cache
// that already lapsed, or a ping that failed, gets no handoff: the turn would
// write the whole context to the cache again, or fail the same way.
async function handOff($: EngineInterface) {
  isHandingOff = true
  $.ui.status('cache-warmer: the cache lapses soon, asking for a handoff')
  try {
    await $.prompt.submit({ text: HANDOFF_PROMPT })
  } catch {
    isHandingOff = false
    stop($, 'the handoff prompt was refused, stopped')
  }
}

export const register: Register = on => {
  // Main loop only: a subagent's turn ending says nothing about the session being idle.
  // After the handoff turn, the cache is left to lapse.
  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) {
      if (isHandingOff) {
        isHandingOff = false
        stop($, 'handoff asked for, the cache is left to lapse')
      } else {
        pings = 0
        arm($)
      }
    }
    return next(e)
  })

  // Any prompt but this mod's own handoff prompt ends the idle time.
  // The engine always sets the origin. The `?.` keeps the hook running if a host does not.
  on('prompt.submit', ($, e, next) => {
    if (e.origin?.kind === 'plugin' && e.origin.name === PLUGIN) return next(e)
    disarm()
    if (pings > 0 || isHandingOff) $.ui.status(undefined)
    pings = 0
    isHandingOff = false
    return next(e)
  })
}
