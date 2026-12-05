// Adapted from inertiaui/notifications (react/src/SelectionBar.tsx), MIT, © Protone Media B.V.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

import { cn } from '../ui/cn.js'
import { HEADER_LABEL_KEYS, headerLabel, type SelectionBarLabels } from '../ui/inbox_header.js'
import {
  batchControls,
  ITEM_LABEL_KEYS,
  itemLabel,
  runBatchControl,
  snoozeOptions,
  snoozeTime,
  type BatchControl,
  type InboxItemLabels,
  type SnoozeOption,
} from '../ui/inbox_item.js'
import * as styles from '../ui/classes.js'
import type { InboxHeaderClasses } from '../ui/classes.js'
import { useLabels, useLocale } from './notifications_provider.js'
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
  /** Texts of the bar, and of its snooze times (`snoozeUntil`, `snoozeLaterToday`…). */
  labels?: SelectionBarLabels &
    Pick<
      InboxItemLabels,
      | 'snoozeUntil'
      | 'snoozeLaterToday'
      | 'snoozeTomorrow'
      | 'snoozeNextWeek'
      | 'snoozeTimesUpdated'
    >
  classes?: InboxHeaderClasses & { action?: string }
  /**
   * Icons by name, replacing the built-in `read`, `unread`, `snooze`,
   * `unsnooze`, `archive`, `unarchive`, `delete` and `dismiss`.
   */
  icons?: Readonly<Record<string, IconValue>>
  iconResolver?: ReactIconResolver | null
  /** The snooze times of a batch snooze, from the current time, in place of the built-in ones. */
  snooze?: (now: Date) => SnoozeOption[]
  /** The locale of the snooze times; the provider's, else the browser's. */
  locale?: string
}

/** The texts of the snooze times, which the bar shares with the items. */
const SNOOZE_LABEL_KEYS = {
  snoozeUntil: ITEM_LABEL_KEYS.snoozeUntil,
  snoozeLaterToday: ITEM_LABEL_KEYS.snoozeLaterToday,
  snoozeTomorrow: ITEM_LABEL_KEYS.snoozeTomorrow,
  snoozeNextWeek: ITEM_LABEL_KEYS.snoozeNextWeek,
  snoozeTimesUpdated: ITEM_LABEL_KEYS.snoozeTimesUpdated,
} as const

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
 * allows (`batchControls`: read, unread, snooze or unsnooze in the Snoozed
 * list, archive or unarchive in the archive, delete) and one that clears
 * the selection. Snooze opens its times below the bar; choosing one snoozes
 * the selection. A batch clears the selection. Renders nothing while
 * nothing is selected, or when the app turned `selectable` off.
 * Presentational: the selection lives with the caller (`useSelection`).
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
  snooze,
  locale: localeProp,
}: SelectionBarProps): ReactNode {
  const state = useNotifications({ view })
  // Its own texts, then the provider's, then the global translations.
  const labels = useLabels(labelsProp, HEADER_LABEL_KEYS)
  const snoozeLabels = useLabels(labelsProp, SNOOZE_LABEL_KEYS)
  const locale = useLocale(localeProp)
  const snoozeId = useId()
  const choicesElement = useRef<HTMLDivElement>(null)
  const snoozeButton = useRef<HTMLButtonElement>(null)
  const barElement = useRef<HTMLDivElement>(null)
  // The snooze times while they show below the bar, counted from when they opened.
  const [choices, setChoices] = useState<SnoozeOption[] | null>(null)
  // Whether the times showing are fresh ones that replaced stale ones at a
  // click: a polite live region in the times says so.
  const [updated, setUpdated] = useState(false)
  // The key of the time to focus when the times show next (the one clicked,
  // when fresh times replaced the stale ones); else the first one.
  const focusKey = useRef<string | null>(null)
  // Opened: a time takes the focus. Closed by any path while the focus was
  // on a time that went with them (snoozing is no longer offered): the
  // focus goes to the snooze button, or to the bar once it has none.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (choices) {
      const buttons = [...(choicesElement.current?.querySelectorAll('button') ?? [])]
      const key = focusKey.current
      focusKey.current = null
      const target =
        (key === null
          ? undefined
          : buttons.find((b) => b.dataset.inboxBatchSnoozeOption === key)) ?? buttons[0]
      target?.focus()
      wasOpen.current = true
      return
    }
    if (!wasOpen.current) return
    wasOpen.current = false
    const active = document.activeElement
    if (active === null || active === document.body) {
      ;(snoozeButton.current ?? barElement.current)?.focus({ preventScroll: true })
    }
  }, [choices])
  const t = (name: keyof SelectionBarLabels, params?: Record<string, unknown>): string =>
    headerLabel(labels, name, params)
  const listed = new Set(state.items.map((item) => item.id))
  const ids = [...new Set(selected)].filter((id) => listed.has(id))

  const controls = batchControls(state.filter, state.allowedActions)
  // The times leave with the selection (and with snoozing), so they never
  // show for another one.
  const shown = state.selectable && ids.length > 0
  if (choices !== null && (!shown || !controls.includes('snooze'))) setChoices(null)

  if (!shown) return null

  const allSelected = ids.length === state.items.length
  const times = (at: Date) => (snooze ? snooze(at) : snoozeOptions(snoozeLabels, at))

  const run = (action: BatchControl, until?: Date) => {
    onChange([])
    void runBatchControl(state, action, ids, until)
    onDone?.('batch')
  }
  const choose = (option: SnoozeOption) => {
    // Counted again from the time of the click (the same choice, by its
    // key); one that no longer exists shows the fresh times instead, so a
    // click is never silently lost.
    const at = new Date()
    const fresh = times(at)
    const until = fresh.find((o) => o.key === option.key)?.until
    if (until === undefined || until.getTime() <= at.getTime()) {
      // Said in the live region; the focus stays on the same choice when the
      // fresh times still have it.
      focusKey.current = option.key
      setUpdated(true)
      setChoices(fresh)
      return
    }
    setChoices(null)
    run('snooze', until)
  }
  // Escape closes the times only, and gives the focus back to the button.
  const onChoicesKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    setChoices(null)
    snoozeButton.current?.focus()
  }
  const clear = () => {
    onChange([])
    onDone?.('clear')
  }

  return (
    <>
      <div
        role="group"
        aria-label={t('selection')}
        data-inbox-selection=""
        ref={barElement}
        // Focusable from code only: it takes the focus when the snooze times
        // close under it and their button left too.
        tabIndex={-1}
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
          {controls.map((action) => (
            <button
              key={action}
              type="button"
              data-inbox-batch={action}
              aria-label={t(BATCH_LABELS[action])}
              title={t(BATCH_LABELS[action])}
              aria-expanded={action === 'snooze' ? choices !== null : undefined}
              aria-controls={action === 'snooze' && choices ? snoozeId : undefined}
              ref={action === 'snooze' ? snoozeButton : undefined}
              className={cn(styles.controlClass, classes.control)}
              onClick={() => {
                if (action !== 'snooze') return run(action)
                setUpdated(false)
                setChoices(choices ? null : times(new Date()))
              }}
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
      {choices && (
        <div
          id={snoozeId}
          ref={choicesElement}
          role="group"
          aria-label={itemLabel(snoozeLabels, 'snoozeUntil')}
          data-inbox-batch-snooze-options=""
          className={styles.selectionSnoozeOptionsClass}
          onKeyDown={onChoicesKeyDown}
        >
          <span aria-live="polite" data-inbox-snooze-status="" className={styles.srOnlyClass}>
            {updated ? itemLabel(snoozeLabels, 'snoozeTimesUpdated') : ''}
          </span>
          {choices.map((option) => (
            <button
              key={option.key}
              type="button"
              data-inbox-batch-snooze-option={option.key}
              className={cn(styles.itemSecondaryActionClass, classes.action)}
              onClick={() => choose(option)}
            >
              {option.label}{' '}
              <span className={styles.snoozeTimeClass}>
                {snoozeTime(option.until, Date.now(), locale)}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}
