// Adapted from inertiaui/notifications (js/notificationCenter.ts, trackSeen), MIT, © Protone Media B.V.
import type { InboxItem } from '../../wire.js'
import { listedItem, type InboxApi } from '../core/inbox_store.js'

/** How much of an item must be in view, by default. */
const THRESHOLD = 0.5
/** How long an item must stay in view to count as seen, by default (ms). */
const DWELL = 1000
/** How long seen items are gathered before one request reports them (ms). */
const DELAY = 250
/** The first wait before rows whose report failed are watched again (ms), doubled each failure in a row. */
const RETRY = 5000
/** The longest of those waits (ms). */
const RETRY_MAX = 60_000

/** What the tracker reads from the document: whether the tab is in front. */
export interface VisibilitySource {
  readonly visibilityState: DocumentVisibilityState
  addEventListener(type: 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'visibilitychange', listener: () => void): void
}

export interface SeenTrackerOptions {
  /** The share of an item that must be in view (0 to 1). Default 0.5. */
  threshold?: number
  /** How long, in ms, it must stay there. Default 1000. */
  dwell?: number
  /** How long, in ms, seen items are gathered into one request. Default 250. */
  delay?: number
  /** The scrolling element the items are seen in; `null` (default) is the viewport. */
  root?: Element | null
  /**
   * Defaults to the browser's. Without one (server rendering, an old
   * browser, or `null`) the tracker does nothing.
   */
  IntersectionObserver?: typeof IntersectionObserver | null
  /** Defaults to `document`: a hidden tab pauses the timers. `null` ignores visibility. */
  document?: VisibilitySource | null
  /** Clock and timers, for tests. */
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export interface SeenTracker {
  /**
   * Watches the element of an item until it counts as seen. Takes the item
   * or its id: an item already seen (by its `seenAt`, or the copy a list
   * shows for an id) is not watched. Returns a function that stops
   * watching that element: call it when the row unmounts or shows another
   * item. An element removed from the document is let go on its own once
   * the observer reports it, and is never counted. Call it once the
   * element is in the document (a ref callback or a layout effect).
   */
  observe(el: Element, item: string | Pick<InboxItem, 'id' | 'seenAt'>): () => void
  /**
   * Sends what already counts as seen (still waiting for the short delay),
   * then stops watching everything and clears every timer; an item still
   * timing is dropped, and nothing more is sent.
   */
  dispose(): void
}

interface Watched {
  id: string
  /** In view enough right now. */
  visible: boolean
  /** What is left of the dwell, in ms. */
  remaining: number
  /** When the running timer started, to know what is left when paused. */
  startedAt: number
  timer: unknown
}

const noop = () => {}

/**
 * Marks inbox items as seen once their element stayed in view: at least
 * `threshold` of it (or of the root, for an item taller than it) for
 * `dwell` ms while the tab is in front. Seen ids are gathered for `delay` ms
 * (`dispose()` sends them at once) and sent in one `inbox.batch('seen',
 * ids)` (`POST /seen/items`, 100 per request), which moves the unseen count
 * at once. Each id is sent once per tracker, unless the server did not
 * take it: its row is then watched again after a growing wait. Seen means the user had the item in view; read means they opened
 * it or marked it read: the tracker never marks anything read.
 *
 * Framework-agnostic and safe to import on the server: nothing touches the
 * DOM until `createSeenTracker` is called.
 */
export function createSeenTracker(inbox: InboxApi, opts: SeenTrackerOptions = {}): SeenTracker {
  const threshold = opts.threshold ?? THRESHOLD
  const dwell = opts.dwell ?? DWELL
  const delay = opts.delay ?? DELAY
  const Observer =
    opts.IntersectionObserver === undefined
      ? (globalThis as { IntersectionObserver?: typeof IntersectionObserver }).IntersectionObserver
      : opts.IntersectionObserver
  const doc =
    opts.document === undefined
      ? ((globalThis as { document?: VisibilitySource }).document ?? null)
      : opts.document
  const now = opts.now ?? (() => Date.now())
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))

  if (!Observer) return { observe: () => noop, dispose: noop }

  const watched = new Map<Element, Watched>()
  /** Queued or sent: never watched or sent again (unless the server did not take it). */
  const done = new Set<string>()
  /** The element of each id queued or sent, to watch it again if the report fails. */
  const reported = new Map<string, Element>()
  /** Failed reports in a row, for the wait before watching their rows again. */
  let failures = 0
  const retries = new Set<unknown>()
  let queue: string[] = []
  let flushTimer: unknown
  let disposed = false
  const hidden = () => doc?.visibilityState === 'hidden'

  /** Whether the inbox already knows the item as seen (by this tab or another). */
  const alreadySeen = (id: string) => (listedItem(inbox, id)?.seenAt ?? null) !== null

  function stopTimer(w: Watched) {
    if (w.timer === undefined) return
    clearTimer(w.timer)
    w.timer = undefined
  }

  function startTimer(el: Element, w: Watched) {
    if (w.timer !== undefined || !w.visible || hidden()) return
    w.startedAt = now()
    w.timer = setTimer(() => {
      w.timer = undefined
      seen(el, w)
    }, w.remaining)
  }

  function unwatch(el: Element) {
    const w = watched.get(el)
    if (!w) return
    stopTimer(w)
    watched.delete(el)
    observer.unobserve(el)
  }

  function seen(el: Element, w: Watched) {
    unwatch(el)
    // A detached row was not seen, whatever its timer says.
    if (disposed || !el.isConnected || done.has(w.id) || alreadySeen(w.id)) return
    done.add(w.id)
    reported.set(w.id, el)
    queue.push(w.id)
    flushTimer ??= setTimer(flush, delay)
  }

  function flush() {
    flushTimer = undefined
    if (disposed) return
    // One seen meanwhile by another path needs no request.
    const ids = queue.filter((id) => !alreadySeen(id))
    for (const id of queue) if (!ids.includes(id)) reported.delete(id)
    queue = []
    if (ids.length > 0) void inbox.batch('seen', ids).then((taken) => settle(ids, taken))
  }

  /**
   * After a report: the ids the server did not take leave `done`, and their
   * rows still on screen are watched again (a full dwell) after a wait that
   * doubles with each failure in a row, so a server that keeps failing is
   * not asked in a loop. A row that left is reported when it is observed
   * again (shown again by the list).
   */
  function settle(ids: string[], taken: string[]) {
    const missed = ids.filter((id) => !taken.includes(id))
    for (const id of ids) if (!missed.includes(id)) reported.delete(id)
    if (missed.length === 0) {
      failures = 0
      return
    }
    for (const id of missed) done.delete(id)
    if (disposed) return
    const wait = Math.min(RETRY_MAX, RETRY * 2 ** failures)
    failures++
    const handle = setTimer(() => {
      retries.delete(handle)
      for (const id of missed) {
        const el = reported.get(id)
        reported.delete(id)
        if (!disposed && el?.isConnected && !done.has(id) && !alreadySeen(id)) watch(el, id)
      }
    }, wait)
    retries.add(handle)
  }

  /** Starts watching an element for an item (or keeps the watch it has for that item). */
  function watch(el: Element, id: string): Watched {
    let w = watched.get(el)
    if (w?.id !== id) {
      // The element now shows another item.
      if (w) unwatch(el)
      w = { id, visible: false, remaining: dwell, startedAt: 0, timer: undefined }
      watched.set(el, w)
      observer.observe(el)
    }
    return w
  }

  const observer = new Observer(
    (entries) => {
      for (const entry of entries) {
        const w = watched.get(entry.target)
        if (!w) continue
        // Removed from the document (browsers then report it as leaving).
        if (!entry.target.isConnected) {
          unwatch(entry.target)
          continue
        }
        // An item taller than the root can never be half visible: filling
        // that share of the root counts too.
        const fills =
          entry.rootBounds !== null &&
          entry.rootBounds.height > 0 &&
          entry.intersectionRect.height >= entry.rootBounds.height * threshold
        w.visible = entry.isIntersecting && (entry.intersectionRatio >= threshold || fills)
        if (w.visible) startTimer(entry.target, w)
        else {
          // Leaving before the dwell ends starts it over.
          stopTimer(w)
          w.remaining = dwell
        }
      }
    },
    { root: opts.root ?? null, threshold: [0, threshold, 1] }
  )

  function onVisibility() {
    for (const [el, w] of watched) {
      if (hidden()) {
        if (w.timer === undefined) continue
        stopTimer(w)
        w.remaining = Math.max(0, w.remaining - (now() - w.startedAt))
      } else startTimer(el, w)
    }
  }
  doc?.addEventListener('visibilitychange', onVisibility)

  return {
    observe(el, item) {
      if (disposed) return noop
      const id = typeof item === 'string' ? item : item.id
      const seenAt = typeof item === 'string' ? null : item.seenAt
      if (seenAt !== null || done.has(id) || alreadySeen(id)) return noop
      watch(el, id)
      return () => {
        // The same registration covers a watch made again after a failed
        // report (a new record for the same element and id), and a retry
        // still waiting for this element.
        if (watched.get(el)?.id === id) unwatch(el)
        if (reported.get(id) === el) reported.delete(id)
      }
    },
    dispose() {
      if (disposed) return
      // What already counts as seen is sent, as the reference does: the
      // user saw it, the list just went away before the short delay ended.
      if (flushTimer !== undefined) {
        clearTimer(flushTimer)
        flush()
      }
      disposed = true
      for (const handle of retries) clearTimer(handle)
      retries.clear()
      reported.clear()
      for (const w of watched.values()) stopTimer(w)
      watched.clear()
      observer.disconnect()
      queue = []
      doc?.removeEventListener('visibilitychange', onVisibility)
    },
  }
}
