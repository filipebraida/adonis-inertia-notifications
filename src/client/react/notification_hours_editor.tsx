// Adapted from inertiaui/notifications (react/src/NotificationPreferences.tsx: the notification
// hours editor), MIT, © Protone Media B.V.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type Ref,
} from 'react'

import type { InboxWeekday, PreferencesResponse } from '../../wire.js'
import type { NotificationHoursChange, PreferencesInvalid } from '../core/preferences_store.js'
import { cn } from '../ui/cn.js'
import {
  NOTIFICATION_HOURS_LABEL_KEYS,
  addRange,
  hoursView,
  notificationHoursLabel,
  removeRange,
  setRange,
  toggleDay,
  type HoursDays,
  type NotificationHoursLabels,
} from '../ui/notification_hours.js'
import * as styles from '../ui/classes.js'
import {
  TYPED_SAVE_DELAY_MS,
  createHoursEditor,
  hoursFieldIds,
  standaloneHoursEditors,
} from '../ui/hours_editor.js'
import type { PreferencesClasses } from '../ui/classes.js'
import { inertPreferences } from '../core/inert/preferences.js'
import { preferences as startPreferences } from '../parts/preferences.js'
import { useClientPart } from './use_part.js'
import { useLabels, useLocale } from './notifications_provider.js'
import { rootProps, useMergedRef, type RootAttributes } from './root_props.js'
import { usePreferences } from './use_preferences.js'

/** Class names added to the parts of the editor. */
export type NotificationHoursClasses = Pick<
  PreferencesClasses,
  'hours' | 'label' | 'description' | 'switch' | 'time' | 'error'
>

export interface NotificationHoursEditorProps extends RootAttributes<HTMLDivElement> {
  /**
   * The table the page already has (the answer of `GET /preferences`), so
   * the server renders the editor. The current table still loads after mount.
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

const NO_ATTRIBUTES = {}

export { TYPED_SAVE_DELAY_MS }

/**
 * The editor for a table that has `notificationHours`, shared by
 * `<NotificationPreferences>` and `<NotificationHoursEditor>`.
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
  ref,
  attributes = NO_ATTRIBUTES,
}: {
  data: PreferencesResponse
  invalid: Readonly<Record<string, PreferencesInvalid>> | undefined
  setNotificationHours: (change: NotificationHoursChange) => Promise<void>
  labels: NotificationHoursLabels | undefined
  classes: NotificationHoursClasses
  locale: string | undefined
  ref?: Ref<HTMLDivElement>
  /** The app's attributes of `<NotificationHoursEditor>`, for the root. */
  attributes?: Record<string, unknown>
}) {
  const idBase = useId()
  const root = useRef<HTMLDivElement>(null)
  const rootRef = useMergedRef(ref, root)
  // Resolved at each render, so a hot reload's new client is picked up.
  const preferences = useClientPart(
    'preferences',
    'NotificationHoursEditor',
    inertPreferences,
    startPreferences
  )
  const current = useRef(preferences)
  current.current = preferences
  const latest = useRef(setNotificationHours)
  latest.current = setNotificationHours
  const [editor] = useState(() =>
    createHoursEditor({
      save: (change) => latest.current(change),
      // After a hot reload the first render's store is the old, destroyed one.
      saved: (day) => current.current.getState().data?.notificationHours?.days[day],
    })
  )
  useSyncExternalStore(editor.subscribe, editor.getSnapshot, editor.getServerSnapshot)

  const hours = data.notificationHours!
  const days: HoursDays = editor.days(hours.days)
  const view = hoursView(
    { enabled: hours.enabled, days },
    {
      labels,
      locale,
      invalid,
      timezone: data.timezone,
      digests: Array.isArray(data.frequencies),
      // A range being typed never makes the last saved day look free to turn off.
      saved: hours.days,
    }
  )

  // Send pending saves on unmount, when the page goes away, or when it is hidden.
  useEffect(() => editor.listen(window), [editor])

  useLayoutEffect(() => editor.afterRender(root.current))

  // Focus left a day: send what was typed and drop the draft, unless it is not valid yet.
  const leaveDay = (day: InboxWeekday) => (event: FocusEvent<HTMLDivElement>) =>
    editor.leaveDay(day, event.currentTarget, event.relatedTarget)
  const edit = editor.edit

  const notSaved = notificationHoursLabel(labels, 'notSaved')
  const ids = hoursFieldIds(idBase)
  const titleId = ids.title
  const descriptionId = ids.description
  const enableReasonId = ids.enableReason
  const errorId = ids.error
  const zoneErrorId = ids.zoneError
  const offNoteId = ids.offNote

  return (
    <div
      {...rootProps(attributes, {
        'ref': rootRef,
        'role': 'group',
        'aria-labelledby': titleId,
        'aria-describedby': view.offNote ? offNoteId : undefined,
        'data-inbox-hours': '',
        'data-state': view.enabled ? 'on' : 'off',
        'className': cn(styles.hoursClass, classes.hours),
      })}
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
            className={cn(styles.preferencesLabelClass, styles.blockClass, classes.label)}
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
          const dayIds = ids.day(day.day)
          const dayErrorId = dayIds.error
          const turnOffId = dayIds.turnOff
          const addReasonId = dayIds.addReason
          const switchDisabled = day.on && !day.canTurnOff
          const dayError = day.error ?? (editor.reverted(day.day) ? notSaved : null)
          return (
            <div
              key={day.day}
              role="group"
              aria-labelledby={dayIds.name}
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
                  // A day that is off has no other control, so the switch carries its refusal.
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
                    id={dayIds.name}
                    className={cn(styles.preferencesLabelClass, styles.blockClass, classes.label)}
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
                    const endTextId = dayIds.endText(index)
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
                        {/* One range is turned off by the day's switch. */}
                        {day.ranges.length > 1 && (
                          <button
                            type="button"
                            aria-label={range.removeLabel}
                            data-inbox-hours-remove=""
                            className={styles.itemSecondaryActionClass}
                            onClick={() =>
                              editor.remove(day.day, index, removeRange(days, day.day, index))
                            }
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
                              editor.add(day.day, index, addRange(days, day.day))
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

/** Whether a standalone `<NotificationHoursEditor>` shows on the page. */
export function useStandaloneHoursEditor(): boolean {
  return useSyncExternalStore(
    standaloneHoursEditors.subscribe,
    standaloneHoursEditors.getSnapshot,
    standaloneHoursEditors.getServerSnapshot
  )
}

/**
 * The notification hours editor on its own: what `<NotificationPreferences>`
 * shows below its table, for an app that wants it elsewhere. A switch for
 * the hours and a row per weekday with its ranges, each change saved at
 * once (and put back, with an error toast, if it fails). Renders nothing
 * while the app offers no preferences or no `notificationHours`, or while
 * the table loads, and a message with a retry if loading failed.
 */
export function NotificationHoursEditor({
  initial,
  labels: labelsProp,
  classes = NO_CLASSES,
  locale: localeProp,
  ref,
  ...attributes
}: NotificationHoursEditorProps) {
  const preferences = usePreferences({ initial })
  const labels = useLabels(labelsProp, NOTIFICATION_HOURS_LABEL_KEYS)
  const locale = useLocale(localeProp)
  const data = preferences.data
  const shows = preferences.enabled && Boolean(data?.notificationHours)
  useEffect(() => {
    if (!shows) return
    return standaloneHoursEditors.show()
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
        {...rootProps(attributes, {
          'ref': ref,
          'data-inbox-hours-load-error': '',
          'aria-busy': retrying || undefined,
          'className': cn(styles.stateClass, classes.error),
        })}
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
      ref={ref}
      attributes={attributes}
    />
  )
}
