// Adapted from @inertiaui/vanilla (src/announcer.ts), MIT, © Protone Media B.V.
// A copy of its own, so a page with toasts only does not bundle that package.

export type Politeness = 'polite' | 'assertive'

export interface Announcer {
  announce(text: string, politeness: Politeness): void
  destroy(): void
}

/** Screen readers ignore text added to a live region in the same moment the region appears. */
const ANNOUNCE_DELAY = 150
/** Messages that arrive within this window are announced together. */
const BATCH_WINDOW = 50
/** Clearing the region keeps old text out of the virtual cursor, and lets the same message be announced again. */
const CLEAR_DELAY = 1000

/**
 * Announces messages through two persistent, visually hidden live regions,
 * which only ever hold plain text.
 */
export function createAnnouncer(regions: Record<Politeness, HTMLElement>): Announcer {
  const readyAt = Date.now() + ANNOUNCE_DELAY
  let queues: Record<Politeness, string[]> = { polite: [], assertive: [] }
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const clearTimers: Partial<Record<Politeness, ReturnType<typeof setTimeout>>> = {}
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let destroyed = false

  const later = (callback: () => void, delay: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      callback()
    }, delay)
    timers.add(timer)
    return timer
  }
  const write = (politeness: Politeness, text: string) => {
    const region = regions[politeness]
    const pendingClear = clearTimers[politeness]
    if (pendingClear !== undefined) {
      clearTimeout(pendingClear)
      timers.delete(pendingClear)
    }
    const update = () => {
      region.textContent = text
      clearTimers[politeness] = later(() => (region.textContent = ''), CLEAR_DELAY)
    }
    if (region.textContent === '') {
      update()
      return
    }
    region.textContent = ''
    later(update, BATCH_WINDOW)
  }
  const flush = () => {
    flushTimer = undefined
    for (const politeness of ['assertive', 'polite'] as const) {
      if (queues[politeness].length > 0) {
        write(politeness, queues[politeness].join(' '))
        queues[politeness] = []
      }
    }
  }
  return {
    announce(text, politeness) {
      if (destroyed) return
      queues[politeness].push(text)
      flushTimer ??= later(flush, Math.max(readyAt - Date.now(), BATCH_WINDOW))
    },
    destroy() {
      destroyed = true
      timers.forEach(clearTimeout)
      timers.clear()
      queues = { polite: [], assertive: [] }
    },
  }
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  )
}
