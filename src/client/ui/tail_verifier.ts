// Rereads the rows that may hold changes missed while realtime was down
// (`view.verify()`) once the first of them comes into view. Framework-free.
import type { InboxItem } from '../../wire.js'
import type { InboxView } from '../core/inbox_store.js'
import { groupItems } from './inbox_item.js'

/**
 * The id of the rendered row holding the first item to verify: the item's
 * own row, or its group's head when collapsed. `undefined` when nothing is to verify.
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
 * Verifies the rows below `verifyFrom` once the first of them is in view or
 * already above it, using an IntersectionObserver on that row. A failed
 * check is retried on the next scroll (one animation frame at most), never
 * in a loop.
 *
 * Returns the disposer. Without IntersectionObserver or the row it does nothing.
 */
export function createTailVerifier(opts: TailVerifierOptions): () => void {
  const { view, first, verifyFrom, container, root } = opts
  if (typeof IntersectionObserver === 'undefined') return () => {}
  const rows = Array.from(container()?.querySelectorAll<HTMLElement>('[data-inbox-item]') ?? [])
  // Fallback for custom lists: the first rendered row to verify.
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
      // Still rows to verify: the next scroll retries. Read from the store, as a render may not
      // have committed.
      if (!disposed && view.store.getSnapshot().verifyFrom !== null) waiting = true
    })
  }
  // In view or above the viewport: either way the reader sees them.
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
  // A jump past the row (End key, scrollbar drag) never intersects, so the
  // observer reports nothing: check its position on scroll, once per frame.
  // A disconnected row has an all-zero box, hence the `isConnected` check.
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
