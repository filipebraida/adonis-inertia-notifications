// External stores for framework layers: a shared minute clock and the page visibility.

import type { ExternalStore } from '../core/store.js'

export type { ExternalStore }

/**
 * A clock ticking each `interval` while it has subscribers: one timer for all,
 * stopped with the last. The first `subscribe` refreshes the snapshot and
 * notifies on a microtask if the time changed. `now` is the time source. The
 * server snapshot is the time last read.
 */
export function createMinuteClock(
  interval = 60_000,
  // Read through `Date.now` at each call so fake clocks apply.
  now: () => number = () => Date.now()
): ExternalStore<number> {
  const listeners = new Set<() => void>()
  let current = now()
  let timer: ReturnType<typeof setInterval> | undefined
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (timer === undefined) {
        const before = current
        current = now()
        if (current !== before) {
          queueMicrotask(() => {
            if (listeners.has(listener)) listener()
          })
        }
        timer = setInterval(() => {
          current = now()
          listeners.forEach((fn) => fn())
        }, interval)
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          clearInterval(timer)
          timer = undefined
        }
      }
    },
    getSnapshot: () => current,
    getServerSnapshot: () => current,
  }
}

/** One clock for every list on the page, ticking each minute while some list subscribes. */
export const minuteClock: ExternalStore<number> = createMinuteClock()

/** Whether the page is visible (`document.visibilityState`). `true` without a `document` and on the server. */
export const pageVisibility: ExternalStore<boolean> = {
  subscribe(listener: () => void) {
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  },
  getSnapshot: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  getServerSnapshot: () => true,
}
