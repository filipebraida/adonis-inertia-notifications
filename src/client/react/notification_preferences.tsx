// Adapted from inertiaui/notifications (react/src/NotificationPreferences.tsx), MIT, © Protone
// Media B.V.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
} from 'react'

import type { PreferencesResponse } from '../../wire.js'
import { createChangeAnnouncer } from '../ui/announcer.js'
import { cn } from '../ui/cn.js'
import {
  PREFERENCES_LABEL_KEYS,
  frequencyCell,
  frequencyColumn,
  frequencyMenuIds,
  preferencesLabel,
  preferencesView,
  type PreferencesColumn,
  type PreferencesLabels,
  type PreferencesRow,
  type PreferencesSection,
} from '../ui/preferences.js'
import { absoluteTime } from '../ui/inbox_item.js'
import {
  PUSH_LABEL_KEYS,
  focusAfterDeviceRemoval,
  otherPushDevices,
  pushDeviceView,
  pushLabel,
  type PushLabels,
} from '../ui/push_device.js'
import {
  NOTIFICATION_HOURS_LABEL_KEYS,
  type NotificationHoursLabels,
} from '../ui/notification_hours.js'
import * as styles from '../ui/classes.js'
import type { PreferencesClasses } from '../ui/classes.js'
import { HoursEditor, useStandaloneHoursEditor } from './notification_hours_editor.js'
import { inertCounts } from '../core/inert/counts.js'
import { useClientPart } from './use_part.js'
import { useLabels, useLocale } from './notifications_provider.js'
import { Icon } from './parts.js'
import { rootProps, useMergedRef, type RootAttributes } from './root_props.js'
import { usePreferences } from './use_preferences.js'
import { useOptionalPush } from './push_state.js'
import type { UsePush } from './use_push.js'

export interface NotificationPreferencesProps extends RootAttributes<HTMLDivElement> {
  /**
   * The table the page already has (the answer of `GET /preferences`),
   * rendered on the server and on the first browser render. The current
   * table still loads after mount.
   */
  initial?: PreferencesResponse | null
  /**
   * Texts, in place of the `inbox_preferences_*` and `inbox_push_*`
   * translations. `{category}` and `{channel}` are replaced.
   */
  labels?: PreferencesLabels & PushLabels
  /** Texts of the notification hours editor, in place of the `inbox_preferences_hours*` translations. */
  hoursLabels?: NotificationHoursLabels
  /**
   * `false` leaves out the hours editor shown below the table, for a page
   * that places `<NotificationHoursEditor>` itself. On by default.
   */
  hoursEditor?: boolean
  /** Class names added to the parts of the component. */
  classes?: PreferencesClasses
  /** The locale of the dates of the user's other push devices. The provider's when left out. */
  locale?: string
  /** Replaces the label, badge and description of each category. */
  renderCategory?: (category: PreferencesRow) => ReactNode
  /** Replaces the label and description of each group. */
  renderGroup?: (group: NonNullable<PreferencesSection['group']>) => ReactNode
  /** Replaces the label of each channel's column. */
  renderChannel?: (channel: PreferencesColumn) => ReactNode
  /** Replaces the text shown when there is nothing to change (every category is locked). */
  renderEmpty?: () => ReactNode
}

const NO_CLASSES: PreferencesClasses = {}

const NO_ATTRIBUTES = {}

export interface PushDevicesProps extends RootAttributes<HTMLDivElement> {
  /** Texts, in place of the `inbox_push_*` translations. */
  labels?: PushLabels
  /** Class names added to its parts: `push` on the section, `label` and `description` on its texts. */
  classes?: Pick<PreferencesClasses, 'push' | 'label' | 'description'>
  /** The locale of the dates of the user's other devices. The provider's when left out. */
  locale?: string
}

/** The translation keys of every text the component shows. */
const LABEL_KEYS = { ...PREFERENCES_LABEL_KEYS, ...PUSH_LABEL_KEYS }

const subscribeNothing = () => () => {}

/** `false` on the server and while hydrating, `true` right after. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  )
}

/**
 * Web push on this device, below the table: a button that turns it on or
 * off, and the user's other devices with a button that removes each.
 * Nothing while the app sends no pushes or the browser has no web push.
 * Its state shows after hydration. Internal: `PushDevices` shows it too.
 */
export function PushDeviceControl({
  owner,
  push,
  labels,
  classes,
  locale,
  ref,
  attributes = NO_ATTRIBUTES,
}: {
  /** The component the control is in, named when a part is missing. */
  owner: string
  push: UsePush
  labels: (PreferencesLabels & PushLabels) | PushLabels | undefined
  classes: Pick<PreferencesClasses, 'push' | 'label' | 'description'>
  locale: string | undefined
  ref?: Ref<HTMLDivElement>
  /** The app's attributes of `<PushDevices>`, for the section. */
  attributes?: Record<string, unknown>
}) {
  // `push` requires `counts`, and so does `preferences`: either way the client has them.
  const counts = useClientPart('counts', owner, inertCounts)
  const hydrated = useHydrated()
  const view = pushDeviceView(push, labels)
  const titleId = useId()
  const devicesId = useId()
  const section = useRef<HTMLDivElement>(null)
  const sectionRef = useMergedRef(ref, section)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)

  // The list loads while the control shows.
  const shown = view !== null
  const { loadDevices } = push
  useEffect(() => {
    if (shown) void loadDevices()
  }, [shown, loadDevices])

  // The live region announces changes made while the page is open, not the initial state.
  const text = view?.text ?? null
  const [announcement, setAnnouncement] = useState('')
  const [announcer] = useState(createChangeAnnouncer)
  useEffect(() => {
    if (!hydrated) return
    const said = announcer.next(text)
    if (said !== null) setAnnouncement(said)
  }, [announcer, hydrated, text])

  // The list loads after mount, so it never renders on the server: use the store's server clock
  // estimate.
  const now = counts.serverNow()
  const others = otherPushDevices(push.devices, labels, locale, now)

  // After a removal, focus the next device's button, else the previous one's, else the control.
  const refocus = useRef<number | null>(null)
  const count = others.length
  useLayoutEffect(() => {
    const index = refocus.current
    if (index === null) return
    refocus.current = null
    focusAfterDeviceRemoval(list.current, index, button.current, section.current)
  }, [count])

  if (view === null) return null
  const busy = view.state === 'busy'
  const run = () => {
    if (busy || !view.button) return
    void (view.button.action === 'subscribe' ? push.enable() : push.disable())
  }

  return (
    <div
      {...rootProps(attributes, {
        'ref': sectionRef,
        'tabIndex': -1,
        'data-inbox-push-device': '',
        'data-state': view.state,
        'aria-busy': busy || undefined,
        'aria-labelledby': titleId,
        'role': 'group',
        'className': cn(styles.preferencesPushClass, classes.push),
      })}
    >
      <div className={styles.preferencesPushHeaderClass}>
        <div className={styles.preferencesPushTextClass}>
          <span
            id={titleId}
            data-inbox-push-device-title=""
            className={cn(styles.preferencesLabelClass, classes.label)}
          >
            {view.title}
          </span>
          <span
            data-inbox-push-device-status=""
            className={cn(
              view.hint ? styles.preferencesPushHintClass : styles.preferencesDescriptionClass,
              classes.description
            )}
          >
            {view.text}
          </span>
        </div>
        {view.button && (
          <button
            ref={button}
            type="button"
            data-inbox-push-device-button=""
            aria-disabled={busy || undefined}
            className={cn(
              view.button.primary ? styles.itemPrimaryActionClass : styles.itemSecondaryActionClass,
              styles.preferencesPushButtonClass
            )}
            onClick={run}
          >
            {busy && <Icon name="spinner" context="inbox" className={styles.actionSpinnerClass} />}
            {view.button.label}
          </button>
        )}
      </div>
      <div data-inbox-push-device-announcement="" aria-live="polite" className={styles.srOnlyClass}>
        {announcement}
      </div>
      {others.length > 0 && (
        <div data-inbox-push-other-devices="" className={styles.preferencesPushDevicesClass}>
          <h3 id={devicesId} className={styles.preferencesPushDevicesHeadingClass}>
            {pushLabel(labels, 'pushDevices')}
          </h3>
          <ul
            ref={list}
            aria-labelledby={devicesId}
            className={styles.preferencesPushDevicesListClass}
          >
            {others.map((device, index) => (
              <li
                key={device.id}
                data-inbox-push-other-device={device.id}
                className={styles.preferencesPushDeviceClass}
              >
                <div className={styles.preferencesPushBodyClass}>
                  <span
                    data-inbox-push-other-device-name=""
                    className={cn(styles.preferencesLabelClass, styles.blockClass, classes.label)}
                  >
                    {device.name}
                  </span>
                  <time
                    dateTime={device.activeAt}
                    title={absoluteTime(device.activeAt, locale)}
                    className={cn(styles.preferencesDescriptionClass, classes.description)}
                  >
                    {device.active}
                  </time>
                </div>
                <button
                  type="button"
                  aria-label={device.removeLabel}
                  data-inbox-push-other-device-remove=""
                  className={cn(styles.itemSecondaryActionClass, styles.preferencesPushButtonClass)}
                  onClick={() => {
                    refocus.current = index
                    void push.removeDevice(device.id)
                  }}
                >
                  {pushLabel(labels, 'pushDeviceRemove')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/**
 * A table of the notification categories with a switch per channel, each
 * saved as the user changes it (and put back, with an error toast, if it
 * fails), and the web push device section below it. With preferences off,
 * only the device section; with both off, nothing.
 */
export function NotificationPreferences({
  initial,
  labels: labelsProp,
  hoursLabels: hoursLabelsProp,
  hoursEditor: withHoursEditor = true,
  classes = NO_CLASSES,
  locale: localeProp,
  renderCategory,
  renderGroup,
  renderChannel,
  renderEmpty,
  ...attributes
}: NotificationPreferencesProps) {
  const preferences = usePreferences({ initial })
  const standaloneEditor = useStandaloneHoursEditor()
  const labels = useLabels(labelsProp, LABEL_KEYS)
  const locale = useLocale(localeProp)
  const hoursLabels = useLabels(hoursLabelsProp, NOTIFICATION_HOURS_LABEL_KEYS)
  // The element ids of the frequency menus' reasons and errors.
  const idBase = useId()
  // Only a retry the user asked for shows progress; the load on mount stays invisible.
  const [retrying, setRetrying] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  // Read here too, so nothing renders when neither this nor the table shows.
  // Without the push part, no device control: the screen does not need it.
  const push = useOptionalPush()
  const pushView = pushDeviceView(push, labels)
  const view = preferencesView(preferences.enabled, preferences, labels)
  if (view === null) {
    if (pushView === null) return null
    return (
      <div
        {...rootProps(attributes, {
          'data-inbox-preferences': '',
          'className': cn(styles.preferencesClass, classes.preferences),
        })}
      >
        <PushDeviceControl
          owner="NotificationPreferences"
          push={push}
          labels={labels}
          classes={classes}
          locale={locale}
        />
      </div>
    )
  }

  const reloading = retrying && preferences.reloading
  const reload = () => {
    if (retrying) return
    setRetrying(true)
    void preferences.reload().finally(() => {
      if (mounted.current) setRetrying(false)
    })
  }
  const retryButton = (text: string) => (
    <button
      type="button"
      data-inbox-preferences-retry=""
      aria-disabled={reloading || undefined}
      aria-busy={reloading || undefined}
      className={styles.itemSecondaryActionClass}
      onClick={reload}
    >
      {reloading && <Icon name="spinner" context="inbox" className={styles.spinnerClass} />}
      {text}
    </button>
  )

  const root = (children: ReactNode) => (
    <div
      {...rootProps(attributes, {
        'data-inbox-preferences': '',
        'aria-busy': reloading || undefined,
        'className': cn(styles.preferencesClass, classes.preferences),
      })}
    >
      {children}
    </div>
  )

  if (view.kind === 'loading') {
    return root(
      <div role="status" data-inbox-preferences-loading="" className={styles.stateClass}>
        <Icon
          name="spinner"
          context="inbox"
          className={cn(styles.stateIconClass, styles.spinnerClass)}
        />
        <span className={styles.srOnlyClass}>{view.text}</span>
      </div>
    )
  }

  if (view.kind === 'error') {
    return root(
      <div data-inbox-preferences-error="" className={cn(styles.stateClass, classes.error)}>
        <p role="alert">{view.text}</p>
        {retryButton(view.retry)}
      </div>
    )
  }

  // The hours editor shows below the table (or the "empty" text) while the
  // table has `notificationHours` and `hoursEditor` is not `false`.
  const hoursData = preferences.data
  const hoursEditor =
    withHoursEditor && hoursData?.notificationHours ? (
      <HoursEditor
        data={hoursData}
        invalid={preferences.invalid}
        setNotificationHours={preferences.setNotificationHours}
        labels={hoursLabels}
        classes={classes}
        locale={locale}
      />
    ) : null

  // A refused browser zone: the editor says so when it shows; otherwise the table does.
  const zoneError = hoursEditor === null &&
    !standaloneEditor &&
    preferences.invalid?.timezone !== undefined && (
      <p
        role="alert"
        data-inbox-preferences-zone-error=""
        className={cn(styles.preferencesFieldErrorClass, classes.error)}
      >
        {preferencesLabel(labels, 'zoneRefused')}
      </p>
    )

  // A reload that failed while the table stays on screen.
  const reloadError = view.error && (
    <div
      data-inbox-preferences-reload-error=""
      className={cn(styles.preferencesErrorClass, classes.error)}
    >
      <p role="alert">{view.error.text}</p>
      {retryButton(view.error.retry)}
    </div>
  )

  if (view.kind === 'empty') {
    return root(
      <>
        {reloadError}
        <div data-inbox-preferences-empty="" className={styles.stateClass}>
          {renderEmpty ? renderEmpty() : <p>{view.text}</p>}
        </div>
        {zoneError}
        {hoursEditor}
        <PushDeviceControl
          owner="NotificationPreferences"
          push={push}
          labels={labels}
          classes={classes}
          locale={locale}
        />
      </>
    )
  }

  const { table } = view
  const answer = preferences.data!
  // A frequency column only while the server offers digests and some category has one.
  const frequencies = frequencyColumn(answer)
  const columns = table.columns.length + 1 + (frequencies ? 1 : 0)
  const frequencyMenu = (category: string) => {
    const cell = frequencyCell(category, answer, labels, preferences.invalid)
    if (cell === null) return null
    const { reasonId, errorId, describedBy } = frequencyMenuIds(idBase, category, cell)
    return (
      <>
        <select
          value={cell.value}
          aria-label={cell.name}
          // Not `disabled`, so it stays in the tab order and its reason is heard.
          aria-disabled={cell.disabled || undefined}
          aria-invalid={cell.error !== null || undefined}
          aria-describedby={describedBy}
          data-inbox-frequency={category}
          className={cn(styles.preferencesControlClass, classes.select)}
          onChange={(event) => {
            if (cell.disabled) return
            const chosen = cell.options.find((option) => option.value === event.target.value)
            if (chosen) void preferences.setFrequency(category, chosen.value)
          }}
        >
          {/* A native select ignores aria-disabled: while
              disabled it offers its current value alone, so there is
              nothing to pick and silently undo. */}
          {(cell.disabled
            ? cell.options.filter((option) => option.value === cell.value)
            : cell.options
          ).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {cell.reason && (
          <span
            id={reasonId}
            data-inbox-frequency-reason={category}
            className={cn(styles.preferencesReasonClass, classes.description)}
          >
            {cell.reason}
          </span>
        )}
        {cell.error && (
          <span
            id={errorId}
            role="alert"
            data-inbox-frequency-error={category}
            className={cn(styles.preferencesFieldErrorClass, classes.error)}
          >
            {cell.error}
          </span>
        )}
      </>
    )
  }
  const toggle = (
    key: string,
    cell: { checked: boolean; ariaLabel: string; disabled?: boolean },
    onToggle: () => void,
    data: Record<string, string>
  ) => (
    <button
      key={key}
      type="button"
      role="switch"
      aria-checked={cell.checked}
      // Not `disabled`, so it stays in the tab order.
      aria-disabled={cell.disabled || undefined}
      aria-label={cell.ariaLabel}
      className={cn(styles.switchClass, classes.switch)}
      onClick={() => {
        if (!cell.disabled) onToggle()
      }}
      {...data}
    >
      <span aria-hidden="true" className={styles.switchThumbClass} />
    </button>
  )

  return root(
    <>
      {reloadError}
      <div className={styles.preferencesTableScrollClass}>
        <table className={cn(styles.preferencesTableClass, classes.table)}>
          <caption className={styles.srOnlyClass}>{view.title}</caption>
          <thead>
            <tr>
              <th scope="col" className={cn(styles.preferencesHeadClass, classes.head)}>
                {view.category}
              </th>
              {table.columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cn(styles.preferencesChannelHeadClass, classes.head)}
                >
                  {renderChannel ? renderChannel(column) : column.label}
                </th>
              ))}
              {frequencies && (
                <th scope="col" className={cn(styles.preferencesFrequencyHeadClass, classes.head)}>
                  {preferencesLabel(labels, 'frequency')}
                </th>
              )}
            </tr>
          </thead>
          {table.global && (
            <tbody data-inbox-preferences-global="">
              <tr className={cn(styles.preferencesRowClass, classes.row)}>
                <th scope="row" className={styles.preferencesCategoryClass}>
                  <span className={cn(styles.preferencesLabelClass, classes.label)}>
                    {table.global.label}
                  </span>
                  <span className={cn(styles.preferencesDescriptionClass, classes.description)}>
                    {table.global.description}
                  </span>
                </th>
                {table.global.cells.map((cell, index) => (
                  <td key={table.columns[index].key} className={styles.preferencesCellClass}>
                    {cell &&
                      toggle(
                        cell.channel,
                        cell,
                        () => void preferences.setChannel(cell.channel, !cell.checked),
                        { 'data-inbox-preference-channel': cell.channel }
                      )}
                  </td>
                ))}
                {frequencies && <td className={styles.preferencesFrequencyCellClass} />}
              </tr>
            </tbody>
          )}
          {table.sections.map((section) => (
            <tbody
              key={section.group?.key ?? ''}
              data-inbox-preference-group={section.group?.key ?? ''}
            >
              {section.group && (
                <tr className={styles.preferencesRowClass}>
                  <th
                    scope="rowgroup"
                    colSpan={columns}
                    className={cn(styles.preferencesGroupClass, classes.group)}
                  >
                    {renderGroup ? (
                      renderGroup(section.group)
                    ) : (
                      <>
                        <span className={styles.preferencesGroupLabelClass}>
                          {section.group.label}
                        </span>
                        {section.group.description && (
                          <span
                            className={cn(styles.preferencesDescriptionClass, classes.description)}
                          >
                            {section.group.description}
                          </span>
                        )}
                      </>
                    )}
                  </th>
                </tr>
              )}
              {section.rows.map((row) => (
                <tr
                  key={row.key}
                  data-inbox-preference-category={row.key}
                  className={cn(styles.preferencesRowClass, classes.row)}
                >
                  <th scope="row" className={styles.preferencesCategoryClass}>
                    {renderCategory ? (
                      renderCategory(row)
                    ) : (
                      <>
                        <span className={cn(styles.preferencesCategoryLabelClass, classes.label)}>
                          {row.label}
                        </span>
                        {row.locked && (
                          <span className={cn(styles.preferencesLockedClass, classes.badge)}>
                            {view.locked}
                          </span>
                        )}
                        {row.description && (
                          <span
                            className={cn(styles.preferencesDescriptionClass, classes.description)}
                          >
                            {row.description}
                          </span>
                        )}
                      </>
                    )}
                  </th>
                  {row.cells.map((cell, index) => (
                    <td key={table.columns[index].key} className={styles.preferencesCellClass}>
                      {cell &&
                        toggle(
                          cell.channel,
                          cell,
                          () =>
                            void preferences.setPreference(row.key, cell.channel, !cell.checked),
                          { 'data-inbox-preference': `${row.key}.${cell.channel}` }
                        )}
                    </td>
                  ))}
                  {frequencies && (
                    <td className={styles.preferencesFrequencyCellClass}>
                      {frequencyMenu(row.key)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {zoneError}
      {hoursEditor}
      <PushDeviceControl
        owner="NotificationPreferences"
        push={push}
        labels={labels}
        classes={classes}
        locale={locale}
      />
    </>
  )
}
