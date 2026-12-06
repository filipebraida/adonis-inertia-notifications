/**
 * The shape `useSyncExternalStore` wants, without importing React (the Vue
 * layer reads it too). `getServerSnapshot` serves the server and hydration.
 * `subscribe` may change the snapshot, so read `getSnapshot()` again right
 * after subscribing; the minute clock also notifies the new listener on a
 * microtask.
 */
export interface ExternalStore<T> {
  subscribe(fn: () => void): () => void
  getSnapshot(): T
  getServerSnapshot(): T
}

/** A minimal store. `getSnapshot` keeps its reference until `set` is called. */
export function createStore<T>(initial: T, serverSnapshot: T) {
  let state = initial
  const listeners = new Set<() => void>()
  const store: ExternalStore<T> = {
    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    getSnapshot: () => state,
    getServerSnapshot: () => serverSnapshot,
  }
  return {
    store,
    get: () => state,
    set(next: T) {
      state = next
      for (const fn of [...listeners]) fn()
    },
  }
}
