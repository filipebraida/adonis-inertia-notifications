// Adapted from inertiaui/notifications (react/src/SelectionBar.tsx), MIT, © Protone Media B.V.
import type { ReactNode } from 'react'

import { cn } from '../ui/cn.js'
import { HEADER_LABEL_KEYS, headerLabel, type SelectionBarLabels } from '../ui/inbox_header.js'
import { batchControls, runBatchControl, type BatchControl } from '../ui/inbox_item.js'
import * as styles from './classes.js'
import type { InboxHeaderClasses } from './classes.js'
import { useLabels } from './notifications_provider.js'
import { Icon, type IconValue, type ReactIconResolver } from './parts.js'
import { useNotifications } from './use_notifications.js'

export interface SelectionBarProps {
  /** The view whose loaded items the bar selects and acts on. */
  view: string
  /** The ids of the selected items (`useSelection(view).selected`); ids the view no longer lists are ignored. */
  selected: ReadonlySet<string> | readonly string[]
  /** Called with the new selection: every loaded item, none (after a batch, or the clear button). */
  onChange: (selected: string[]) => void
  /**
   * Called after the bar emptied the selection (`batch` after a batch
   * action, `clear` after the clear button or unchecking "select all"). The
   * bar then unmounts with the button that had focus: move focus to the
   * list here, or it falls to the page.
   */
  onDone?: (reason: 'batch' | 'clear') => void
  labels?: SelectionBarLabels
  classes?: InboxHeaderClasses
  /** Icons by name, replacing the built-in `read`, `unread`, `archive`, `unarchive`, `delete` and `dismiss`. */
  icons?: Readonly<Record<string, IconValue>>
  iconResolver?: ReactIconResolver | null
}

const BATCH_LABELS = {
  read: 'readSelected',
  unread: 'unreadSelected',
  snooze: 'snoozeSelected',
  unsnooze: 'unsnoozeSelected',
  archive: 'archiveSelected',
  unarchive: 'unarchiveSelected',
  delete: 'deleteSelected',
} as const satisfies Record<BatchControl, keyof SelectionBarLabels>

/**
 * The bar below a list while items are selected: the select-all checkbox
 * (indeterminate on a partial selection; it covers the items the view has
 * loaded), the number selected, a button per batch action the server
 * allows (archive, or unarchive in the archive) and one that clears the
 * selection. A batch clears the selection. Renders nothing while nothing
 * is selected, or when the app turned `selectable` off. Presentational: the
 * selection lives with the caller (`useSelection`).
 */
export function SelectionBar({
  view,
  selected,
  onChange,
  onDone,
  labels: labelsProp,
  classes = {},
  icons,
  iconResolver,
}: SelectionBarProps): ReactNode {
  const state = useNotifications({ view })
  // Its own texts, then the provider's, then the global translations.
  const labels = useLabels(labelsProp, HEADER_LABEL_KEYS)
  const t = (name: keyof SelectionBarLabels, params?: Record<string, unknown>): string =>
    headerLabel(labels, name, params)
  const listed = new Set(state.items.map((item) => item.id))
  const ids = [...new Set(selected)].filter((id) => listed.has(id))

  if (!state.selectable || ids.length === 0) return null

  const allSelected = ids.length === state.items.length

  const run = (action: BatchControl) => {
    onChange([])
    void runBatchControl(state, action, ids)
    onDone?.('batch')
  }
  const clear = () => {
    onChange([])
    onDone?.('clear')
  }

  return (
    <div
      role="group"
      aria-label={t('selection')}
      data-inbox-selection=""
      className={cn(styles.selectionBarClass, classes.selection)}
    >
      <div className={styles.selectAllClass}>
        <input
          type="checkbox"
          data-inbox-select-all=""
          ref={(element) => {
            if (element) element.indeterminate = !allSelected
          }}
          checked={allSelected}
          aria-label={t('selectAll')}
          className={styles.selectAllCheckboxClass}
          onChange={() => (allSelected ? clear() : onChange(state.items.map((item) => item.id)))}
        />
        <span aria-live="polite">{t('selected', { count: ids.length })}</span>
      </div>
      <div className={styles.panelActionsClass}>
        {/* TODO(etapa-3 task 11): snooze offers its times below the bar; until then it is left out, as it needs one. */}
        {batchControls(state.filter, state.allowedActions)
          .filter((action) => action !== 'snooze')
          .map((action) => (
            <button
              key={action}
              type="button"
              data-inbox-batch={action}
              aria-label={t(BATCH_LABELS[action])}
              title={t(BATCH_LABELS[action])}
              className={cn(styles.controlClass, classes.control)}
              onClick={() => run(action)}
            >
              <Icon
                name={action}
                context="inbox"
                icons={icons}
                resolver={iconResolver}
                className={styles.controlIconClass}
              />
            </button>
          ))}
        <button
          type="button"
          data-inbox-clear-selection=""
          aria-label={t('clearSelection')}
          title={t('clearSelection')}
          className={cn(styles.controlClass, classes.control)}
          onClick={clear}
        >
          <Icon
            name="dismiss"
            context="inbox"
            icons={icons}
            resolver={iconResolver}
            className={styles.controlIconClass}
          />
        </button>
      </div>
    </div>
  )
}
