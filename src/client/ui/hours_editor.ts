// Adapted from inertiaui/notifications (react/src/NotificationPreferences.tsx: the notification
// hours editor), MIT, © Protone Media B.V.
//
// The notification hours editor's logic between the user and the store,
// shared by the framework layers: drafts of typed ranges, debounced saves,
// days whose save went back, and focus after an add or remove. The layer
// renders `days()` and calls the rest from event handlers. Creating it
// starts nothing: `listen` adds page listeners and no timer runs before an
// edit, so it is safe on the server.

import type { InboxWeekday } from '../../wire.js'
import type { NotificationHoursChange } from '../core/preferences_store.js'
import type { ExternalStore } from '../core/store.js'
import { dayProblem, type HoursDays } from './notification_hours.js'

/** How long a typed time waits before saving, as a field passes through intermediate values (an end of "17" passes 01:00). */
export const TYPED_SAVE_DELAY_MS = 500

/** The timer functions, injectable for tests. */
export interface HoursEditorTimers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface HoursEditorOptions {
  /** Saves a change of the hours (the store's `setNotificationHours`). Never rejects. */
  save(change: NotificationHoursChange): Promise<void>
  /** The ranges the store holds for a day (read once a save settles). */
  saved(day: InboxWeekday): readonly string[] | undefined
  timers?: HoursEditorTimers
}

/**
 * The editor's state. An external store whose snapshot is a version number
 * that changes when what the editor shows changes: render again and read
 * `days()` and `reverted()`.
 */
export interface HoursEditorController extends ExternalStore<number> {
  /**
   * The days to show: the store's (`saved`) with this editor's drafts on
   * top. A valid draft the store no longer holds, and that waits for no
   * save, is stale: the store's ranges show and the draft goes.
   */
  days(saved: HoursDays): HoursDays
  /** Whether the day's last save went back (refused or failed), until it changes again. */
  reverted(day: InboxWeekday): boolean
  /**
   * Shows the day's new ranges (`next`, built on the last `days()`) and
   * saves them once valid. `typed` edits (from a time field) stay drafts
   * while the day has focus and save after {@link TYPED_SAVE_DELAY_MS} or
   * when focus leaves; others save at once.
   */
  edit(day: InboxWeekday, next: HoursDays, typed: boolean): void
  /** `edit` from the add button (range `index` is the last); focus goes to the new range's start. */
  add(day: InboxWeekday, index: number, next: HoursDays): void
  /** `edit` from a remove button; focus goes to the next remove button, else add, else the day's switch. */
  remove(day: InboxWeekday, index: number, next: HoursDays): void
  /**
   * Focus left a day's element (`focusout` on `container`): sends what was
   * typed and drops the draft unless the day is not valid yet. Moving
   * within the day, or the window losing focus, is not leaving.
   */
  leaveDay(day: InboxWeekday, container: Element, relatedTarget: EventTarget | null): void
  /** Sends at once every typed day still waiting. */
  flushAll(): void
  /**
   * Sends what waits when the page is hidden or goes away (`pagehide`). The
   * returned function stops listening and sends what waits. A request sent
   * as the page closes may still be cut off by the browser.
   */
  listen(win: Window): () => void
  /** After each render: moves the focus an add or remove asked for, inside `root`. */
  afterRender(root: Element | null): void
}

const GLOBAL_TIMERS: HoursEditorTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** The same ranges in any order. */
const sameRanges = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join()

/** Where the focus goes after a range is added or removed. */
type Refocus = { day: InboxWeekday; kind: 'added' | 'removed'; index: number }

export function createHoursEditor(opts: HoursEditorOptions): HoursEditorController {
  const timers = opts.timers ?? GLOBAL_TIMERS
  // Ranges as typed, while focus stays in the day or they are invalid. The
  // store sorts what it saves, and a range must not move under the field.
  let drafts: Partial<HoursDays> = {}
  let reverted: Partial<Record<InboxWeekday, true>> = {}
  // Typed ranges waiting for a pause, and the newest save id per day.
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
   * Saves a day's ranges. If the store put the day back once the save
   * settles, mark it reverted; a day changed by a reload is not.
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

  const cancelWaiting = (day: InboxWeekday) => {
    const entry = waiting.get(day)
    if (entry === undefined) return
    timers.clearTimeout(entry.timer)
    waiting.delete(day)
  }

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
      // A draft the store no longer matches is stale, unless it still waits
      // to be sent. Dropping it changes nothing shown, so no signal.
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

/** The element ids of an editor, from one `useId` base. */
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
 * Whether a standalone `<NotificationHoursEditor>` shows on the page: a
 * table without its own editor leaves a refused zone to it to report.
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
