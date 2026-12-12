// What the mod already told Claude in this session, so each notice goes once.
// A window holds the reset time (unix seconds) of the period the handoff or
// pause notice went for, or 0 when that period had no reset time.
// `resumeAt` is when the pending resume after a pause is due (unix seconds).
export type Told = { isUnknownTold: boolean; five_hour?: number; seven_day?: number; resumeAt?: number }

declare module 'claude-code' {
  interface PluginState {
    'usage-limits': { told: Shaped<Told> }
  }
}
