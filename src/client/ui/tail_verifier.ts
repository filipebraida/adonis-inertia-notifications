// The verification of a list's tail: rows that may hold changes missed
// while realtime was down are read again (`view.verify()`) once the first
// of them comes into view. Framework-free: a framework layer computes
// `firstToVerify` when the list changes and runs `createTailVerifier` while
// the list is active, disposing it when `first` or the view changes.
import type { InboxItem } from '../../wire.js'
import type { InboxView } from '../core/inbox_store.js'
import { groupItems } from './inbox_item.js'

/**
 * The id of the rendered row that holds the first item to verify: the
 * item's own row, or the head of its group when a collapsed group gathered
 * it (its inner rows are not rendered, and could never come into view).
 * `undefined` while nothing is to verify.
 */
export function firstToVerify(
  items: readonly InboxItem[],
  group: boolean,
  verifyFrom: string | null
): string | undefined {
  if (verifyFrom === null) return undefined
  const below = (item: InboxItem) => item.id < verifyFrom
  return groupItems(items, group).find((entry) => below(entry.item) || entry.others.some(below))
    ?.item.id
}

export interface TailVerifierOptions {
  view: Pick<InboxView, 'verify' | 'store'>
  /** The row to watch (`firstToVerify`). */
  first: string
  /** The view's `verifyFrom` when `first` was computed. */
  verifyFrom: string
  /** The element that holds the rows (`[data-inbox-item]`). */
  container: () => Element | null
  /** What scrolls the list; `null` is the window. */
  root: () => Element | null
}

/**
 * Verifies the rows below `verifyFrom` (`view.verify()`) once the first
 * of them comes into view, or is above the view already (the reader
 * scrolled past it: they read inside the rows to verify): an
 * IntersectionObserver on that row (`root` is what scrolls the list, `null`
 * the window), so nothing runs per scroll event.
 * A check that ends with rows still to verify (it failed) is tried again
 * on the next scroll of the page, coalesced into one animation frame, and
 * only while the row is in view or above it: never in a loop.
 *
 * Returns the disposer. Without IntersectionObserver, or without the row,
 * it does nothing (and the disposer neither).
 */
export function createTailVerifier(opts: TailVerifierOptions): () => void {
  const { view, first, verifyFrom, container, root } = opts
  if (typeof IntersectionObserver === 'undefined') return () => {}
  const rows = Array.from(container()?.querySelectorAll<HTMLElement>('[data-inbox-item]') ?? [])
  // A custom list that renders rows of its own: the first rendered row to verify.
  const element =
    rows.find((row) => row.dataset.inboxId === first) ??
    rows.find((row) => (row.dataset.inboxId ?? '') < verifyFrom)
  if (!element) return () => {}
  let disposed = false
  let running = false
  let waiting = false
  let frame: number | null = null
  const run = () => {
    if (running || disposed) return
    running = true
    void view.verify().then(() => {
      running = false
      // Rows still to verify (the check failed): the next scroll retries.
      // Read from the store: a render may not have committed yet.
      if (!disposed && view.store.getSnapshot().verifyFrom !== null) waiting = true
    })
  }
  // In view, or above the scroll root's viewport: either way, the reader
  // sees rows to verify.
  let reached = false
  const observer = new IntersectionObserver(
    (entries) => {
      reached = entries.some(
        (entry) =>
          entry.isIntersecting ||
          // `rootBounds` is null for a cross-origin root, where nothing is known.
          (entry.rootBounds !== null && entry.boundingClientRect.bottom < entry.rootBounds.top)
      )
      if (reached) run()
    },
    { root: root() ?? null }
  )
  observer.observe(element)
  // A jump past the row (the End key, a scrollbar drag, scrollIntoView)
  // takes it from below the viewport to above it without ever
  // intersecting: the observer reports no change. So while it is not
  // reached, a scroll frame looks where it is (once per frame).
  // A row out of the document (its box all zeros) is nowhere.
  const above = () => {
    const top = root()?.getBoundingClientRect().top ?? 0
    return element.isConnected && element.getBoundingClientRect().bottom < top
  }
  const onScroll = () => {
    if (frame !== null || running || (reached && !waiting)) return
    frame = requestAnimationFrame(() => {
      frame = null
      if (disposed || running) return
      if (!reached) {
        if (!above()) return
        reached = true
      } else if (!waiting) return
      waiting = false
      run()
    })
  }
  const options = { capture: true, passive: true }
  window.addEventListener('scroll', onScroll, options)
  return () => {
    disposed = true
    observer.disconnect()
    window.removeEventListener('scroll', onScroll, options)
    if (frame !== null) cancelAnimationFrame(frame)
  }
}
