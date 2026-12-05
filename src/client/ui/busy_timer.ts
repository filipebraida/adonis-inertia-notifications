// When a row shows that a change of it waits for the server: only once the
// change waited `BUSY_DELAY_MS`, so a fast answer marks nothing and the busy
// look does not flicker on every click. One timer per row, for every
// framework layer.

/**
 * How long a change of an item waits for the server before the row (and the
 * control pressed) shows it is busy.
 */
export const BUSY_DELAY_MS = 300

/** The timer functions, injectable for tests. */
export interface BusyTimers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface BusyTimer {
  /**
   * The change of the row in flight now (`pendingChanges[id]`), or
   * `undefined`: call it after each render (an effect, a watcher). A new
   * change waits the delay again; none clears the timer. Creating the timer
   * and rendering arm nothing, so the server never starts one.
   */
  track(inFlight: string | undefined): void
  /**
   * Whether `inFlight` (read in the same render) is the change that waited
   * the delay. Read while rendering: right because the timer records the late
   * change before it calls `onLate`, so the render `onLate` causes reads it.
   * Keep that order.
   */
  busy(inFlight: string | undefined): boolean
  /** Clears the armed timer (unmount); `track` works again after (a remount). */
  dispose(): void
}

const GLOBAL_TIMERS: BusyTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/**
 * The busy mark of one row: `onLate` is called when the change in flight
 * waited `BUSY_DELAY_MS` (the layer renders again and reads `busy`).
 */
export function createBusyTimer(onLate: () => void, timers = GLOBAL_TIMERS): BusyTimer {
  let tracked: string | undefined
  // The change that waited the delay; another change that follows it waits
  // again, even with no render in between where nothing was in flight.
  let late: string | undefined
  let handle: unknown
  const clear = () => {
    if (handle !== undefined) timers.clearTimeout(handle)
    handle = undefined
  }
  return {
    track(inFlight) {
      if (inFlight === tracked) return
      tracked = inFlight
      clear()
      if (late !== inFlight) late = undefined
      if (inFlight === undefined) return
      handle = timers.setTimeout(() => {
        handle = undefined
        // Before `onLate`: the render it causes reads `busy`.
        late = inFlight
        onLate()
      }, BUSY_DELAY_MS)
    },
    busy: (inFlight) => inFlight !== undefined && late === inFlight,
    dispose() {
      clear()
      tracked = undefined
    },
  }
}
