// Adapted from inertiaui/notifications (react/src/NotificationCenter.tsx, react/src/NotificationList.tsx), MIT, © Protone Media B.V.
//
// The list of the notification center, shared by the panel and the list
// page: its states (loading, empty, error, a failed next page), the items
// with their groups, the "N new" button, the sentinel of the infinite
// scroll, the message of a failed action, and the hooks that drive it (one
// minute clock, the seen tracker, the keyboard handlers, stable props).
// Internal: not exported from the package entries.
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react'

import type { InboxItem } from '../../wire.js'
import type { InboxApi, InboxState, InboxView } from '../core/inbox_store.js'
import type { InboxFilter } from '../core/inbox_reducers.js'
import { cn } from '../ui/cn.js'
import { groupByDay } from '../ui/day_groups.js'
import {
  groupItems,
  itemControls,
  runItemControl,
  type InboxItemLabels,
  type SnoozeOption,
} from '../ui/inbox_item.js'
import {
  emptyText,
  listLabel,
  listState,
  type InboxListLabels,
  type ListKeyHandlers,
} from '../ui/notification_center.js'
import { createSeenTracker, type SeenTracker } from '../ui/seen_tracker.js'
import * as styles from './classes.js'
import type { NotificationCenterClasses, NotificationListClasses } from './classes.js'
import { ItemGroup } from './item_group.js'
import type { NotificationItemProps } from './notification_item.js'
import { Icon, type IconValue, type ReactIconResolver } from './parts.js'
import type { InboxActions } from './use_notifications.js'
import type { Selection } from './use_selection.js'

/** What `renderEmpty` receives: the scope of the empty list. */
export interface InboxListEmptyProps {
  filter: InboxFilter
  tab: string | null
  category: string | null
}

/** What `renderError` receives: loading the list failed, or with `more`, its next page. */
export interface InboxListErrorProps {
  more: boolean
  error: Error
  /** Loads again: the first page, or the next one (the rows shown stay). */
  retry(): void
}

/** The render props of the list's parts. */
export interface InboxListRenderProps {
  /**
   * Replaces each item's content; receives the built-in item's props, so it
   * may fall back to `<NotificationItem {...props} />`. Keep it stable.
   */
  renderItem?: (item: InboxItem, now: number, props: NotificationItemProps) => ReactNode
  /** Replaces the empty text. */
  renderEmpty?: (props: InboxListEmptyProps) => ReactNode
  /** Replaces the spinner while the list loads. */
  renderLoading?: () => ReactNode
  /** Replaces the message and the button shown when loading the list, or its next page, failed. */
  renderError?: (props: InboxListErrorProps) => ReactNode
}

// ---- a minute clock -----------------------------------------------------

const subscribeNothing = () => () => {}

/** One clock for every list on the page, ticking each minute while some list subscribes. */
function createClock(interval = 60_000) {
  const listeners = new Set<() => void>()
  let now = Date.now()
  let timer: ReturnType<typeof setInterval> | undefined
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (timer === undefined) {
        // A list that shows again reads the current time at once.
        now = Date.now()
        timer = setInterval(() => {
          now = Date.now()
          listeners.forEach((fn) => fn())
        }, interval)
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          clearInterval(timer)
          timer = undefined
        }
      }
    },
    getSnapshot: () => now,
  }
}

const clock = createClock()

/**
 * The current time for the relative times of a list, updated each minute
 * while `active` (an open panel, a page on screen). Items start no timer.
 * `serverNow` is the time of a server render and of the browser's
 * hydration of it (a time both agree on, such as the page's `counts.at`):
 * the live clock takes over right after.
 */
export function useMinuteClock(active: boolean, serverNow?: number): number {
  const getServerSnapshot = useCallback(
    () => (serverNow === undefined ? clock.getSnapshot() : serverNow),
    [serverNow]
  )
  return useSyncExternalStore(
    active ? clock.subscribe : subscribeNothing,
    clock.getSnapshot,
    getServerSnapshot
  )
}

/** Whether the page is in front (`document.visibilityState`). */
const pageVisible = () => document.visibilityState !== 'hidden'

function subscribeVisibility(listener: () => void) {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

/**
 * Whether the page is in front, for the minute clock: a hidden tab starts no
 * timer and reads the current time when it shows again. `true` on the
 * server and while hydrating.
 */
export function usePageVisible(): boolean {
  return useSyncExternalStore(subscribeVisibility, pageVisible, () => true)
}

// ---- stable props ---------------------------------------------------------

const shallowEqual = (a: object | undefined, b: object | undefined): boolean => {
  if (a === b) return true
  if (!a || !b) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  return (
    ka.length === kb.length &&
    ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  )
}

/**
 * The previous object while the new one has the same entries, so an inline
 * `labels={{ ... }}` does not render every memoized item again.
 */
export function useShallowStable<T extends object | undefined>(value: T): T {
  // Written while rendering on purpose: the result depends only on the
  // entries of `value`, so a render React throws away leaves nothing wrong.
  const held = useRef(value)
  if (!shallowEqual(held.current, value)) held.current = value
  return held.current
}

/**
 * A function of stable identity that calls the latest `fn` (an event
 * handler: it only runs after the render that passed it committed), or
 * `undefined` while there is none.
 */
export function useEventHandler<A extends unknown[], R>(
  fn: ((...args: A) => R) | undefined
): ((...args: A) => R) | undefined {
  const latest = useRef(fn)
  useLayoutEffect(() => {
    latest.current = fn
  })
  const stable = useCallback((...args: A) => latest.current!(...args), [])
  return fn ? stable : undefined
}

// ---- seen tracking ----------------------------------------------------------

/**
 * The items a user saw are marked seen, one by one: a tracker
 * (`createSeenTracker`) rooted at the list's scroller runs while `active`
 * (the panel is open) and watches every row. Returns the `itemRef` for
 * `ItemGroup`: one stable callback per id.
 */
export function useSeenTracking(
  inbox: InboxApi,
  root: () => Element | null,
  active: boolean
): (item: InboxItem) => Ref<HTMLLIElement> {
  const elements = useRef(new Map<string, Element>())
  const stops = useRef(new Map<string, () => void>())
  const refs = useRef(new Map<string, (el: HTMLLIElement | null) => void>())
  const tracker = useRef<SeenTracker | null>(null)

  // Rows whose element went away in this commit; let go on the next
  // microtask unless the same row came back (StrictMode calls each ref
  // callback with the element, null, then the element again; a ref callback
  // that changed identity is called with null, then the new one with it).
  const leaving = useRef(new Set<string>())

  const refFor = useCallback((item: InboxItem) => {
    const id = item.id
    let ref = refs.current.get(id)
    if (!ref) {
      const own: (el: HTMLLIElement | null) => void = (el) => {
        if (el) {
          // The callback a re-attached row keeps: later renders hand it out again.
          refs.current.set(id, own)
          leaving.current.delete(id)
          // The same element, still watched: nothing to restart (its dwell runs on).
          if (elements.current.get(id) === el && stops.current.has(id)) return
          stops.current.get(id)?.()
          stops.current.delete(id)
          elements.current.set(id, el)
          if (tracker.current && el.isConnected) {
            stops.current.set(id, tracker.current.observe(el, id))
          }
          return
        }
        if (refs.current.get(id) === own) refs.current.delete(id)
        leaving.current.add(id)
        queueMicrotask(() => {
          if (!leaving.current.delete(id)) return
          stops.current.get(id)?.()
          stops.current.delete(id)
          elements.current.delete(id)
        })
      }
      ref = own
      refs.current.set(id, ref)
    }
    return ref
  }, [])

  useLayoutEffect(() => {
    if (!active) return
    const current = createSeenTracker(inbox, { root: root() })
    tracker.current = current
    // Rows rendered while the panel was closed are watched from now on.
    for (const [id, el] of elements.current) {
      if (el.isConnected) stops.current.set(id, current.observe(el, id))
    }
    return () => {
      tracker.current = null
      stops.current.forEach((stop) => stop())
      stops.current.clear()
      current.dispose()
    }
    // `root` reads a ref (the scroller of this mount): not a dependency.
  }, [active, inbox])

  return refFor
}

// ---- tail verification ---------------------------------------------------

/**
 * Verifies the rows below `verifyFrom` (`view.verify()`) once the first of
 * them comes into view, or is above the view already (the reader scrolled
 * past it: they read inside the rows to verify): an IntersectionObserver on
 * that row (`root` is what scrolls the list, `null` the window), so nothing
 * runs per scroll event.
 * A check that ends with rows still to verify (it failed) is tried again
 * on the next scroll of the page, coalesced into one animation frame, and
 * only while the row is in view or above it: never in a loop.
 */
export function useTailVerification(
  view: Pick<InboxView, 'verify' | 'store'>,
  verifyFrom: string | null,
  items: readonly InboxItem[],
  group: boolean,
  container: () => Element | null,
  root: () => Element | null,
  active: boolean
): void {
  // The rendered row that holds the first item to verify: the item's own
  // row, or the head of its group when a collapsed group gathered it (its
  // inner rows are not rendered, and could never come into view).
  const first = useMemo(() => {
    if (verifyFrom === null) return undefined
    const below = (item: InboxItem) => item.id < verifyFrom
    return groupItems(items, group).find((entry) => below(entry.item) || entry.others.some(below))
      ?.item.id
  }, [items, group, verifyFrom])
  useLayoutEffect(() => {
    if (!active || first === undefined || typeof IntersectionObserver === 'undefined') return
    const rows = Array.from(container()?.querySelectorAll<HTMLElement>('[data-inbox-item]') ?? [])
    // A custom list that renders rows of its own: the first rendered row to verify.
    const element =
      rows.find((row) => row.dataset.inboxId === first) ??
      rows.find((row) => verifyFrom !== null && (row.dataset.inboxId ?? '') < verifyFrom)
    if (!element) return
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
    // `container` and `root` read refs of this mount: not dependencies.
  }, [active, first, view])
}

// ---- keyboard -------------------------------------------------------------

/**
 * The handlers of `handleListKeydown` for a list: U and E run the read and
 * archive control the item shows (`itemControls`, so a key never does what
 * no visible control offers, and `delete` never runs from a key), H presses
 * the item's snooze button (it opens the snooze times, or unsnoozes in the
 * Snoozed list or a snoozed item; a custom item without the button is
 * unsnoozed when that is what it offers), X toggles the item's checkbox
 * (only while items are selectable), Enter opens the item (`open`: marks it
 * read and visits its url). A missing handler makes its key inert. Stable
 * while what the server allows does not change.
 */
export function useListKeyHandlers(
  state: Pick<InboxState, 'items' | 'allowedActions' | 'selectable' | 'filter'> &
    Pick<
      InboxActions,
      | 'read'
      | 'unread'
      | 'archive'
      | 'unarchive'
      | 'remove'
      | 'open'
      | 'snooze'
      | 'unsnooze'
      | 'mute'
      | 'unmute'
    >,
  selection: Pick<Selection, 'selectedIds' | 'toggle'>
): ListKeyHandlers {
  const latest = useRef({ state, selection })
  useLayoutEffect(() => {
    latest.current = { state, selection }
  })
  const allowed = state.allowedActions
  const allows = (...names: string[]) => names.some((name) => allowed.includes(name))
  const canRead = allows('read', 'unread')
  const canArchive = allows('archive', 'unarchive')
  const canSnooze = allows('snooze', 'unsnooze')
  const selectable = state.selectable

  return useMemo(() => {
    const find = (id: string) => latest.current.state.items.find((item) => item.id === id)
    const control = (kind: 'read' | 'archive') => (id: string) => {
      const item = find(id)
      if (!item) return
      const { state: current } = latest.current
      // The time of the key press: what the row shows then.
      const name = itemControls(item, current.allowedActions, {
        filter: current.filter,
        now: new Date(),
      })[kind]
      if (name) void runItemControl(current, name, id)
    }
    const handlers: ListKeyHandlers = {
      open: (id) => {
        const item = find(id)
        if (item) latest.current.state.open(item)
      },
    }
    if (canRead) handlers.read = control('read')
    if (canArchive) handlers.archive = control('archive')
    if (canSnooze) {
      handlers.snooze = (id, element) => {
        // The row's own button (not one of a group's inner rows).
        const button = [...element.querySelectorAll<HTMLElement>('[data-inbox-snooze]')].find(
          (el) => el.closest('[data-inbox-item]') === element
        )
        if (button) return button.click()
        const item = find(id)
        if (!item) return
        const { state: current } = latest.current
        const name = itemControls(item, current.allowedActions, {
          filter: current.filter,
          now: new Date(),
        }).snooze
        if (name === 'unsnooze') void runItemControl(current, name, id)
      }
    }
    if (selectable) {
      handlers.select = (id) => {
        const { selection: current } = latest.current
        current.toggle(id, !current.selectedIds.has(id))
      }
    }
    return handlers
  }, [canRead, canArchive, canSnooze, selectable])
}

// ---- the list -------------------------------------------------------------

/** Texts of the list and its items. */
export type InboxListBodyLabels = InboxItemLabels & InboxListLabels

export interface InboxListBodyProps extends InboxListRenderProps {
  /** The view's state and actions (`useNotifications({ view })`). */
  state: InboxState & InboxActions
  selection: Selection
  now: number
  /** Show the items of a group as one, with a toggle for the others. */
  group: boolean
  locale?: string
  labels?: InboxListBodyLabels
  classes?: NotificationCenterClasses & NotificationListClasses
  icons?: Readonly<Record<string, IconValue>>
  iconResolver?: ReactIconResolver | null
  onItemClick?: (item: InboxItem, event: MouseEvent<HTMLElement>) => void
  onAction?: (item: InboxItem, index: number, event: MouseEvent) => void
  /** The rows' ref (`useSeenTracking`). */
  itemRef?: (item: InboxItem) => Ref<HTMLLIElement>
  /** The element the infinite scroll watches, at the end of the list. */
  sentinelRef: Ref<HTMLDivElement>
  /** The "N new" button: show the held items (and scroll to them). */
  onShowPending: () => void
  /**
   * How the next page loads: `scroll` renders the sentinel (`sentinelRef`)
   * that the caller watches, `button` a "Load more" button. Defaults to `scroll`.
   */
  loadMore?: 'scroll' | 'button'
  /**
   * Splits the items under day headings (Today, Yesterday, the date), in
   * this time zone; `idPrefix` names the headings, which name their lists.
   */
  byDay?: { timeZone: string; idPrefix: string } | null
  /** The list page: the "N new" row sticks below the app's sticky header (`--inbox-sticky-top`). */
  sticky?: boolean
  /** The snooze times the items offer, in place of the built-in ones. Keep it stable. */
  snooze?: (now: Date) => SnoozeOption[]
}

const NO_CLASSES: NotificationCenterClasses & NotificationListClasses = {}

/**
 * The content of a list's scroller: the "N new" button, then the spinner,
 * the error, the empty text, or the items (with a failed next page's
 * message, or the sentinel). Each state is a direct child of the scroller
 * (`role="status"`, `[data-inbox-error]`, `[data-inbox-empty]`), as the
 * theme expects.
 */
export function InboxListBody({
  state,
  selection,
  now,
  group,
  locale,
  labels,
  classes = NO_CLASSES,
  icons,
  iconResolver,
  onItemClick,
  onAction,
  itemRef,
  sentinelRef,
  onShowPending,
  loadMore: loadMoreMode = 'scroll',
  byDay = null,
  sticky = false,
  snooze,
  renderItem,
  renderEmpty,
  renderLoading,
  renderError,
}: InboxListBodyProps) {
  const groups = useMemo(() => groupItems(state.items, group), [state.items, group])
  const today = listLabel(labels, 'today')
  const yesterday = listLabel(labels, 'yesterday')
  const timeZone = byDay?.timeZone
  const days = useMemo(
    () =>
      timeZone === undefined
        ? null
        : groupByDay(groups, (entry) => entry.item.createdAt, {
            now,
            timeZone,
            locale,
            labels: { today, yesterday },
          }),
    [groups, now, timeZone, locale, today, yesterday]
  )
  const list = listState(state)
  const load = state.load
  const loadMore = state.loadMore

  const errorBlock = (more: boolean, error: Error, retry: () => void): ReactNode =>
    renderError ? (
      renderError({ more, error, retry })
    ) : (
      <>
        <p role="alert">{listLabel(labels, 'error')}</p>
        <button
          type="button"
          data-inbox-retry=""
          className={styles.itemSecondaryActionClass}
          onClick={retry}
        >
          {listLabel(labels, 'retry')}
        </button>
      </>
    )

  let content: ReactNode
  if (list === 'loading') {
    content = (
      <div role="status" className={styles.stateClass}>
        {renderLoading ? (
          renderLoading()
        ) : (
          <>
            <Icon
              name="spinner"
              context="inbox"
              icons={icons}
              resolver={iconResolver}
              className={cn(styles.stateIconClass, 'motion-safe:animate-spin')}
            />
            <span className={styles.srOnlyClass}>{listLabel(labels, 'loading')}</span>
          </>
        )}
      </div>
    )
  } else if (list === 'error') {
    content = (
      <div data-inbox-error="" className={styles.stateClass}>
        {errorBlock(false, state.error!, () => void load())}
      </div>
    )
  } else if (list === 'empty') {
    content = (
      <div data-inbox-empty="" className={styles.stateClass}>
        {renderEmpty ? (
          renderEmpty({ filter: state.filter, tab: state.tab, category: state.category })
        ) : (
          <>
            <Icon
              name="empty"
              context="inbox"
              icons={icons}
              resolver={iconResolver}
              className={styles.stateIconClass}
            />
            <p>{emptyText(state.filter, labels)}</p>
          </>
        )}
      </div>
    )
  } else {
    // A failed next page keeps the rows, with its own retry of that page.
    const failed = state.moreFailed && !state.loading ? state.error : null
    const itemGroups = (entries: typeof groups) =>
      entries.map((entry) => (
        <ItemGroup
          key={entry.key}
          group={entry}
          now={now}
          locale={locale}
          filter={state.filter}
          snooze={snooze}
          selectable={state.selectable}
          selectedIds={selection.selectedIds}
          onSelect={state.selectable ? selection.toggle : undefined}
          labels={labels}
          classes={classes}
          icons={icons}
          iconResolver={iconResolver}
          onItemClick={onItemClick}
          onAction={onAction}
          renderItem={renderItem}
          itemRef={itemRef}
        />
      ))
    const listProps = {
      'role': 'list',
      'data-inbox-list': '',
      'data-inbox-selecting': selection.selecting ? '' : undefined,
      'className': cn(styles.inboxListClass, classes.list),
    }
    let next: ReactNode = null
    if (failed !== null) {
      next = (
        <div data-inbox-more-failed="" className={styles.stateClass}>
          {errorBlock(true, failed, () => void loadMore())}
        </div>
      )
    } else if (state.nextCursor !== null && loadMoreMode === 'button') {
      next = (
        <div className={styles.loadingMoreClass}>
          <button
            type="button"
            data-inbox-load-more=""
            aria-busy={state.loading || undefined}
            aria-disabled={state.loading || undefined}
            className={styles.itemSecondaryActionClass}
            onClick={() => void loadMore()}
          >
            {listLabel(labels, 'loadMore')}
          </button>
        </div>
      )
    } else if (state.nextCursor !== null) {
      next = (
        <div
          ref={sentinelRef}
          aria-hidden="true"
          data-inbox-sentinel=""
          className={styles.loadingMoreClass}
        >
          {state.loading && (
            <Icon
              name="spinner"
              context="inbox"
              icons={icons}
              resolver={iconResolver}
              className={styles.spinnerClass}
            />
          )}
        </div>
      )
    }
    content = (
      <>
        {days === null || byDay === null ? (
          <ul {...listProps}>{itemGroups(groups)}</ul>
        ) : (
          // One list per day, named by its heading: J/K still walk every item.
          days.map((day) => {
            const headingId = `${byDay.idPrefix}-${day.key}`
            return (
              <div key={day.key} data-inbox-day={day.key} className={classes.day}>
                <h2
                  id={headingId}
                  // The date's text follows the locale, which a server may not share.
                  suppressHydrationWarning
                  className={cn(styles.dayHeadingClass, classes.dayHeading)}
                >
                  {day.label}
                </h2>
                <ul {...listProps} aria-labelledby={headingId}>
                  {itemGroups(day.entries)}
                </ul>
              </div>
            )
          })
        )}
        {next}
      </>
    )
  }

  return (
    <>
      <div aria-live="polite" className={sticky ? styles.pagePillRowClass : styles.newPillRowClass}>
        {state.pending.length > 0 && (
          <button
            type="button"
            data-inbox-show-new=""
            className={styles.newPillClass}
            onClick={onShowPending}
          >
            {listLabel(labels, 'showNew', { count: state.pending.length })}
          </button>
        )}
      </div>
      {content}
    </>
  )
}

/**
 * The message of a failed action (`actionError`, shared by every list),
 * with a button that clears it. Nothing while no action failed.
 */
export function ActionErrorBanner({
  error,
  onDismiss,
  labels,
}: {
  error: Error | null
  onDismiss: () => void
  labels?: InboxListLabels
}) {
  if (error === null) return null
  return (
    <div role="alert" data-inbox-action-error="" className={styles.actionErrorClass}>
      <span>{listLabel(labels, 'updateFailed')}</span>
      <button type="button" className={styles.textButtonClass} onClick={onDismiss}>
        {listLabel(labels, 'dismissError')}
      </button>
    </div>
  )
}
