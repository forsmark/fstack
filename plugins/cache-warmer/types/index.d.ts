// True once a handoff was asked for or written in this session, until the
// person's next prompt. The mod keeps the cache warm no longer while it holds.
export type Done = boolean

declare module 'claude-code' {
  interface PluginState {
    'cache-warmer': { done: Shaped<Done> }
  }
}
