// Adapted from inertiaui/notifications (react/src/NotificationPreferences.tsx), MIT, © Protone Media B.V.
import { useEffect, useRef, useState, type ReactNode } from 'react'

import type { PreferencesResponse } from '../../wire.js'
import { cn } from '../ui/cn.js'
import {
  PREFERENCES_LABEL_KEYS,
  preferencesView,
  type PreferencesColumn,
  type PreferencesLabels,
  type PreferencesRow,
  type PreferencesSection,
} from '../ui/preferences.js'
import * as styles from './classes.js'
import type { PreferencesClasses } from './classes.js'
import { useLabels } from './notifications_provider.js'
import { Icon } from './parts.js'
import { usePreferences } from './use_preferences.js'

export interface NotificationPreferencesProps {
  /**
   * The table the page already has (the answer of `GET /preferences`, passed
   * as a page prop): rendered on the server and on the first render in the
   * browser, so the page starts with the table instead of a spinner. The
   * current table loads after mount all the same.
   */
  initial?: PreferencesResponse | null
  /** Texts, in place of the `inbox_preferences_*` translations; `{category}` and `{channel}` are replaced. */
  labels?: PreferencesLabels
  /** Class names added to the parts of the component. */
  classes?: PreferencesClasses
  /**
   * The locale of the component's dates and numbers. The table shows none
   * yet (frequencies and notification hours come with digests); accepted
   * now so a screen passes it once.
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

/**
 * A table of the notification categories, with a switch per channel, each
 * saved as the user changes it (and put back, with an error toast, when it
 * cannot be). Renders nothing while the app has no preferences configured.
 */
export function NotificationPreferences({
  initial,
  labels: labelsProp,
  classes = NO_CLASSES,
  renderCategory,
  renderGroup,
  renderChannel,
  renderEmpty,
}: NotificationPreferencesProps) {
  const preferences = usePreferences({ initial })
  // Its own texts, then the provider's, then the global translations.
  const labels = useLabels(labelsProp, PREFERENCES_LABEL_KEYS)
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
  const view = preferencesView(preferences.enabled, preferences, labels)
  if (view === null) return null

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
      </>
    )
  }

  const { table } = view
  const columns = table.columns.length + 1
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
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </>
  )
}
