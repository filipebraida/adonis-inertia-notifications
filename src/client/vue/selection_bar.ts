// Adapted from inertiaui/notifications (vue/src/SelectionBar.vue, react/src/SelectionBar.tsx), MIT, © Protone Media B.V.
// The twin of `react/selection_bar.tsx`: the same markup, classes and names
// over the same core (`ui/inbox_item.ts`, `ui/snooze_menu.ts`);
// `v-model:selected` and the `done` event in place of `onChange`/`onDone`.
import {
  computed,
  defineComponent,
  h,
  mergeProps,
  onMounted,
  onUpdated,
  ref,
  shallowRef,
  useId,
  watch,
  type PropType,
  type VNode,
} from 'vue'

import * as styles from '../ui/classes.js'
import type { InboxHeaderClasses } from '../ui/classes.js'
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
import { createSnoozeMenu, type SnoozeMenuState } from '../ui/snooze_menu.js'
import { Icon, type IconValue, type VueIconResolver } from './parts.js'
import { useLabels, useLocale } from './provider.js'
import { useNotifications } from './use_notifications.js'
import { whileActive } from './use_store.js'

export interface SelectionBarProps {
  /** The view whose loaded items the bar selects and acts on. */
  'view': string
  /**
   * The ids of the selected items (`v-model:selected`, such as
   * `useSelection(view).selected`); ids the view no longer lists are ignored.
   */
  'selected': ReadonlySet<string> | readonly string[]
  /** Texts of the bar, and of its snooze times (`snoozeUntil`, `snoozeLaterToday`…). */
  'labels'?: SelectionBarLabels &
    Pick<
      InboxItemLabels,
      | 'snoozeUntil'
      | 'snoozeLaterToday'
      | 'snoozeTomorrow'
      | 'snoozeNextWeek'
      | 'snoozeTimesUpdated'
    >
  'classes'?: InboxHeaderClasses & { action?: string }
  /**
   * Icons by name, replacing the built-in `read`, `unread`, `snooze`,
   * `unsnooze`, `archive`, `unarchive`, `delete` and `dismiss`: Vue
   * components or VNodes.
   */
  'icons'?: Readonly<Record<string, IconValue>>
  'iconResolver'?: VueIconResolver | null
  /** The snooze times of a batch snooze, from the current time, in place of the built-in ones. */
  'snooze'?: (now: Date) => SnoozeOption[]
  /** The locale of the snooze times; the provider's, else the browser's. */
  'locale'?: string
  /**
   * The listener of `update:selected` (`v-model:selected`), as `h()` takes
   * it: the new selection, every loaded item or none (after a batch, or the
   * clear button).
   */
  'onUpdate:selected'?: (selected: string[]) => void
  /**
   * The listener of the `done` event (`@done`): the bar emptied the
   * selection (`batch` after a batch action, `clear` after the clear button
   * or unchecking "select all"). The bar then unmounts with the button that
   * had focus: move focus to the list here, or it falls to the page.
   */
  'onDone'?: (reason: 'batch' | 'clear') => void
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
 * allows and one that clears the selection. Snooze opens its times below
 * the bar; choosing one snoozes the selection. A batch clears the
 * selection. Renders nothing while nothing is selected, or when the app
 * turned `selectable` off. Presentational: the selection lives with the
 * caller (`v-model:selected`, such as `useSelection`).
 */
export const SelectionBar = defineComponent({
  name: 'SelectionBar',
  props: {
    view: { type: String, required: true },
    selected: {
      type: [Array, Set] as PropType<ReadonlySet<string> | readonly string[]>,
      required: true,
    },
    labels: { type: Object as PropType<SelectionBarProps['labels']>, default: undefined },
    classes: {
      type: Object as PropType<InboxHeaderClasses & { action?: string }>,
      default: undefined,
    },
    icons: { type: Object as PropType<Readonly<Record<string, IconValue>>>, default: undefined },
    iconResolver: { type: Function as PropType<VueIconResolver | null>, default: undefined },
    snooze: { type: Function as PropType<(now: Date) => SnoozeOption[]>, default: undefined },
    locale: { type: String, default: undefined },
  },
  emits: {
    'update:selected': (_selected: string[]) => true,
    'done': (_reason: 'batch' | 'clear') => true,
  },
  // The bar and its snooze times are siblings (a fragment, as in React):
  // an app's `class` and other attributes go on the bar itself.
  inheritAttrs: false,
  setup(props, { emit, attrs }) {
    const state = useNotifications({ view: () => props.view })
    // Its own texts, then the provider's, then the global translations.
    const labels = useLabels(() => props.labels, HEADER_LABEL_KEYS)
    const snoozeLabels = useLabels(() => props.labels, SNOOZE_LABEL_KEYS)
    const locale = useLocale(() => props.locale)
    const snoozeId = useId()
    const choicesElement = ref<HTMLElement | null>(null)
    const snoozeButton = ref<HTMLElement | null>(null)
    const barElement = ref<HTMLElement | null>(null)
    const selectAll = ref<HTMLInputElement | null>(null)

    const ids = computed(() => {
      const listed = new Set(state.items.value.map((item) => item.id))
      return [...new Set(props.selected)].filter((id) => listed.has(id))
    })
    const controls = computed(() => batchControls(state.filter.value, state.allowedActions.value))
    const shown = computed(() => state.selectable.value && ids.value.length > 0)
    const allSelected = computed(() => ids.value.length === state.items.value.length)

    const run = (action: BatchControl, until?: Date) => {
      const batch = ids.value
      emit('update:selected', [])
      void runBatchControl(state, action, batch, until)
      emit('done', 'batch')
    }
    const clear = () => {
      emit('update:selected', [])
      emit('done', 'clear')
    }

    // The snooze times while they show below the bar, counted from when they
    // opened (`createSnoozeMenu`; not exclusive: an item's times stay open).
    const menuState = shallowRef<SnoozeMenuState>({ options: null, updated: false })
    const menu = createSnoozeMenu({
      times: (at) => (props.snooze ? props.snooze(at) : snoozeOptions(snoozeLabels.value, at)),
      optionAttribute: 'inboxBatchSnoozeOption',
      button: () => snoozeButton.value,
      fallback: () => barElement.value,
      onState: (next) => (menuState.value = next),
      onChoose: (until) => run('snooze', until),
      exclusive: false,
      // Its owner moves the focus after a batch (`done`).
      focusOnChoose: false,
    })
    menuState.value = menu.state()
    // The times leave with the selection (and with snoozing), before the render.
    const offered = computed(() => shown.value && controls.value.includes('snooze'))
    watch([offered, () => menuState.value.options], ([isOffered]) => {
      if (!isOffered && menu.state().options) menu.close()
    })
    // The checkbox's `indeterminate` is a property only.
    const afterRender = () => {
      if (selectAll.value) selectAll.value.indeterminate = !allSelected.value
      menu.afterRender(choicesElement.value)
    }
    onMounted(afterRender)
    onUpdated(afterRender)
    // Unmounted or deactivated (`<KeepAlive>`): the times close, as an item's do.
    whileActive(() => () => {
      menu.close()
      menu.dispose()
    })

    return () => {
      if (!shown.value) return null
      const classes = props.classes ?? {}
      const t = (name: keyof SelectionBarLabels, params?: Record<string, unknown>): string =>
        headerLabel(labels.value, name, params)
      const icon = (name: string) =>
        h(Icon, {
          name,
          context: 'inbox',
          icons: props.icons,
          resolver: props.iconResolver,
          className: styles.controlIconClass,
        })
      const choices = menuState.value.options
      const all = allSelected.value

      const bar = h(
        'div',
        mergeProps(attrs, {
          'role': 'group',
          'aria-label': t('selection'),
          'data-inbox-selection': '',
          'ref': barElement,
          // Focusable from code only: it takes the focus when the snooze times
          // close under it and their button left too.
          'tabindex': -1,
          'class': cn(styles.selectionBarClass, classes.selection),
        }),
        [
          h('div', { class: styles.selectAllClass }, [
            h('input', {
              'type': 'checkbox',
              'data-inbox-select-all': '',
              'ref': selectAll,
              'checked': all,
              'aria-label': t('selectAll'),
              'class': styles.selectAllCheckboxClass,
              'onChange': (event: Event) => {
                const box = event.target as HTMLInputElement
                if (all) clear()
                else
                  emit(
                    'update:selected',
                    state.items.value.map((item) => item.id)
                  )
                // Controlled: the box shows the selection until the parent changes it.
                box.checked = all
                box.indeterminate = !all
              },
            }),
            h('span', { 'aria-live': 'polite' }, t('selected', { count: ids.value.length })),
          ]),
          h('div', { class: styles.panelActionsClass }, [
            ...controls.value.map((action) =>
              h(
                'button',
                {
                  'key': action,
                  'type': 'button',
                  'data-inbox-batch': action,
                  'aria-label': t(BATCH_LABELS[action]),
                  'title': t(BATCH_LABELS[action]),
                  'aria-expanded': action === 'snooze' ? String(choices !== null) : undefined,
                  'aria-controls': action === 'snooze' && choices ? snoozeId : undefined,
                  'ref': action === 'snooze' ? snoozeButton : undefined,
                  'class': cn(styles.controlClass, classes.control),
                  'onClick': () => (action === 'snooze' ? menu.toggle() : run(action)),
                },
                [icon(action)]
              )
            ),
            h(
              'button',
              {
                'type': 'button',
                'data-inbox-clear-selection': '',
                'aria-label': t('clearSelection'),
                'title': t('clearSelection'),
                'class': cn(styles.controlClass, classes.control),
                'onClick': clear,
              },
              [icon('dismiss')]
            ),
          ]),
        ]
      )
      if (!choices) return [bar]
      const times: VNode = h(
        'div',
        {
          'id': snoozeId,
          'ref': choicesElement,
          'role': 'group',
          'aria-label': itemLabel(snoozeLabels.value, 'snoozeUntil'),
          'data-inbox-batch-snooze-options': '',
          'class': styles.selectionSnoozeOptionsClass,
          // Escape closes the times only, and gives the focus back to the button.
          'onKeydown': (event: KeyboardEvent) => menu.onKeyDown(event),
        },
        [
          h(
            'span',
            { 'aria-live': 'polite', 'data-inbox-snooze-status': '', 'class': styles.srOnlyClass },
            menuState.value.updated ? itemLabel(snoozeLabels.value, 'snoozeTimesUpdated') : ''
          ),
          ...choices.map((option) =>
            h(
              'button',
              {
                'key': option.key,
                'type': 'button',
                'data-inbox-batch-snooze-option': option.key,
                'class': cn(styles.itemSecondaryActionClass, classes.action),
                'onClick': () => menu.choose(option),
              },
              [
                option.label,
                ' ',
                h(
                  'span',
                  { class: styles.snoozeTimeClass },
                  snoozeTime(option.until, Date.now(), locale.value)
                ),
              ]
            )
          ),
        ]
      )
      return [bar, times]
    }
  },
})
