// External stores a framework layer subscribes to (React's
// `useSyncExternalStore`, a Vue `shallowRef`): one minute clock for the
// relative times of every list on the page, and whether the page is in front.

import type { ExternalStore } from '../core/store.js'

// The store shape and its contract (read again right after subscribing)
// are documented on the interface, in `core/store.ts`.
export type { ExternalStore }

/**
 * A clock ticking each `interval` while some list subscribes: one timer for
 * every subscriber, stopped with the last one. A list that shows again reads
 * the current time at once: the first `subscribe` updates the snapshot, and
 * calls that listener on a microtask when the time changed (a consumer that
 * reads `getSnapshot()` right after subscribing has it already).
 * `now` is the time source (tests pass a fake one). The server snapshot is
 * the time last read; a server render passes a time of its own when it has
 * one (the page's `counts.at`).
 */
export function createMinuteClock(
  interval = 60_000,
  // Read through `Date.now` at each call, so a test's fake clock applies.
  now: () => number = () => Date.now()
): ExternalStore<number> {
  const listeners = new Set<() => void>()
  let current = now()
  let timer: ReturnType<typeof setInterval> | undefined
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (timer === undefined) {
        // A list that shows again reads the current time at once.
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

/**
 * Whether the page is in front (`document.visibilityState`), for the minute
 * clock: a hidden tab starts no timer and reads the current time when it
 * shows again. `getSnapshot` reads `document` (`true` without one); the
 * server snapshot, for a server render and the hydration of it, is `true`.
 */
export const pageVisibility: ExternalStore<boolean> = {
  subscribe(listener: () => void) {
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  },
  // Visible where there is no document, should a server read it by mistake.
  getSnapshot: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  getServerSnapshot: () => true,
}
