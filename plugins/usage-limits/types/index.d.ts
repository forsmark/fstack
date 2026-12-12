// What the mod already told Claude in this session, so each notice goes once.
// A window holds the reset time of the period the handoff or pause notice
// went for, in unix seconds, or 0 when that period had no reset time.
export type Told = { isUnknownTold: boolean; five_hour?: number; seven_day?: number }

// The pending resume after a pause: when it is due, in unix seconds. Empty when none is pending.
export type Resume = { at?: number }

declare module 'claude-code' {
  interface PluginState {
    'usage-limits': { told: Shaped<Told>; resume: Shaped<Resume> }
  }
}
