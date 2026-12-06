// Adapted from inertiaui/notifications (react/src/NotificationList.tsx), MIT, © Protone Media B.V.
//
// Framework-free logic of the list page around its rows: url scope, back and
// forward, held arrivals, infinite scroll. A framework layer creates one
// controller per view, mounts it while the page shows, and calls the rest
// from its effects.
import type { InboxItem } from '../../wire.js'
import type { InboxFilter } from '../core/inbox_reducers.js'
import type {
  InboxApi,
  InboxSharedState,
  InboxView,
  InboxViewInitial,
} from '../core/inbox_store.js'
import type { InertiaBindings } from '../core/inertia.js'
import { claimActionErrors } from '../core/action_error_toasts.js'
import { listHref, listScope, type InboxScope } from './inbox_header.js'

type ScopeOf = { filter: InboxFilter; tab: string | null; category: string | null }

/** Whether two scopes name the same list. */
export const sameScope = (a: ScopeOf, b: ScopeOf): boolean =>
  a.filter === b.filter && a.tab === b.tab && a.category === b.category

/** Whether `url` names a page reached through its cursor (`pageName`). */
export const hasCursor = (url: string, pageName: string): boolean =>
  new URL(url, 'http://localhost').searchParams.has(pageName)

const NOT_READY = { ready: false, tabs: [], allowedActions: [], categories: [] }

/** The scope `url` names, read without the inbox's configuration. */
export const urlScope = (url: string): InboxScope => listScope(url, NOT_READY)

/** The address bar's path and query. Browser only. */
export const locationUrl = (): string => `${window.location.pathname}${window.location.search}`

const pathOf = (url: string) => new URL(url, 'http://localhost').pathname

/** The browser's time zone, read after hydration. */
export const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

const warnedAbsent = new WeakSet<object>()

/**
 * Warns once per inbox that its page prop is missing (`shareInbox` not wired,
 * or a page outside the middleware). Call it from an effect, only for a
 * missing prop, not for `null` (nobody is signed in).
 */
export function warnInboxPropMissing(inbox: object): void {
  if (warnedAbsent.has(inbox)) return
  warnedAbsent.add(inbox)
  console.warn(
    '[adonis-inertia-notifications] inbox prop missing: wire shareInbox(ctx) or check auth'
  )
}

type ScrollRoot = (() => HTMLElement | null) | undefined

/**
 * What scrolls the list: the element `scrollRoot` names (`null` from it is
 * the window), else the nearest ancestor that is a real scroll box, else
 * `null` for the window. Not cached: a layout may change.
 *
 * A real scroll box has overflow `auto | scroll` and more content than
 * height. The height check matters because `overflow-x: hidden` alone makes
 * the computed `overflow-y` `auto`, so a wrapper that never scrolls would
 * pass for a scroller.
 */
export function scrollerOf(element: HTMLElement, scrollRoot: ScrollRoot): HTMLElement | null {
  if (scrollRoot) return scrollRoot()
  for (let el = element.parentElement; el; el = el.parentElement) {
    if (el === document.body || el === document.documentElement) break
    if (el.scrollHeight <= el.clientHeight) continue
    if (/(auto|scroll|overlay)/.test(getComputedStyle(el).overflowY)) return el
  }
  return null
}

/** How far the list's top is below the top of what scrolls it (negative once scrolled past). */
export function offsetInScroller(element: HTMLElement, scrollRoot: ScrollRoot): number {
  const scroller = scrollerOf(element, scrollRoot)
  const top = scroller ? scroller.getBoundingClientRect().top : 0
  return element.getBoundingClientRect().top - top
}

/** Scrolls what scrolls the list so its top is at the top again. */
export function scrollToList(element: HTMLElement, scrollRoot: ScrollRoot): void {
  const by = { top: offsetInScroller(element, scrollRoot) }
  const scroller = scrollerOf(element, scrollRoot)
  if (scroller) scroller.scrollBy(by)
  else window.scrollBy(by)
}

/** The first page the server rendered: what `inbox.page()` returns, plus the next cursor. */
export interface NotificationListInitial {
  filter: InboxFilter
  tab: string | null
  category: string | null
  /** The `notifications` prop of `inbox.page()` (`{ data }`), or the items themselves. */
  notifications: { data: InboxItem[] } | InboxItem[]
  /** The cursor of the next page (`inbox.page()`'s `nextCursor`): `null` when there is none. */
  nextCursor?: string | null
  /** The inbox's revision when the page was read: tells server-sent rows (kept) from others (reloaded once). */
  revision?: string | null
  /** `inbox.page()`'s arrival marks, read before the rows (see `InboxViewInitial`). */
  latest?: string | null
  visible?: number
}

/** The url a list page just wrote, and the address it replaced. */
export interface WrittenUrl {
  href: string
  from: string
}

/**
 * The page's url: `snapshotUrl` on the server and while hydrating
 * (`location` is `undefined`), the address bar after. Inertia writes a url
 * the list just wrote to the history a moment later, so until the address
 * bar leaves `written.from`, the written one counts.
 */
export function pageUrl(
  location: string | undefined,
  snapshotUrl: string | undefined,
  written: WrittenUrl | null
): string | undefined {
  if (location === undefined) return snapshotUrl
  return written !== null && written.from === location ? written.href : location
}

/** Whether the written url has served (the address bar left `from`): forget it then. */
export function writtenServed(written: WrittenUrl | null, location: string | undefined): boolean {
  return written !== null && location !== undefined && location !== written.from
}

export interface ListPageStartOptions {
  /** The `initial` prop: the server's first page. */
  given: NotificationListInitial | null | undefined
  /** The page's url (`pageUrl`); `undefined` in a server render without the provider. */
  url: string | undefined
  syncUrl: boolean
  pageName: string
  /** The inbox's shared state: which tabs, categories and filters exist. */
  shared: Pick<InboxSharedState, 'tabs' | 'allowedActions' | 'categories'> & { ready?: boolean }
}

/** Where a list page starts. */
export interface ListPageStart {
  /** The url's scope (`null`: the view's own, without `syncUrl` or a url). */
  wanted: InboxScope | null
  /** `wanted` by value: a change of it is a scope to load. */
  wantedKey: string | null
  /** Where the view starts: the url's scope, with the server's page when it is of that scope and not reached by cursor. */
  initial: InboxViewInitial | undefined
  /** What `initial` is made of, by value (`sameStart`). */
  key: string
  /** The rows `initial` takes, by identity (`sameStart`). */
  items: readonly InboxItem[] | undefined
}

const scopeKey = (scope: InboxScope) => `${scope.filter}|${scope.tab ?? ''}|${scope.category ?? ''}`

const keyOf = (parts: unknown[]) =>
  parts.map((part) => (part === undefined ? 'u' : JSON.stringify(part))).join('|')

/** Where a list page starts: the scope the url asks for, and the server's page when it is that one. */
export function listPageStart(opts: ListPageStartOptions): ListPageStart {
  const { url, syncUrl, pageName } = opts
  const given = opts.given ?? null
  const wanted = syncUrl && url !== undefined ? listScope(url, opts.shared) : null
  const givenItems = given
    ? Array.isArray(given.notifications)
      ? given.notifications
      : given.notifications?.data
    : undefined
  // A page reached through its cursor is not the list's top.
  const takesGiven =
    given !== null &&
    (wanted === null || sameScope(given, wanted)) &&
    !(syncUrl && url !== undefined && hasCursor(url, pageName))
  const scope = takesGiven ? given : wanted
  const wantedKey = wanted && scopeKey(wanted)
  let initial: InboxViewInitial | undefined
  let items: InboxItem[] | undefined
  if (scope) {
    initial = { filter: scope.filter, tab: scope.tab, category: scope.category }
    if (takesGiven && Array.isArray(givenItems)) {
      items = givenItems
      initial.items = givenItems
      initial.nextCursor = given.nextCursor ?? null
      initial.revision = given.revision
      if (given.latest !== undefined) initial.latest = given.latest
      if (given.visible !== undefined) initial.visible = given.visible
    }
  }
  const key = keyOf(
    initial === undefined
      ? [null]
      : [
          scopeKey(initial as InboxScope),
          items !== undefined,
          initial.nextCursor,
          initial.revision,
          initial.latest,
          initial.visible,
        ]
  )
  return { wanted, wantedKey, initial, key, items }
}

/**
 * Whether two starts give the view the same `initial` (scope and marks by
 * value, rows by identity), so an inline `initial` object does not restart it.
 */
export function sameStart(a: ListPageStart, b: ListPageStart): boolean {
  return a.key === b.key && a.items === b.items
}

/** The list page's props the controller reads, at each use. */
export interface ListPageSettings {
  syncUrl: boolean
  pageName: string
  scrollRoot?: () => HTMLElement | null
  loadMore: 'scroll' | 'button'
  buffer: number
}

export interface ListPageOptions {
  view: InboxView
  inbox: InboxApi
  bindings: Pick<InertiaBindings, 'setUrl'>
  /** The page's root element (it holds the rows). */
  root: () => HTMLElement | null
  /** The infinite scroll's sentinel, while the list renders one. */
  sentinel: () => HTMLElement | null
  settings: () => ListPageSettings
  /**
   * The url this list just wrote and the address it replaced, or `null`
   * once back/forward moved the page or the `setUrl` write settled. A
   * settled write passes itself as `forgotten`: forget it only if it is
   * still the one kept.
   */
  onWritten: (written: WrittenUrl | null, forgotten?: WrittenUrl) => void
}

export interface ListPageController {
  /**
   * Follows back and forward on the page's own path, and holds arrivals
   * while the list's top is scrolled out of view. Returns the disposer.
   */
  mount(): () => void
  /** Loads `wanted` (`null`: the view's own scope) once the inbox is ready, unless already shown or loading. */
  loadScope(wanted: InboxScope | null): void
  /**
   * Writes the url of the scope shown, unless it already names it, via the
   * bindings' `setUrl` or else the history. `push` adds a history entry;
   * without it, one is added only after `navigated()`. Needs `syncUrl`.
   */
  writeScope(scope: InboxScope, opts?: { push: boolean }): void
  /**
   * With `loadMore: 'scroll'`, loads the next page when the sentinel is in
   * view or within `buffer` pixels. Call again after each list change.
   * Returns the disposer.
   */
  observeSentinel(): () => void
  /** A click on a tab or chip: the next scope change adds a history entry and starts at the top. */
  navigated(): void
  /** The "N new" button: shows the held items, back at the list's top, then focuses the first. */
  showPending(): void
  /** Focuses the first row, else the page (after a batch empties the selection). */
  focusFirst(): void
  /** Call after each render: the page's own path, for back and forward. */
  afterRender(): void
}

/**
 * While a list page shows, its banner reports failed actions, so their toast
 * is suppressed. Returns the release, which also clears the error message.
 * Tied to the inbox, not a controller.
 */
export function claimListErrors(inbox: InboxApi): () => void {
  const release = claimActionErrors(inbox)
  return () => {
    release()
    if (inbox.store.getSnapshot().actionError !== null) inbox.clearError()
  }
}

/** The list page's controller. Creating it starts nothing; `mount` and `observeSentinel` return disposers. */
export function createListPageController(opts: ListPageOptions): ListPageController {
  const { view, inbox, root, settings } = opts
  // Set by a click on a tab or chip; other scope changes replace the entry.
  let pushNext = false
  // Path at the last render: history entries of other pages are ignored.
  let ownPath: string | null = null
  // The last write not yet settled: a newer one is never forgotten by an older.
  let lastWrite: WrittenUrl | null = null

  const focusFirst = () => {
    const element = root()
    const target = element?.querySelector<HTMLElement>('[data-inbox-item]') ?? element
    target?.focus({ preventScroll: true })
  }

  return {
    mount() {
      // Back and forward: the list follows the url. Inertia re-renders from
      // history only after decrypting, later; this covers entries it does not restore.
      const onPopState = () => {
        if (!settings().syncUrl) return
        const current = locationUrl()
        if (pathOf(current) !== ownPath) return
        lastWrite = null
        opts.onWritten(null)
        const live = view.store.getSnapshot()
        const target = listScope(current, inbox.store.getSnapshot())
        if (!sameScope(live, target) || (!live.loaded && !live.loading)) void view.load(target)
      }
      window.addEventListener('popstate', onPopState)

      // Arrivals wait behind the "N new" button while the list's top is
      // scrolled out of view. Element scrolls do not bubble, so listen in
      // the capture phase at the window to catch whichever ancestor scrolls.
      // Checks read layout, so scrolls of boxes not containing the list are
      // ignored and the rest are coalesced to one check per frame.
      let holding = false
      let frame: number | null = null
      const check = () => {
        frame = null
        const element = root()
        const scrolled = element !== null && offsetInScroller(element, settings().scrollRoot) < 0
        if (scrolled === holding) return
        holding = scrolled
        view.holdArrivals(scrolled)
      }
      const schedule = () => {
        if (frame === null) frame = requestAnimationFrame(check)
      }
      const onScroll = (event: Event) => {
        // The window is not a Node; the document and its root element contain the list.
        const target = event.target
        const element = root()
        if (target instanceof Node && element !== null && !target.contains(element)) return
        schedule()
      }
      check()
      const options = { capture: true, passive: true }
      window.addEventListener('scroll', onScroll, options)
      window.addEventListener('resize', schedule, { passive: true })

      return () => {
        window.removeEventListener('popstate', onPopState)
        window.removeEventListener('scroll', onScroll, options)
        window.removeEventListener('resize', schedule)
        if (frame !== null) cancelAnimationFrame(frame)
        if (holding) view.holdArrivals(false)
      }
    },

    loadScope(wanted) {
      if (!inbox.store.getSnapshot().ready) return
      const live = view.store.getSnapshot()
      const target = wanted ?? { filter: live.filter, tab: live.tab, category: live.category }
      if (sameScope(live, target) && (live.loaded || live.loading)) return
      void view.load(target)
    },

    writeScope(scope, writeOpts) {
      const { syncUrl, pageName } = settings()
      if (!syncUrl) return
      const push = writeOpts?.push ?? pushNext
      pushNext = false
      const current = locationUrl()
      // The url names the list shown, from its top (no cursor).
      if (sameScope(urlScope(current), scope) && !hasCursor(current, pageName)) return
      const href = `${listHref(scope, current, pageName)}${window.location.hash}`
      // Called on `bindings` itself: it may be a class instance.
      const done = opts.bindings.setUrl
        ? opts.bindings.setUrl(href, { replace: !push })
        : push
          ? window.history.pushState(window.history.state, '', href)
          : window.history.replaceState(window.history.state, '', href)
      const written = { href, from: current }
      lastWrite = written
      opts.onWritten(written)
      // Once the write is over (or dropped by Inertia for a newer visit),
      // the address bar is the page's url again.
      if (done && typeof done.then === 'function') {
        const over = () => {
          if (lastWrite !== written) return
          lastWrite = null
          opts.onWritten(null, written)
        }
        void done.then(over, over)
      }
    },

    observeSentinel() {
      const { loadMore, buffer, scrollRoot } = settings()
      const sentinel = opts.sentinel()
      if (loadMore !== 'scroll' || !sentinel || typeof IntersectionObserver === 'undefined') {
        return () => {}
      }
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) void view.loadMore()
        },
        {
          root: scrollerOf(sentinel, scrollRoot) ?? undefined,
          rootMargin: `0px 0px ${buffer}px 0px`,
        }
      )
      observer.observe(sentinel)
      return () => observer.disconnect()
    },

    navigated() {
      pushNext = true
      const element = root()
      const { scrollRoot } = settings()
      if (element && offsetInScroller(element, scrollRoot) < 0) scrollToList(element, scrollRoot)
    },

    showPending() {
      view.showPending()
      const element = root()
      if (element) scrollToList(element, settings().scrollRoot)
      requestAnimationFrame(focusFirst)
    },

    focusFirst,

    afterRender() {
      ownPath = pathOf(locationUrl())
    },
  }
}
