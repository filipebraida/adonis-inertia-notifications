// Adapted from inertiaui/notifications (react/src/NotificationPreferences.tsx: the notification hours editor), MIT, © Protone Media B.V.
//
// What the notification hours editor does between the user and the store,
// for every framework layer: the ranges of a day as typed (drafts) while
// the focus stays in it, a typed time saved once the user pauses (or the
// focus leaves the day, the page is left or hidden, the editor goes), the
// days whose save went back, and where the focus goes after a range is
// added or removed. The layer renders `days()` and calls the rest from its
// event handlers. Creating it starts nothing: `listen` (mount) adds the
// page listeners, and no timer runs before an edit, so the server never
// starts one.

import type { InboxWeekday } from '../../wire.js'
import type { NotificationHoursChange } from '../core/preferences_store.js'
import type { ExternalStore } from '../core/store.js'
import { dayProblem, type HoursDays } from './notification_hours.js'

/**
 * How long a typed time waits before it is saved: a field passes through
 * values on the way to the one the user stops on (an end of "17" passes
 * through 01:00), and each would otherwise be a real save.
 */
export const TYPED_SAVE_DELAY_MS = 500

/** The timer functions, injectable for tests. */
export interface HoursEditorTimers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface HoursEditorOptions {
  /** Saves a change of the hours (the store's `setNotificationHours`). Never rejects. */
  save(change: NotificationHoursChange): Promise<void>
  /** The ranges the store holds for a day now (read once a save settles). */
  saved(day: InboxWeekday): readonly string[] | undefined
  timers?: HoursEditorTimers
}

/**
 * The editor's state between the user and the store. An external store
 * whose snapshot is a version number: it changes when what the editor
 * shows changes (render again, and read `days()` and `reverted()`).
 */
export interface HoursEditorController extends ExternalStore<number> {
  /**
   * The days to show: the store's (`saved`), with this editor's drafts on
   * top. A valid draft the store no longer holds, and that waits for no
   * save, is stale (its save was refused or failed, or the table was read
   * again): the store's show, and the draft goes.
   */
  days(saved: HoursDays): HoursDays
  /** Whether the day's last save went back (refused or failed): said by the day until it changes again. */
  reverted(day: InboxWeekday): boolean
  /**
   * Shows the day's new ranges (`next`, built on the last `days()`) and
   * saves them once they make a valid day. `typed`: from a time field,
   * kept as a draft while the day has the focus, and saved once the user
   * pauses ({@link TYPED_SAVE_DELAY_MS}) or the focus leaves the day; the
   * rest is saved at once.
   */
  edit(day: InboxWeekday, next: HoursDays, typed: boolean): void
  /** `edit` from the day's add button (range `index` is the last): the focus goes to the new range's start. */
  add(day: InboxWeekday, index: number, next: HoursDays): void
  /** `edit` from a range's remove button: the focus goes to the remove now in its place (or the last), else the add button, else the day's switch. */
  remove(day: InboxWeekday, index: number, next: HoursDays): void
  /**
   * The focus left a day's element (`focusout` on `container`): what was
   * typed is sent, and its draft goes unless it is not a valid day yet.
   * Moving within the day, or the window losing the focus (another app),
   * is not leaving it.
   */
  leaveDay(day: InboxWeekday, container: Element, relatedTarget: EventTarget | null): void
  /** Sends at once every typed day still waiting. */
  flushAll(): void
  /**
   * Sends what waits when the page goes away without an unmount (a closed
   * tab, a reload, a plain link: `pagehide`) or is hidden. The returned
   * function stops listening and sends what waits (the editor leaves the
   * page: an unmount, a deactivation). A request sent as the page closes
   * may still be cut off by the browser.
   */
  listen(win: Window): () => void
  /** After each render: moves the focus an add or a remove asked for, inside `root`. */
  afterRender(root: Element | null): void
}

const GLOBAL_TIMERS: HoursEditorTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** The same ranges, whatever their order. */
const sameRanges = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join()

/** Where the focus goes after a range is added or removed. */
type Refocus = { day: InboxWeekday; kind: 'added' | 'removed'; index: number }

export function createHoursEditor(opts: HoursEditorOptions): HoursEditorController {
  const timers = opts.timers ?? GLOBAL_TIMERS
  // The ranges of a day as typed, while its focus stays in it or while
  // they are not a valid day: the store sorts what it saves, and a range
  // must not move under the field being typed in; a range being typed is
  // not saved, and stays with its error.
  let drafts: Partial<HoursDays> = {}
  // The days whose typed ranges went back (a refused or failed save).
  let reverted: Partial<Record<InboxWeekday, true>> = {}
  // The typed ranges of each day waiting for the user to pause, and the
  // newest save sent for each day.
  const waiting = new Map<InboxWeekday, { ranges: string[]; timer: unknown }>()
  const newest = new Map<InboxWeekday, number>()
  let sent = 0
  let refocus: Refocus | null = null
  let last: HoursDays | null = null
  let version = 0
  const listeners = new Set<() => void>()
  const changed = () => {
    version++
    for (const listener of [...listeners]) listener()
  }

  /**
   * Saves a day's ranges. Once the save settles, a day the store put back
   * says so until it changes again; a day that changed because the table
   * was read again says nothing.
   */
  const save = (day: InboxWeekday, ranges: string[]) => {
    const id = ++sent
    newest.set(day, id)
    void opts.save({ days: { [day]: ranges } }).then(() => {
      if (newest.get(day) !== id) return
      newest.delete(day)
      const now = opts.saved(day)
      if (now !== undefined && !sameRanges(now, ranges)) {
        reverted = { ...reverted, [day]: true }
        changed()
      }
    })
  }

  /** Forgets the typed ranges of a day still waiting to be sent. */
  const cancelWaiting = (day: InboxWeekday) => {
    const entry = waiting.get(day)
    if (entry === undefined) return
    timers.clearTimeout(entry.timer)
    waiting.delete(day)
  }

  /** Sends at once the typed ranges of a day still waiting. */
  const flush = (day: InboxWeekday) => {
    const entry = waiting.get(day)
    if (entry === undefined) return
    cancelWaiting(day)
    save(day, entry.ranges)
  }

  const flushAll = () => {
    for (const day of [...waiting.keys()]) flush(day)
  }

  const edit = (day: InboxWeekday, next: HoursDays, typed: boolean) => {
    if (next === last) return
    let change = false
    if (reverted[day]) {
      const rest = { ...reverted }
      delete rest[day]
      reverted = rest
      change = true
    }
    const ranges = next[day]
    // Only the newest ranges of the day count.
    cancelWaiting(day)
    if (typed || drafts[day] !== undefined) {
      drafts = { ...drafts, [day]: ranges }
      change = true
    }
    if (change) changed()
    if (dayProblem(ranges) !== null) return
    if (!typed) return save(day, ranges)
    const timer = timers.setTimeout(() => {
      waiting.delete(day)
      save(day, ranges)
    }, TYPED_SAVE_DELAY_MS)
    waiting.set(day, { ranges, timer })
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => version,
    getServerSnapshot: () => version,
    days(saved) {
      // A valid draft is the store's ranges in the order typed. Once the
      // store has other ranges for the day, the draft is stale: the store's
      // are shown, and the next edit builds on them, not on the refused
      // ones. A draft still waiting to be sent is not stale: the store has
      // not seen it yet. Dropping it changes nothing shown: no signal.
      const stale = (Object.keys(drafts) as InboxWeekday[]).filter(
        (day) =>
          !waiting.has(day) &&
          dayProblem(drafts[day]!) === null &&
          !sameRanges(drafts[day]!, saved[day])
      )
      if (stale.length > 0) {
        const kept = { ...drafts }
        for (const day of stale) delete kept[day]
        drafts = kept
      }
      last = { ...saved, ...drafts }
      return last
    },
    reverted: (day) => reverted[day] === true,
    edit,
    add(day, index, next) {
      refocus = { day, kind: 'added', index: index + 1 }
      edit(day, next, false)
    },
    remove(day, index, next) {
      refocus = { day, kind: 'removed', index }
      edit(day, next, false)
    },
    leaveDay(day, container, relatedTarget) {
      if (container.contains(relatedTarget as Node | null)) return
      if (relatedTarget === null && !container.ownerDocument.hasFocus()) return
      flush(day)
      const draft = drafts[day]
      if (draft === undefined || dayProblem(draft) !== null) return
      const rest = { ...drafts }
      delete rest[day]
      drafts = rest
      changed()
    },
    flushAll,
    listen(win) {
      const leave = () => flushAll()
      const hidden = () => {
        if (win.document.visibilityState === 'hidden') flushAll()
      }
      win.addEventListener('pagehide', leave)
      win.document.addEventListener('visibilitychange', hidden)
      return () => {
        win.removeEventListener('pagehide', leave)
        win.document.removeEventListener('visibilitychange', hidden)
        flushAll()
      }
    },
    afterRender(root) {
      const target = refocus
      if (target === null) return
      refocus = null
      const day = root?.querySelector(`[data-inbox-hours-day="${target.day}"]`)
      if (!day) return
      const pick = (selector: string) => [...day.querySelectorAll<HTMLElement>(selector)]
      const removes = pick('[data-inbox-hours-remove]')
      // Added: the new range's start. Removed: the remove button now in its
      // place (or the last one), else the day's add button, else its switch.
      const next =
        target.kind === 'added'
          ? pick('[data-inbox-hours-start]')[target.index]
          : (removes[Math.min(target.index, removes.length - 1)] ??
            pick('[data-inbox-hours-add]')[0] ??
            pick('[data-inbox-hours-day-switch]')[0])
      next?.focus()
    },
  }
}

/** The element ids of an editor, from one generated base (`useId`). */
export interface HoursFieldIds {
  title: string
  description: string
  enableReason: string
  error: string
  zoneError: string
  offNote: string
  day(day: InboxWeekday): {
    name: string
    error: string
    turnOff: string
    addReason: string
    endText(index: number): string
  }
}

export function hoursFieldIds(base: string): HoursFieldIds {
  return {
    title: `${base}-title`,
    description: `${base}-description`,
    enableReason: `${base}-enable-reason`,
    error: `${base}-error`,
    zoneError: `${base}-zone-error`,
    offNote: `${base}-off-note`,
    day(day) {
      const id = `${base}-${day}`
      return {
        name: `${id}-name`,
        error: `${id}-error`,
        turnOff: `${id}-turn-off`,
        addReason: `${id}-add-reason`,
        endText: (index) => `${id}-${index}-end-text`,
      }
    },
  }
}

/**
 * The standalone hours editors showing on the page (`<NotificationHoursEditor>`):
 * a table without its own editor leaves a refused zone to them to say.
 * `false` on the server.
 */
export interface StandaloneHoursEditors extends ExternalStore<boolean> {
  /** One more shows; the returned function says it left. */
  show(): () => void
}

let standalone = 0
const standaloneListeners = new Set<() => void>()
const countStandalone = (change: number) => {
  standalone += change
  for (const listener of [...standaloneListeners]) listener()
}

export const standaloneHoursEditors: StandaloneHoursEditors = {
  subscribe(listener) {
    standaloneListeners.add(listener)
    return () => {
      standaloneListeners.delete(listener)
    }
  },
  getSnapshot: () => standalone > 0,
  getServerSnapshot: () => false,
  show() {
    countStandalone(1)
    let shown = true
    return () => {
      if (!shown) return
      shown = false
      countStandalone(-1)
    }
  },
}
