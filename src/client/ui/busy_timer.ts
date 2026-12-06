// Marks a row busy only after its change waited `BUSY_DELAY_MS`, so fast
// answers do not flicker. One timer per row.

/** How long a change waits for the server before the row shows it is busy. */
export const BUSY_DELAY_MS = 300

/** The timer functions, injectable for tests. */
export interface BusyTimers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface BusyTimer {
  /**
   * The change of the row in flight (`pendingChanges[id]`), or `undefined`.
   * Call it after each render. A new change waits the delay again; none
   * clears the timer.
   */
  track(inFlight: string | undefined): void
  /** Whether `inFlight` is the change that waited the delay. Safe to read while rendering. */
  busy(inFlight: string | undefined): boolean
  /** Clears the armed timer (unmount); `track` works again after (a remount). */
  dispose(): void
}

const GLOBAL_TIMERS: BusyTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** The busy mark of one row: `onLate` is called when the change in flight waited `BUSY_DELAY_MS`. */
export function createBusyTimer(onLate: () => void, timers = GLOBAL_TIMERS): BusyTimer {
  let tracked: string | undefined
  // The change that waited the delay; the next change waits again.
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
        // Set before `onLate`, whose render reads `busy`.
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
