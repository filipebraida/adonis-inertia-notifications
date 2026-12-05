// External stores a framework layer subscribes to (React's
// `useSyncExternalStore`, a Vue `shallowRef`): one minute clock for the
// relative times of every list on the page, and whether the page is in front.

/** A value with a change signal, read with `getSnapshot`. */
export interface ExternalStore<T> {
  subscribe(listener: () => void): () => void
  getSnapshot(): T
}

/**
 * A clock ticking each `interval` while some list subscribes: one timer for
 * every subscriber, stopped with the last one. A list that shows again reads
 * the current time at once. `now` is the time source (tests pass a fake one).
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
        current = now()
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
  }
}

/** One clock for every list on the page, ticking each minute while some list subscribes. */
export const minuteClock: ExternalStore<number> = createMinuteClock()

/**
 * Whether the page is in front (`document.visibilityState`), for the minute
 * clock: a hidden tab starts no timer and reads the current time when it
 * shows again. Browser only: a server render reads its own value (`true`).
 */
export const pageVisibility: ExternalStore<boolean> = {
  subscribe(listener: () => void) {
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  },
  getSnapshot: () => document.visibilityState !== 'hidden',
}
