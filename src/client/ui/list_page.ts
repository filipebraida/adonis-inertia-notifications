// Adapted from inertiaui/notifications (react/src/NotificationList.tsx), MIT, © Protone Media B.V.
//
// What the list page does around its rows, framework-free: the url that
// names the scope it shows, back and forward, the arrivals held while the
// page is scrolled away from the list's top, the infinite scroll, and its
// claim on failed actions. A framework layer creates one controller per
// view, mounts it while the page shows, and calls the rest from its effects.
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
 * Warns once per inbox that the page says nothing about the inbox (its prop
 * is missing: `shareInbox` not wired, a page outside the middleware). Call
 * it from an effect, only when the prop is missing (not `null`: nobody is
 * signed in, nothing to fix).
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
 * What scrolls the list right now: the element `scrollRoot` names (`null`
 * from it is the window), or the nearest ancestor that is a real scroll
 * box, or `null` for the window.
 *
 * A real scroll box clips its content (`overflow-y: auto | scroll`) and has
 * more content than height. The second half matters: `overflow-x: hidden`
 * alone makes the computed `overflow-y` `auto` (CSS), so a wrapper that
 * only hides horizontal overflow would pass for a scroller while it grows
 * with its content and never scrolls. Taken for one, the end of the list
 * would always be "in view" inside it (every page loads at once), its
 * scroll events would never come, and scrolling it back would do nothing.
 * Asked each time (never cached): a box starts to scroll when the list
 * outgrows it, and a layout may change.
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

// ---- where the page starts -----------------------------------------------------

/**
 * The first page the server rendered: what `inbox.page()` returns (its
 * scope and the `notifications` scroll prop), with the cursor of the next
 * page from the page's `scrollProps`.
 */
export interface NotificationListInitial {
  filter: InboxFilter
  tab: string | null
  category: string | null
  /** The `notifications` prop of `inbox.page()` (`{ data }`), or the items themselves. */
  notifications: { data: InboxItem[] } | InboxItem[]
  /** The cursor of the next page (`inbox.page()`'s `nextCursor`): `null` when there is none. */
  nextCursor?: string | null
  /**
   * The inbox's revision when the page was read (`inbox.page()`'s): what
   * tells the rows of a page the server just sent (kept) from any other
   * (reloaded once in the background).
   */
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
 * The page's url: the provider's (`snapshotUrl`) on the server and while
 * hydrating (`location` is `undefined` then: what the server rendered
 * from), the address bar after. Right after the list wrote one, Inertia
 * writes it to the history a moment later: until the address bar moves
 * away from where it was, the written one counts.
 */
export function pageUrl(
  location: string | undefined,
  snapshotUrl: string | undefined,
  written: WrittenUrl | null
): string | undefined {
  if (location === undefined) return snapshotUrl
  return written !== null && written.from === location ? written.href : location
}

/**
 * Whether the written url has served: the address bar left where it was,
 * so a later visit back to that address (`preserveState`) is the page's.
 * Forget it then.
 */
export function writtenServed(written: WrittenUrl | null, location: string | undefined): boolean {
  return written !== null && location !== undefined && location !== written.from
}

export interface ListPageStartOptions {
  /** The `initial` prop: the server's first page. */
  given: NotificationListInitial | null | undefined
  /** The page's url (`pageUrl`); `undefined` without one (a server render without the provider). */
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
  /**
   * Where the view starts (`useNotifications({ initial })`): the url's
   * scope, with the server's first page when it is of that scope and not
   * a page reached through its cursor (those rows are not the list's top).
   */
  initial: InboxViewInitial | undefined
  /** What `initial` is made of, by value (`sameStart`). */
  key: string
  /** The rows `initial` takes, by identity (`sameStart`). */
  items: readonly InboxItem[] | undefined
}

const scopeKey = (scope: InboxScope) => `${scope.filter}|${scope.tab ?? ''}|${scope.category ?? ''}`

/** Each part as JSON, `undefined` apart from `null`. */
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
  // Not a page reached through its cursor: those rows are not the list's top.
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
 * Whether two starts give the view the same `initial`: the scope and the
 * marks by value, the rows by identity. An inline `initial` object rendered
 * again does not start the view over.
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
   * The url this list just wrote and the address it replaced (Inertia
   * writes it to the history a moment later: until the address bar moves
   * away from `from`, `href` is the page's url), or `null` once back or
   * forward moved the page, or once the bindings' `setUrl` settled (the
   * write is over, written or dropped: the address bar is the url again).
   * A settled write passes itself as `forgotten`: forget it only when it
   * is still the one kept (a replaced controller's write can settle after
   * the new controller wrote).
   */
  onWritten: (written: WrittenUrl | null, forgotten?: WrittenUrl) => void
}

export interface ListPageController {
  /**
   * While the page shows: follows back and forward on its own path, and
   * holds the arrivals while the list's top is scrolled out of view.
   * Returns the disposer, which lets the arrivals go. The claim on failed
   * actions is `claimListErrors`, which lives with the inbox.
   */
  mount(): () => void
  /**
   * Loads `wanted` (the url's scope; `null`: the view's own) once the inbox
   * is ready, unless the view already shows or loads it.
   */
  loadScope(wanted: InboxScope | null): void
  /**
   * Writes the url of the scope shown, unless it names it already (from
   * its top, without a cursor): through the bindings' `setUrl`, else the
   * history. `push` adds a history entry; without it, the entry is added
   * only after `navigated()`. Only with `syncUrl`.
   */
  writeScope(scope: InboxScope, opts?: { push: boolean }): void
  /**
   * Watches the sentinel (with `loadMore: 'scroll'`): in view, or `buffer`
   * pixels below, it loads the next page. Watch again after each change of
   * the list. Returns the disposer.
   */
  observeSentinel(): () => void
  /**
   * A click on a tab or chip: the next scope change adds a history entry,
   * and another tab starts at its top, as a visit to its link would.
   */
  navigated(): void
  /** The "N new" button: shows the held items, back at the list's top, then focuses the first. */
  showPending(): void
  /** Focuses the first row, else the page (after a batch empties the selection). */
  focusFirst(): void
  /** Call after each render: the page's own path, for back and forward. */
  afterRender(): void
}

/**
 * While a list page shows, its banner tells a failed action, so the failed
 * action's toast stays away (the claim). Returns the release, which also
 * clears the message (the store's: every list shows it) when the page
 * leaves. Its lifetime is the inbox's, not a controller's: a list whose
 * `view` changes keeps the message.
 */
export function claimListErrors(inbox: InboxApi): () => void {
  const release = claimActionErrors(inbox)
  return () => {
    release()
    if (inbox.store.getSnapshot().actionError !== null) inbox.clearError()
  }
}

/**
 * The list page's controller. Creating it starts nothing; `mount` and
 * `observeSentinel` return their disposers, and mounting again after a
 * dispose leaves one set of listeners.
 */
export function createListPageController(opts: ListPageOptions): ListPageController {
  const { view, inbox, root, settings } = opts
  // Set by a click on a tab or chip: the next change of scope adds a
  // history entry. Any other change (the fallback of a stale link, a custom
  // header's `load`) replaces the current one.
  let pushNext = false
  // The page's path at its last render: a history entry of another page is
  // that page's business.
  let ownPath: string | null = null
  // The last write not yet over (`setUrl`'s promise): only it is forgotten
  // when it settles, never a newer one.
  let lastWrite: WrittenUrl | null = null

  const focusFirst = () => {
    const element = root()
    const target = element?.querySelector<HTMLElement>('[data-inbox-item]') ?? element
    target?.focus({ preventScroll: true })
  }

  return {
    mount() {
      // Back and forward: the list follows the url. Inertia 3.11 also
      // renders the page again from the history entry (`preserveState:
      // false`: a new list, which starts on the same scope and finds it
      // loading), but only after decrypting it, later; this covers history
      // entries Inertia does not restore.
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

      // Arrivals wait behind the "N new" button while the top of the list
      // is scrolled out of view, so rows do not move under the reader.
      // Which element scrolls is asked at each check, and the scroll is
      // heard in the capture phase at the window: it sees the window's own
      // scroll and the scroll of any element (which does not bubble),
      // whichever ancestor turns out to scroll the list, now or after the
      // layout changed.
      //
      // That listener hears every scroll of the page, and a check walks the
      // ancestors reading layout (scrollHeight, computed styles), so it is
      // kept cheap: a scroll of a box that does not contain the list (a
      // sidebar, a code block) cannot move it and is ignored, and the rest
      // are coalesced into one check per animation frame.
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
      // Called on the bindings: an app's bindings may be a class instance.
      const done = opts.bindings.setUrl
        ? opts.bindings.setUrl(href, { replace: !push })
        : push
          ? window.history.pushState(window.history.state, '', href)
          : window.history.replaceState(window.history.state, '', href)
      const written = { href, from: current }
      lastWrite = written
      opts.onWritten(written)
      // Once the write is over (written, or dropped by Inertia for a newer
      // visit, which leaves the address where it was), the address bar is
      // the page's url again: the list follows it rather than a write that
      // never landed.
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
