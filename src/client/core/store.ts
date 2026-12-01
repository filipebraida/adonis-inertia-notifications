/**
 * The shape React's `useSyncExternalStore` wants, kept framework-agnostic
 * so the core never imports React.
 */
export interface ExternalStore<T> {
  subscribe(fn: () => void): () => void
  getSnapshot(): T
  getServerSnapshot(): T
}

/**
 * A minimal store. `getSnapshot` returns the same reference until `set`
 * is called, as `useSyncExternalStore` requires.
 */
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
