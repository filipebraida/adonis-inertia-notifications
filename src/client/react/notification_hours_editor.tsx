// Adapted from inertiaui/notifications (react/src/NotificationPreferences.tsx: the notification hours editor), MIT, © Protone Media B.V.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
} from 'react'

import type { InboxWeekday, PreferencesResponse } from '../../wire.js'
import type { NotificationHoursChange, PreferencesInvalid } from '../core/preferences_store.js'
import { cn } from '../ui/cn.js'
import {
  NOTIFICATION_HOURS_LABEL_KEYS,
  addRange,
  dayProblem,
  hoursView,
  notificationHoursLabel,
  removeRange,
  setRange,
  toggleDay,
  type HoursDays,
  type NotificationHoursLabels,
} from '../ui/notification_hours.js'
import * as styles from '../ui/classes.js'
import type { PreferencesClasses } from '../ui/classes.js'
import { resolveClientStores, type ClientStores } from '../core/client_stores.js'
import { useLabels, useLocale } from './notifications_provider.js'
import { usePreferences } from './use_preferences.js'

/** Class names added to the parts of the editor. */
export type NotificationHoursClasses = Pick<
  PreferencesClasses,
  'hours' | 'label' | 'description' | 'switch' | 'time' | 'error'
>

export interface NotificationHoursEditorProps {
  /**
   * The table the page already has (the answer of `GET /preferences`), so
   * the server renders the editor and the browser starts with it. The
   * current table loads after mount all the same.
   */
  initial?: PreferencesResponse | null
  /** Texts, in place of the `inbox_preferences_hours*` translations. */
  labels?: NotificationHoursLabels
  /** Class names added to the parts of the editor. */
  classes?: NotificationHoursClasses
  /** The language of the weekday names. The provider's when left out. */
  locale?: string
}

const NO_CLASSES: NotificationHoursClasses = {}

/**
 * How long a typed time waits before it is saved: a field passes through
 * values on the way to the one the user stops on (an end of "17" passes
 * through 01:00), and each would otherwise be a real save.
 *
 * @internal
 */
export const TYPED_SAVE_DELAY_MS = 500

/** The same ranges, whatever their order. */
const sameRanges = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join()

/** Where the focus goes after a range is added or removed. */
type Refocus = { day: InboxWeekday; kind: 'added' | 'removed'; index: number }

/**
 * The editor itself, for a table that has `notificationHours`: shared by
 * `<NotificationPreferences>` (below its table) and
 * `<NotificationHoursEditor>`.
 *
 * @internal
 */
export function HoursEditor({
  data,
  invalid,
  setNotificationHours,
  labels,
  classes,
  locale,
}: {
  data: PreferencesResponse
  invalid: Readonly<Record<string, PreferencesInvalid>> | undefined
  setNotificationHours: (change: NotificationHoursChange) => Promise<void>
  labels: NotificationHoursLabels | undefined
  classes: NotificationHoursClasses
  locale: string | undefined
}) {
  const idBase = useId()
  const root = useRef<HTMLDivElement>(null)
  const held = useRef<ClientStores | null>(null)
  const store = (held.current = resolveClientStores(held.current)).preferences
  // The ranges of a day as typed, while its focus stays in it or while
  // they are not a valid day: the store sorts what it saves, and a range
  // must not move under the field being typed in; a range being typed is
  // not saved, and stays with its error.
  const [drafts, setDrafts] = useState<Partial<HoursDays>>({})
  // The days whose typed ranges went back (a refused or failed save): said
  // by the day until it changes again (Task 10 review I-2).
  const [reverted, setReverted] = useState<Partial<Record<InboxWeekday, true>>>({})
  const refocus = useRef<Refocus | null>(null)
  // The typed ranges of each day waiting for the user to pause (final
  // review B, m-1), and the newest save sent for each day.
  const waiting = useRef(
    new Map<InboxWeekday, { ranges: string[]; timer: ReturnType<typeof setTimeout> }>()
  )
  const newest = useRef(new Map<InboxWeekday, number>())
  const sent = useRef(0)

  const hours = data.notificationHours!
  // A valid draft is the store's ranges in the order typed. Once the store
  // has other ranges for the day (its save was refused or failed, or the
  // table was read again), the draft is stale: the store's are shown, and
  // the next edit builds on them, not on the refused ones. A draft still
  // waiting to be sent is not stale: the store has not seen it yet.
  const stale = (Object.keys(drafts) as InboxWeekday[]).filter(
    (day) =>
      !waiting.current.has(day) &&
      dayProblem(drafts[day]!) === null &&
      !sameRanges(drafts[day]!, hours.days[day])
  )
  const shown: Partial<HoursDays> = { ...drafts }
  for (const day of stale) delete shown[day]
  const days: HoursDays = { ...hours.days, ...shown }
  const view = hoursView(
    { enabled: hours.enabled, days },
    {
      labels,
      locale,
      invalid,
      timezone: data.timezone,
      digests: Array.isArray(data.frequencies),
      // What the store judges a change by (Task 10 review m-8): a range being
      // typed never makes the last saved day look free to turn off.
      saved: hours.days,
    }
  )

  useLayoutEffect(() => {
    if (stale.length === 0) return
    setDrafts((current) => {
      const kept = { ...current }
      for (const day of stale) delete kept[day]
      return kept
    })
  })

  /**
   * Saves a day's ranges. Once the save settles, a day the store put back
   * (its save refused or failed) says so until it changes again; a day
   * that changed because the table was read again says nothing (final
   * review B, m-3).
   */
  const save = (day: InboxWeekday, ranges: string[]) => {
    const id = ++sent.current
    newest.current.set(day, id)
    void setNotificationHours({ days: { [day]: ranges } }).then(() => {
      if (newest.current.get(day) !== id) return
      newest.current.delete(day)
      const now = store.getState().data?.notificationHours?.days[day]
      if (now !== undefined && !sameRanges(now, ranges)) {
        setReverted((current) => ({ ...current, [day]: true }))
      }
    })
  }

  /** Forgets the typed ranges of a day still waiting to be sent. */
  const cancelWaiting = (day: InboxWeekday) => {
    const entry = waiting.current.get(day)
    if (entry === undefined) return
    clearTimeout(entry.timer)
    waiting.current.delete(day)
  }

  /** Sends at once the typed ranges of a day still waiting. */
  const flush = (day: InboxWeekday) => {
    const entry = waiting.current.get(day)
    if (entry === undefined) return
    cancelWaiting(day)
    save(day, entry.ranges)
  }

  // Leaving the page sends what still waits: on unmount, and when the
  // page goes away without one (a closed tab, a reload, a plain link) or is
  // hidden (re-review Minor 6). A request sent as the page closes may still
  // be cut off by the browser.
  const flushAll = useRef<() => void>(() => {})
  flushAll.current = () => {
    for (const day of [...waiting.current.keys()]) flush(day)
  }
  useEffect(() => {
    const leave = () => flushAll.current()
    const hidden = () => {
      if (document.visibilityState === 'hidden') flushAll.current()
    }
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', hidden)
      flushAll.current()
    }
  }, [])

  useLayoutEffect(() => {
    const target = refocus.current
    if (target === null) return
    refocus.current = null
    const day = root.current?.querySelector(`[data-inbox-hours-day="${target.day}"]`)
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
  })

  /**
   * Shows the day's new ranges and saves them once they make a valid day.
   * `typed`: from a time field, kept as a draft while the day has focus,
   * and saved once the user pauses ({@link TYPED_SAVE_DELAY_MS}) or the
   * focus leaves the day; the rest is saved at once.
   */
  const edit = (day: InboxWeekday, next: HoursDays, typed: boolean) => {
    if (next === days) return
    if (reverted[day]) setReverted(({ [day]: _said, ...rest }) => rest)
    const ranges = next[day]
    // Only the newest ranges of the day count.
    cancelWaiting(day)
    if (typed || drafts[day] !== undefined) setDrafts((current) => ({ ...current, [day]: ranges }))
    if (dayProblem(ranges) !== null) return
    if (!typed) return save(day, ranges)
    const timer = setTimeout(() => {
      waiting.current.delete(day)
      save(day, ranges)
    }, TYPED_SAVE_DELAY_MS)
    waiting.current.set(day, { ranges, timer })
  }

  // The focus left a day: what was typed is sent, and its draft goes,
  // unless it is not a valid day yet. The window losing the focus (another
  // app) is not leaving the day: the focus comes back to the same field.
  const leaveDay = (day: InboxWeekday) => (event: FocusEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    if (event.relatedTarget === null && !document.hasFocus()) return
    flush(day)
    const draft = drafts[day]
    if (draft === undefined || dayProblem(draft) !== null) return
    setDrafts(({ [day]: _gone, ...rest }) => rest)
  }

  const notSaved = notificationHoursLabel(labels, 'notSaved')
  const titleId = `${idBase}-title`
  const descriptionId = `${idBase}-description`
  const enableReasonId = `${idBase}-enable-reason`
  const errorId = `${idBase}-error`
  const zoneErrorId = `${idBase}-zone-error`
  const offNoteId = `${idBase}-off-note`

  return (
    <div
      ref={root}
      role="group"
      aria-labelledby={titleId}
      aria-describedby={view.offNote ? offNoteId : undefined}
      data-inbox-hours=""
      data-state={view.enabled ? 'on' : 'off'}
      className={cn(styles.hoursClass, classes.hours)}
    >
      <div className={styles.hoursHeaderClass}>
        <button
          type="button"
          role="switch"
          aria-checked={view.enabled}
          aria-labelledby={titleId}
          // Not `disabled`: in the tab order, so its reason is heard.
          aria-disabled={!view.canEnable || undefined}
          aria-describedby={
            [
              descriptionId,
              view.enableReason && enableReasonId,
              view.error && errorId,
              view.zoneError && zoneErrorId,
            ]
              .filter(Boolean)
              .join(' ') || undefined
          }
          data-inbox-hours-switch=""
          className={cn(styles.switchClass, classes.switch)}
          onClick={() => {
            if (view.canEnable) void setNotificationHours({ enabled: !view.enabled })
          }}
        >
          <span aria-hidden="true" className={styles.switchThumbClass} />
        </button>
        <div className={styles.hoursTextClass}>
          <span
            id={titleId}
            data-inbox-hours-title=""
            className={cn(styles.preferencesLabelClass, 'block', classes.label)}
          >
            {view.title}
          </span>
          <span
            id={descriptionId}
            data-inbox-hours-description=""
            className={cn(styles.preferencesDescriptionClass, classes.description)}
          >
            {view.description}
          </span>
          {view.offNote && (
            <span
              id={offNoteId}
              data-inbox-hours-off-note=""
              className={cn(styles.preferencesReasonClass, classes.description)}
            >
              {view.offNote}
            </span>
          )}
          {view.zone && (
            <span
              data-inbox-hours-zone=""
              className={cn(styles.preferencesDescriptionClass, classes.description)}
            >
              {view.zone}
            </span>
          )}
          {view.enableReason && (
            <span
              id={enableReasonId}
              data-inbox-hours-enable-reason=""
              className={cn(styles.preferencesReasonClass, classes.description)}
            >
              {view.enableReason}
            </span>
          )}
          {view.error && (
            <span
              id={errorId}
              role="alert"
              data-inbox-hours-error=""
              className={cn(styles.preferencesFieldErrorClass, classes.error)}
            >
              {view.error}
            </span>
          )}
          {view.zoneError && (
            <span
              id={zoneErrorId}
              role="alert"
              data-inbox-hours-zone-error=""
              className={cn(styles.preferencesFieldErrorClass, classes.error)}
            >
              {view.zoneError}
            </span>
          )}
        </div>
      </div>
      <div className={styles.hoursDaysClass}>
        {view.days.map((day) => {
          const dayId = `${idBase}-${day.day}`
          const dayErrorId = `${dayId}-error`
          const turnOffId = `${dayId}-turn-off`
          const addReasonId = `${dayId}-add-reason`
          const switchDisabled = day.on && !day.canTurnOff
          const dayError = day.error ?? (reverted[day.day] ? notSaved : null)
          return (
            <div
              key={day.day}
              role="group"
              aria-labelledby={`${dayId}-name`}
              data-inbox-hours-day={day.day}
              data-state={day.on ? 'on' : 'off'}
              className={styles.hoursDayClass}
              onBlur={leaveDay(day.day)}
            >
              <div className={styles.hoursDayNameClass}>
                <button
                  type="button"
                  role="switch"
                  aria-checked={day.on}
                  aria-label={day.label}
                  aria-disabled={switchDisabled || undefined}
                  // A day that is off has no other control: its refusal is
                  // the switch's to say (Task 10 review m-1).
                  aria-describedby={
                    [day.turnOffReason && turnOffId, !day.on && dayError && dayErrorId]
                      .filter(Boolean)
                      .join(' ') || undefined
                  }
                  data-inbox-hours-day-switch=""
                  className={cn(styles.switchClass, classes.switch)}
                  onClick={() => {
                    if (!switchDisabled) edit(day.day, toggleDay(days, day.day), false)
                  }}
                >
                  <span aria-hidden="true" className={styles.switchThumbClass} />
                </button>
                <div className={styles.hoursTextClass}>
                  <span
                    id={`${dayId}-name`}
                    className={cn(styles.preferencesLabelClass, 'block', classes.label)}
                  >
                    {day.name}
                  </span>
                  {day.turnOffReason && (
                    <span
                      id={turnOffId}
                      data-inbox-hours-day-reason=""
                      className={cn(styles.preferencesReasonClass, classes.description)}
                    >
                      {day.turnOffReason}
                    </span>
                  )}
                </div>
              </div>
              {day.on ? (
                <div className={styles.hoursRangesClass}>
                  {day.ranges.map((range, index) => {
                    const endTextId = `${dayId}-${index}-end-text`
                    const extra = range.endText !== range.end
                    const describe = (more: string | false) =>
                      [dayError && dayErrorId, more].filter(Boolean).join(' ') || undefined
                    const last = index === day.ranges.length - 1
                    return (
                      <div
                        key={range.id}
                        data-inbox-hours-range={range.id}
                        className={styles.hoursRangeClass}
                      >
                        <input
                          type="time"
                          required
                          value={range.start}
                          aria-label={range.startLabel}
                          aria-invalid={dayError !== null || undefined}
                          aria-describedby={describe(false)}
                          data-inbox-hours-start=""
                          className={cn(styles.preferencesControlClass, classes.time)}
                          onChange={(event) =>
                            edit(
                              day.day,
                              setRange(days, day.day, index, { start: event.target.value }),
                              true
                            )
                          }
                        />
                        <span aria-hidden="true">–</span>
                        <input
                          type="time"
                          required
                          value={range.end}
                          aria-label={range.endLabel}
                          aria-invalid={dayError !== null || undefined}
                          aria-describedby={describe(extra && endTextId)}
                          data-inbox-hours-end=""
                          className={cn(styles.preferencesControlClass, classes.time)}
                          onChange={(event) =>
                            edit(
                              day.day,
                              setRange(days, day.day, index, { end: event.target.value }),
                              true
                            )
                          }
                        />
                        {extra && (
                          <span
                            id={endTextId}
                            data-inbox-hours-end-text=""
                            className={styles.hoursEndTextClass}
                          >
                            {range.endText}
                          </span>
                        )}
                        {/* One range is turned off by the day's switch, as in the reference. */}
                        {day.ranges.length > 1 && (
                          <button
                            type="button"
                            aria-label={range.removeLabel}
                            data-inbox-hours-remove=""
                            className={styles.itemSecondaryActionClass}
                            onClick={() => {
                              refocus.current = { day: day.day, kind: 'removed', index }
                              edit(day.day, removeRange(days, day.day, index), false)
                            }}
                          >
                            {view.remove}
                          </button>
                        )}
                        {last && (
                          <button
                            type="button"
                            aria-label={day.addLabel}
                            aria-disabled={!day.canAdd || undefined}
                            aria-describedby={day.addReason ? addReasonId : undefined}
                            data-inbox-hours-add=""
                            className={styles.itemSecondaryActionClass}
                            onClick={() => {
                              if (!day.canAdd) return
                              refocus.current = { day: day.day, kind: 'added', index: index + 1 }
                              edit(day.day, addRange(days, day.day), false)
                            }}
                          >
                            {view.add}
                          </button>
                        )}
                      </div>
                    )
                  })}
                  {day.addReason && (
                    <span
                      id={addReasonId}
                      data-inbox-hours-add-reason=""
                      className={cn(styles.preferencesReasonClass, classes.description)}
                    >
                      {day.addReason}
                    </span>
                  )}
                  {dayError && (
                    <span
                      id={dayErrorId}
                      role="alert"
                      data-inbox-hours-day-error=""
                      className={cn(styles.preferencesFieldErrorClass, classes.error)}
                    >
                      {dayError}
                    </span>
                  )}
                </div>
              ) : (
                <p data-inbox-hours-off="" className={styles.hoursOffClass}>
                  {day.off}
                  {dayError && (
                    <span
                      id={dayErrorId}
                      role="alert"
                      data-inbox-hours-day-error=""
                      className={cn(styles.preferencesFieldErrorClass, classes.error)}
                    >
                      {dayError}
                    </span>
                  )}
                </p>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/**
 * The standalone editors showing in this browser (Task 11 review m-11): a
 * table without its own editor leaves a refused zone to them to say.
 */
let standaloneEditors = 0
const standaloneListeners = new Set<() => void>()

function subscribeStandalone(listener: () => void) {
  standaloneListeners.add(listener)
  return () => {
    standaloneListeners.delete(listener)
  }
}

function countStandalone(change: number) {
  standaloneEditors += change
  for (const listener of standaloneListeners) listener()
}

/** Whether a standalone `<NotificationHoursEditor>` shows on the page. */
export function useStandaloneHoursEditor(): boolean {
  return useSyncExternalStore(
    subscribeStandalone,
    () => standaloneEditors > 0,
    () => false
  )
}

/**
 * The notification hours editor on its own: what `<NotificationPreferences>`
 * shows below its table, for an app that wants it elsewhere. A switch that
 * turns the hours on or off, and a row per weekday with its ranges, each
 * change saved at once (and put back, with the error toast and the
 * refusal by its day, when it cannot be). Renders nothing while the app
 * offers no preferences or no notification hours (no `notificationHours`
 * in the table, also from an older server), nothing while the table loads,
 * and a message with a retry when it could not be loaded.
 */
export function NotificationHoursEditor({
  initial,
  labels: labelsProp,
  classes = NO_CLASSES,
  locale: localeProp,
}: NotificationHoursEditorProps) {
  const preferences = usePreferences({ initial })
  const labels = useLabels(labelsProp, NOTIFICATION_HOURS_LABEL_KEYS)
  const locale = useLocale(localeProp)
  const data = preferences.data
  const shows = preferences.enabled && Boolean(data?.notificationHours)
  useEffect(() => {
    if (!shows) return
    countStandalone(1)
    return () => countStandalone(-1)
  }, [shows])
  const [retrying, setRetrying] = useState(false)
  if (preferences.enabled && !data && preferences.status === 'error') {
    const reload = () => {
      if (retrying) return
      setRetrying(true)
      void preferences.reload().finally(() => setRetrying(false))
    }
    return (
      <div
        data-inbox-hours-load-error=""
        aria-busy={retrying || undefined}
        className={cn(styles.stateClass, classes.error)}
      >
        <p role="alert">{notificationHoursLabel(labels, 'loadFailed')}</p>
        <button
          type="button"
          data-inbox-hours-retry=""
          aria-disabled={retrying || undefined}
          className={styles.itemSecondaryActionClass}
          onClick={reload}
        >
          {notificationHoursLabel(labels, 'retry')}
        </button>
      </div>
    )
  }
  if (!shows || !data) return null
  return (
    <HoursEditor
      data={data}
      invalid={preferences.invalid}
      setNotificationHours={preferences.setNotificationHours}
      labels={labels}
      classes={classes}
      locale={locale}
    />
  )
}
