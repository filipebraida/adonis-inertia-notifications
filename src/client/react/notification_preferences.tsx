// Adapted from inertiaui/notifications (react/src/NotificationPreferences.tsx), MIT, © Protone Media B.V.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'

import type { PreferencesResponse } from '../../wire.js'
import { cn } from '../ui/cn.js'
import {
  PREFERENCES_LABEL_KEYS,
  frequencyCell,
  frequencyColumn,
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
  otherPushDevices,
  pushDeviceView,
  pushLabel,
  type PushLabels,
} from '../ui/push_device.js'
import {
  NOTIFICATION_HOURS_LABEL_KEYS,
  type NotificationHoursLabels,
} from '../ui/notification_hours.js'
import * as styles from './classes.js'
import type { PreferencesClasses } from './classes.js'
import { HoursEditor, useStandaloneHoursEditor } from './notification_hours_editor.js'
import { resolveClientStores, type ClientStores } from './client.js'
import { useLabels, useLocale } from './notifications_provider.js'
import { Icon } from './parts.js'
import { usePreferences } from './use_preferences.js'
import { usePush } from './use_push.js'

export interface NotificationPreferencesProps {
  /**
   * The table the page already has (the answer of `GET /preferences`, passed
   * as a page prop): rendered on the server and on the first render in the
   * browser, so the page starts with the table instead of a spinner. The
   * current table loads after mount all the same.
   */
  initial?: PreferencesResponse | null
  /**
   * Texts, in place of the `inbox_preferences_*` translations (`{category}`
   * and `{channel}` are replaced), and of the `inbox_push_*` ones for the
   * push control.
   */
  labels?: PreferencesLabels & PushLabels
  /**
   * Texts of the notification hours editor below the table, in place of
   * the `inbox_preferences_hours*` translations (apart, as both have a
   * `title`).
   */
  hoursLabels?: NotificationHoursLabels
  /**
   * `false` leaves out the notification hours editor the table shows below
   * it (with `notificationHours`), for a page that places
   * `<NotificationHoursEditor>` itself. On by default.
   */
  hoursEditor?: boolean
  /** Class names added to the parts of the component. */
  classes?: PreferencesClasses
  /**
   * The locale of the component's dates: when each of the user's other
   * push devices was last active. The provider's when left out.
   */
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

export interface PushDevicesProps {
  /** Texts, in place of the `inbox_push_*` translations. */
  labels?: PushLabels
  /**
   * Class names added to its parts: `push` on the section, `label` and
   * `description` on its texts.
   */
  classes?: Pick<PreferencesClasses, 'push' | 'label' | 'description'>
  /**
   * The locale of when each of the user's other devices was last active.
   * The provider's when left out.
   */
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
 * Web push on this device, below the table: what it is, a button that turns
 * it on or off, and the user's other devices with a button that removes
 * each. Nothing while the app sends no pushes (no `push` in the shared
 * prop) or the browser has no web push. The state shows after hydration:
 * the server cannot know the browser's.
 */
function PushDeviceControl({
  labels,
  classes,
  locale,
}: {
  labels: (PreferencesLabels & PushLabels) | PushLabels | undefined
  classes: Pick<PreferencesClasses, 'push' | 'label' | 'description'>
  locale: string | undefined
}) {
  const push = usePush()
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const hydrated = useHydrated()
  const view = pushDeviceView(push, labels)
  const titleId = useId()
  const devicesId = useId()
  const section = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)

  // The list loads while the control shows.
  const shown = view !== null
  const { loadDevices } = push
  useEffect(() => {
    if (shown) void loadDevices()
  }, [shown, loadDevices])

  // The live region tells a change made while the page is open, never the
  // state the page arrived with: the first one seen is only remembered.
  const text = view?.text ?? null
  const [announcement, setAnnouncement] = useState('')
  const lastText = useRef<string | null>(null)
  useEffect(() => {
    if (!hydrated || text === null) return
    if (lastText.current === null) {
      lastText.current = text
      return
    }
    if (lastText.current === text) return
    lastText.current = text
    setAnnouncement(text)
  }, [hydrated, text])

  // "Active 5 minutes ago", against the store's estimate of the server's
  // clock, with its full date in the browser's zone. The list loads after
  // mount and never renders on the server or while hydrating, so its first
  // render is already the browser's: nothing to keep from a server render.
  const now = stores.inbox.serverNow()
  const others = otherPushDevices(push.devices, labels, locale, now)

  // A removed device leaves at once: the focus goes to the next one's
  // button, else the previous one's, else the control's button (or the
  // control itself), so it never stays on a button that is gone.
  const refocus = useRef<number | null>(null)
  const count = others.length
  useLayoutEffect(() => {
    const index = refocus.current
    if (index === null) return
    refocus.current = null
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>(
      '[data-inbox-push-other-device-remove]'
    )
    const next =
      buttons && buttons.length > 0
        ? buttons[Math.min(index, buttons.length - 1)]
        : (button.current ?? section.current)
    next?.focus()
  }, [count])

  if (view === null) return null
  const busy = view.state === 'busy'
  const run = () => {
    if (busy || !view.button) return
    void (view.button.action === 'subscribe' ? push.enable() : push.disable())
  }

  return (
    <div
      ref={section}
      tabIndex={-1}
      data-inbox-push-device=""
      data-state={view.state}
      aria-busy={busy || undefined}
      aria-labelledby={titleId}
      role="group"
      className={cn(styles.preferencesPushClass, classes.push)}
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
      <div data-inbox-push-device-announcement="" aria-live="polite" className="sr-only">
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
                    className={cn(styles.preferencesLabelClass, 'block', classes.label)}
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
 * Web push on this device, on its own: what it is, the button that turns it
 * on or off, and the user's other devices with a button that removes each.
 * What `<NotificationPreferences>` shows below its table, for an app that
 * wants it elsewhere. Renders nothing while the app sends no pushes (no
 * `push` in the shared prop) or the browser has no web push, and nothing
 * on the server or while hydrating (the browser's state is the browser's).
 */
export function PushDevices({ labels: labelsProp, classes, locale }: PushDevicesProps) {
  const labels = useLabels(labelsProp, PUSH_LABEL_KEYS)
  return (
    <PushDeviceControl labels={labels} classes={classes ?? NO_CLASSES} locale={useLocale(locale)} />
  )
}

/**
 * A table of the notification categories, with a switch per channel, each
 * saved as the user changes it (and put back, with an error toast, when it
 * cannot be), and the device section of web push below it. With web push
 * on and preferences off, the device section alone; with both off,
 * nothing.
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
}: NotificationPreferencesProps) {
  const preferences = usePreferences({ initial })
  const standaloneEditor = useStandaloneHoursEditor()
  // Its own texts, then the provider's, then the global translations.
  const labels = useLabels(labelsProp, LABEL_KEYS)
  const locale = useLocale(localeProp)
  const hoursLabels = useLabels(hoursLabelsProp, NOTIFICATION_HOURS_LABEL_KEYS)
  // The element ids of the frequency menus' reasons and errors.
  const idBase = useId()
  // Only a reload the user asked for (the retry) shows progress: the load
  // that runs on every mount over a table already shown stays invisible.
  const [retrying, setRetrying] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  // Whether the device section shows: read here too, so the component
  // renders nothing at all when neither it nor the table does.
  const pushView = pushDeviceView(usePush(), labels)
  const view = preferencesView(preferences.enabled, preferences, labels)
  if (view === null) {
    // Preferences off: the device section alone, while push is on.
    if (pushView === null) return null
    return (
      <div data-inbox-preferences="" className={cn(styles.preferencesClass, classes.preferences)}>
        <PushDeviceControl labels={labels} classes={classes} locale={locale} />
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
      data-inbox-preferences=""
      aria-busy={reloading || undefined}
      className={cn(styles.preferencesClass, classes.preferences)}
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
        <span className="sr-only">{view.text}</span>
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

  // Stage 6: the notification hours editor, below the table (or the
  // "empty" text: the hours apply also when no category can change), only
  // while the table has `notificationHours` (and the page did not leave it
  // out, `hoursEditor={false}`).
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

  // A browser zone the server refused: the editor says it when it shows,
  // below the table or standalone on the page; otherwise the table does, as the digests keep the zone saved before
  // (Task 10 review m-2).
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

  // A reload that failed while a table (or the empty text) stays on screen.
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
        <PushDeviceControl labels={labels} classes={classes} locale={locale} />
      </>
    )
  }

  const { table } = view
  // The answer `view` was made from (the view is 'table' only with one).
  const answer = preferences.data!
  // Stage 6: a column of frequency menus, only while the server offers
  // digests and some category has one; otherwise the table is Stage 5's.
  const frequencies = frequencyColumn(answer)
  const columns = table.columns.length + 1 + (frequencies ? 1 : 0)
  const frequencyMenu = (category: string) => {
    const cell = frequencyCell(category, answer, labels, preferences.invalid)
    if (cell === null) return null
    // An id part safe in an IDREF list, whatever the key holds (a space).
    const part = category.replace(/[^\w-]/g, (c) => `_${c.codePointAt(0)!.toString(16)}_`)
    const reasonId = `${idBase}-frequency-${part}-reason`
    const errorId = `${idBase}-frequency-${part}-error`
    const described = [cell.reason && reasonId, cell.error && errorId].filter(Boolean).join(' ')
    return (
      <>
        <select
          value={cell.value}
          aria-label={cell.name}
          // Not `disabled`: it stays in the tab order, so it is found and
          // its reason heard; a change is ignored and the value stays.
          aria-disabled={cell.disabled || undefined}
          aria-invalid={cell.error !== null || undefined}
          aria-describedby={described || undefined}
          data-inbox-frequency={category}
          className={cn(styles.preferencesControlClass, classes.select)}
          onChange={(event) => {
            if (cell.disabled) return
            const chosen = cell.options.find((option) => option.value === event.target.value)
            if (chosen) void preferences.setFrequency(category, chosen.value)
          }}
        >
          {/* A native select ignores aria-disabled (Task 10 review I-1): while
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
      // Not `disabled`: it stays in the tab order, so it is found and heard.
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
          <caption className="sr-only">{view.title}</caption>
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
      <PushDeviceControl labels={labels} classes={classes} locale={locale} />
    </>
  )
}
