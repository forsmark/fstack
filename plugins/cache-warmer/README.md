# cache-warmer

Keeps an idle session's 1-hour prompt cache warm. When the main loop finishes a
turn, a 55-minute timer starts. If you haven't sent anything when it fires, the
mod runs `$.model.fork`: the session's own last request is sent again with a
one-line "reply ok" prompt after it. Because the prefix is identical, the API
serves it from cache, which resets the cache TTL. Nothing is added to the
transcript and your prompt box is never touched.

- Sending a prompt cancels the timer. A prompt that comes while a ping runs
  ends the idle time too: that ping arms no new timer.
- At most 8 pings in a row (about 7.3 hours idle). When the next timer fires,
  about 5 minutes before the cache lapses, the mod sends a prompt that asks
  Claude to write a handoff with the
  [`fstack:handoff`](../fstack/skills/handoff/README.md) skill. The handoff
  turn reads the warm cache, so it costs about what a ping costs, plus the
  handoff.
- After a handoff the mod stops, and the cache lapses. This holds for its own
  handoff, and for a handoff that Claude writes in the main loop with any
  `handoff` skill, such as the one usage-limits asks for at 90%. So no second
  handoff follows. Only your next prompt starts the pings over. A background
  task or another plugin's prompt does not. The mod keeps this stop in the
  session's state, so a reload keeps it.
- When a settings hook or the engine refuses the handoff prompt, the mod
  stops, and the status line says so.
- If a ping reads nothing from cache (the entry had already lapsed, or the
  session uses the 5-minute TTL), it stops instead of paying to rebuild. No
  handoff follows, because the handoff turn would write the whole context to
  the cache again.
- The status line shows `cache-warmer: kept warm n/8 (<k> cached tokens)`.

Each ping costs a cache read of the whole context (about 10% of base input
price) plus a few output tokens, and counts against plan usage.

The handoff needs the fstack plugin, which holds the skill.

Tune `IDLE_MS` and `MAX_PINGS` at the top of `plugins/cache-warmer/hooks/register.ts`.
Run the tests from the repo root with `claude plugin test plugins/cache-warmer`.
