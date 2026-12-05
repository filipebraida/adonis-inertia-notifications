// Adapted from inertiaui/notifications (vue/src/NotificationPreferences.vue, react/src/NotificationPreferences.tsx), MIT, © Protone Media B.V.
// The twin of `react/notification_preferences.tsx`: the same markup,
// classes and names over the same core (`ui/preferences.ts`,
// `ui/push_device.ts`, the preferences and push stores); slots in place of
// the render props.
import {
  computed,
  defineComponent,
  h,
  nextTick,
  onBeforeUnmount,
  ref,
  useId,
  watch,
  type PropType,
  type SlotsType,
  type VNode,
  type VNodeChild,
} from 'vue'

import type { PreferencesResponse } from '../../wire.js'
import { createChangeAnnouncer } from '../ui/announcer.js'
import * as styles from '../ui/classes.js'
import type { PreferencesClasses } from '../ui/classes.js'
import { cn } from '../ui/cn.js'
import { absoluteTime } from '../ui/inbox_item.js'
import {
  NOTIFICATION_HOURS_LABEL_KEYS,
  type NotificationHoursLabels,
} from '../ui/notification_hours.js'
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
import {
  PUSH_LABEL_KEYS,
  focusAfterDeviceRemoval,
  otherPushDevices,
  pushDeviceView,
  pushLabel,
  type PushLabels,
} from '../ui/push_device.js'
import { useMinuteClock, usePageVisible } from './inbox_list.js'
import { HoursEditor, useStandaloneHoursEditor } from './notification_hours_editor.js'
import { Icon } from './parts.js'
import { useLabels, useLocale } from './provider.js'
import { usePreferences } from './use_preferences.js'
import { pushActions, usePushState } from './use_push.js'
import { useClient, whileActive } from './use_store.js'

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
}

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

/** The slots of `<NotificationPreferences>`, React's render props without `render`. */
interface NotificationPreferencesSlots {
  /** Replaces the label, badge and description of each category. */
  category?: (row: PreferencesRow) => VNode[]
  /** Replaces the label and description of each group. */
  group?: (group: NonNullable<PreferencesSection['group']>) => VNode[]
  /** Replaces the label of each channel's column. */
  channel?: (channel: PreferencesColumn) => VNode[]
  /** Replaces the text shown when there is nothing to change (every category is locked). */
  empty?: () => VNode[]
}

const NO_CLASSES: PreferencesClasses = {}

/** Rendering on the server (no `window`), read at each render. */
const onServer = () => typeof window === 'undefined'

/** The translation keys of every text the component shows. */
const LABEL_KEYS = { ...PREFERENCES_LABEL_KEYS, ...PUSH_LABEL_KEYS }

/**
 * Web push on this device: what it is, a button that turns it on or off,
 * and the user's other devices with a button that removes each. Nothing
 * while the app sends no pushes or the browser has no web push, and
 * nothing on the server or while hydrating: the state is the browser's.
 */
const PushDeviceControl = defineComponent({
  name: 'NotificationsPushDeviceControl',
  props: {
    labels: { type: Object as PropType<PushLabels>, default: undefined },
    classes: {
      type: Object as PropType<Pick<PreferencesClasses, 'push' | 'label' | 'description'>>,
      default: undefined,
    },
    locale: { type: String, default: undefined },
  },
  setup(props) {
    const client = useClient()
    const { state, store } = usePushState(client)
    const actions = pushActions(store)
    const view = computed(() => pushDeviceView(state.value, props.labels))
    const titleId = useId()
    const devicesId = useId()
    const section = ref<HTMLElement | null>(null)
    const button = ref<HTMLElement | null>(null)
    const list = ref<HTMLElement | null>(null)

    // The list loads while the control shows (again after a `<KeepAlive>` return).
    const shown = computed(() => view.value !== null)
    whileActive(() =>
      watch(
        shown,
        (on) => {
          if (on) void actions.loadDevices()
        },
        { immediate: true }
      )
    )

    // The live region tells a change made while the page is open, never the
    // state the page arrived with: the first one seen (once mounted) is
    // only remembered. A new announcer at each activation, so a return from
    // `<KeepAlive>` says nothing of what changed while away (as a remount):
    // the state it comes back to is remembered once the activation settled
    // (the refs read the stores again during it), never announced.
    const announcement = ref('')
    whileActive(() => {
      const announcer = createChangeAnnouncer()
      const text = () => view.value?.text ?? null
      const stop = watch(text, (next) => {
        const said = announcer.next(next)
        if (said !== null) announcement.value = said
      })
      void nextTick(() => announcer.next(text()))
      return stop
    })

    // "Active 5 minutes ago", against the store's estimate of the server's
    // clock, read again each minute (the minute clock, paused in a hidden
    // tab and read again when it shows). The list loads after mount and
    // never renders on the server.
    const visible = usePageVisible()
    const minute = useMinuteClock(() => shown.value && visible.value)
    const others = computed(() => {
      void minute.value
      return otherPushDevices(
        state.value.devices,
        props.labels,
        props.locale,
        client.stores.value.inbox.serverNow()
      )
    })

    // A removed device leaves at once: the focus goes to the next one's
    // button, else the previous one's, else the control's button (or the
    // control itself).
    let refocus: number | null = null
    watch(
      () => others.value.length,
      () => {
        const index = refocus
        if (index === null) return
        refocus = null
        focusAfterDeviceRemoval(list.value, index, button.value, section.value)
      },
      { flush: 'post' }
    )

    return () => {
      const v = view.value
      if (v === null) return null
      const classes = props.classes ?? NO_CLASSES
      const busy = v.state === 'busy'
      const run = () => {
        if (busy || !v.button) return
        void (v.button.action === 'subscribe' ? actions.enable() : actions.disable())
      }
      const devices = others.value
      return h(
        'div',
        {
          'ref': section,
          'tabindex': -1,
          'data-inbox-push-device': '',
          'data-state': v.state,
          'aria-busy': busy || undefined,
          'aria-labelledby': titleId,
          'role': 'group',
          'class': cn(styles.preferencesPushClass, classes.push),
        },
        [
          h('div', { class: styles.preferencesPushHeaderClass }, [
            h('div', { class: styles.preferencesPushTextClass }, [
              h(
                'span',
                {
                  'id': titleId,
                  'data-inbox-push-device-title': '',
                  'class': cn(styles.preferencesLabelClass, classes.label),
                },
                v.title
              ),
              h(
                'span',
                {
                  'data-inbox-push-device-status': '',
                  'class': cn(
                    v.hint ? styles.preferencesPushHintClass : styles.preferencesDescriptionClass,
                    classes.description
                  ),
                },
                v.text
              ),
            ]),
            v.button
              ? h(
                  'button',
                  {
                    'ref': button,
                    'type': 'button',
                    'data-inbox-push-device-button': '',
                    'aria-disabled': busy || undefined,
                    'class': cn(
                      v.button.primary
                        ? styles.itemPrimaryActionClass
                        : styles.itemSecondaryActionClass,
                      styles.preferencesPushButtonClass
                    ),
                    'onClick': run,
                  },
                  [
                    busy
                      ? h(Icon, {
                          name: 'spinner',
                          context: 'inbox',
                          className: styles.actionSpinnerClass,
                        })
                      : null,
                    v.button.label,
                  ]
                )
              : null,
          ]),
          h(
            'div',
            {
              'data-inbox-push-device-announcement': '',
              'aria-live': 'polite',
              'class': styles.srOnlyClass,
            },
            announcement.value
          ),
          devices.length > 0
            ? h(
                'div',
                {
                  'data-inbox-push-other-devices': '',
                  'class': styles.preferencesPushDevicesClass,
                },
                [
                  h(
                    'h3',
                    { id: devicesId, class: styles.preferencesPushDevicesHeadingClass },
                    pushLabel(props.labels, 'pushDevices')
                  ),
                  h(
                    'ul',
                    {
                      'ref': list,
                      'aria-labelledby': devicesId,
                      'class': styles.preferencesPushDevicesListClass,
                    },
                    devices.map((device, index) =>
                      h(
                        'li',
                        {
                          'key': device.id,
                          'data-inbox-push-other-device': device.id,
                          'class': styles.preferencesPushDeviceClass,
                        },
                        [
                          h('div', { class: styles.preferencesPushBodyClass }, [
                            h(
                              'span',
                              {
                                'data-inbox-push-other-device-name': '',
                                'class': cn(
                                  styles.preferencesLabelClass,
                                  styles.blockClass,
                                  classes.label
                                ),
                              },
                              device.name
                            ),
                            h(
                              'time',
                              {
                                datetime: device.activeAt,
                                title: absoluteTime(device.activeAt, props.locale),
                                class: cn(styles.preferencesDescriptionClass, classes.description),
                              },
                              device.active
                            ),
                          ]),
                          h(
                            'button',
                            {
                              'type': 'button',
                              'aria-label': device.removeLabel,
                              'data-inbox-push-other-device-remove': '',
                              'class': cn(
                                styles.itemSecondaryActionClass,
                                styles.preferencesPushButtonClass
                              ),
                              'onClick': () => {
                                refocus = index
                                void actions.removeDevice(device.id)
                              },
                            },
                            pushLabel(props.labels, 'pushDeviceRemove')
                          ),
                        ]
                      )
                    )
                  ),
                ]
              )
            : null,
        ]
      )
    }
  },
})

/**
 * Web push on this device, on its own: what it is, the button that turns it
 * on or off, and the user's other devices with a button that removes each.
 * What `<NotificationPreferences>` shows below its table, for an app that
 * wants it elsewhere. Renders nothing while the app sends no pushes (no
 * `push` in the shared prop) or the browser has no web push, and nothing
 * on the server or while hydrating (the browser's state is the browser's).
 * An app's class and attributes go on the section.
 */
export const PushDevices = defineComponent({
  name: 'PushDevices',
  props: {
    labels: { type: Object as PropType<PushLabels>, default: undefined },
    classes: {
      type: Object as PropType<Pick<PreferencesClasses, 'push' | 'label' | 'description'>>,
      default: undefined,
    },
    locale: { type: String, default: undefined },
  },
  setup(props) {
    const labels = useLabels(() => props.labels, PUSH_LABEL_KEYS)
    const locale = useLocale(() => props.locale)
    return () =>
      h(PushDeviceControl, {
        labels: labels.value,
        classes: props.classes ?? NO_CLASSES,
        locale: locale.value,
      })
  },
})

/**
 * A table of the notification categories, with a switch per channel, each
 * saved as the user changes it (and put back, with an error toast, when it
 * cannot be), and the device section of web push below it. With web push
 * on and preferences off, the device section alone; with both off,
 * nothing. Slots `category`, `group`, `channel` and `empty` replace those
 * parts. An app's class and attributes go on the root.
 */
export const NotificationPreferences = defineComponent({
  name: 'NotificationPreferences',
  props: {
    initial: { type: Object as PropType<PreferencesResponse | null>, default: undefined },
    labels: { type: Object as PropType<PreferencesLabels & PushLabels>, default: undefined },
    hoursLabels: { type: Object as PropType<NotificationHoursLabels>, default: undefined },
    hoursEditor: { type: Boolean, default: true },
    classes: { type: Object as PropType<PreferencesClasses>, default: undefined },
    locale: { type: String, default: undefined },
  },
  slots: Object as SlotsType<NotificationPreferencesSlots>,
  setup(props, { slots }) {
    const preferences = usePreferences({ initial: () => props.initial })
    const standaloneEditor = useStandaloneHoursEditor()
    // Its own texts, then the provider's, then the global translations.
    const labels = useLabels(() => props.labels, LABEL_KEYS)
    const locale = useLocale(() => props.locale)
    const hoursLabels = useLabels(() => props.hoursLabels, NOTIFICATION_HOURS_LABEL_KEYS)
    // The element ids of the frequency menus' reasons and errors.
    const idBase = useId()
    // Only a reload the user asked for (the retry) shows progress.
    const retrying = ref(false)
    let mounted = true
    onBeforeUnmount(() => (mounted = false))
    // Whether the device section shows: read here too, so the component
    // renders nothing at all when neither it nor the table does.
    const { state: pushState } = usePushState(useClient())
    const state = computed(() => ({
      status: preferences.status.value,
      data: preferences.data.value,
      reloading: preferences.reloading.value,
      invalid: preferences.invalid.value,
    }))

    return () => {
      const classes = props.classes ?? NO_CLASSES
      const pushView = pushDeviceView(pushState.value, labels.value)
      const view = preferencesView(preferences.enabled.value, state.value, labels.value)
      const control = () =>
        h(PushDeviceControl, { labels: labels.value, classes, locale: locale.value })
      if (view === null) {
        // Preferences off: the device section alone, while push is on.
        if (pushView === null) return null
        return h(
          'div',
          {
            'data-inbox-preferences': '',
            'class': cn(styles.preferencesClass, classes.preferences),
          },
          [control()]
        )
      }

      const reloading = retrying.value && preferences.reloading.value
      const reload = () => {
        if (retrying.value) return
        retrying.value = true
        void preferences.reload().finally(() => {
          if (mounted) retrying.value = false
        })
      }
      const retryButton = (text: string) =>
        h(
          'button',
          {
            'type': 'button',
            'data-inbox-preferences-retry': '',
            'aria-disabled': reloading || undefined,
            'aria-busy': reloading || undefined,
            'class': styles.itemSecondaryActionClass,
            'onClick': reload,
          },
          [
            reloading
              ? h(Icon, { name: 'spinner', context: 'inbox', className: styles.spinnerClass })
              : null,
            text,
          ]
        )
      const root = (children: VNodeChild[]) =>
        h(
          'div',
          {
            'data-inbox-preferences': '',
            'aria-busy': reloading || undefined,
            'class': cn(styles.preferencesClass, classes.preferences),
          },
          children
        )

      if (view.kind === 'loading') {
        return root([
          h(
            'div',
            { 'role': 'status', 'data-inbox-preferences-loading': '', 'class': styles.stateClass },
            [
              h(Icon, {
                name: 'spinner',
                context: 'inbox',
                className: cn(styles.stateIconClass, styles.spinnerClass),
              }),
              h('span', { class: styles.srOnlyClass }, view.text),
            ]
          ),
        ])
      }

      if (view.kind === 'error') {
        return root([
          h(
            'div',
            { 'data-inbox-preferences-error': '', 'class': cn(styles.stateClass, classes.error) },
            [h('p', { role: 'alert' }, view.text), retryButton(view.retry)]
          ),
        ])
      }

      // The notification hours editor, below the table (or the "empty"
      // text), only while the table has `notificationHours` and the page
      // did not leave it out (`:hours-editor="false"`).
      const hoursData = preferences.data.value
      const hoursEditor =
        props.hoursEditor && hoursData?.notificationHours
          ? h(HoursEditor, {
              data: hoursData,
              invalid: preferences.invalid.value,
              setNotificationHours: preferences.setNotificationHours,
              labels: hoursLabels.value,
              classes,
              locale: locale.value,
            })
          : null

      // A browser zone the server refused: the editor says it when it shows,
      // below the table or standalone on the page; otherwise the table does.
      const zoneError =
        hoursEditor === null &&
        !standaloneEditor.value &&
        preferences.invalid.value?.timezone !== undefined
          ? h(
              'p',
              {
                'role': 'alert',
                'data-inbox-preferences-zone-error': '',
                'class': cn(styles.preferencesFieldErrorClass, classes.error),
              },
              preferencesLabel(labels.value, 'zoneRefused')
            )
          : null

      // A reload that failed while a table (or the empty text) stays on screen.
      const reloadError = view.error
        ? h(
            'div',
            {
              'data-inbox-preferences-reload-error': '',
              'class': cn(styles.preferencesErrorClass, classes.error),
            },
            [h('p', { role: 'alert' }, view.error.text), retryButton(view.error.retry)]
          )
        : null

      if (view.kind === 'empty') {
        return root([
          reloadError,
          h('div', { 'data-inbox-preferences-empty': '', 'class': styles.stateClass }, [
            slots.empty ? slots.empty() : h('p', view.text),
          ]),
          zoneError,
          hoursEditor,
          control(),
        ])
      }

      const { table } = view
      // The answer `view` was made from (the view is 'table' only with one).
      const answer = preferences.data.value!
      // A column of frequency menus, only while the server offers digests
      // and some category has one.
      const frequencies = frequencyColumn(answer)
      const columns = table.columns.length + 1 + (frequencies ? 1 : 0)
      const frequencyMenu = (category: string) => {
        const cell = frequencyCell(category, answer, labels.value, preferences.invalid.value)
        if (cell === null) return null
        const { reasonId, errorId, describedBy } = frequencyMenuIds(idBase, category, cell)
        // A native select ignores aria-disabled: while disabled it offers its
        // current value alone, so there is nothing to pick and silently undo.
        const options = cell.disabled
          ? cell.options.filter((option) => option.value === cell.value)
          : cell.options
        return [
          h(
            'select',
            {
              // The DOM property (set after the options, and on hydration).
              '.value': cell.value,
              'aria-label': cell.name,
              // Not `disabled`: it stays in the tab order, so it is found and
              // its reason heard; a change is ignored and the value stays.
              'aria-disabled': cell.disabled || undefined,
              'aria-invalid': cell.error !== null || undefined,
              'aria-describedby': describedBy,
              'data-inbox-frequency': category,
              'class': cn(styles.preferencesControlClass, classes.select),
              'onChange': (event: Event) => {
                const menu = event.target as HTMLSelectElement
                const before = preferences.data.value
                if (!cell.disabled) {
                  const chosen = cell.options.find((option) => option.value === menu.value)
                  if (chosen) void preferences.setFrequency(category, chosen.value)
                }
                // Controlled, as React's: a change the store did not take
                // shows the value it holds.
                if (preferences.data.value === before) menu.value = cell.value
              },
            },
            // The server's markup marks the chosen option `selected`, as
            // React's does, so the page shows it before the hydration.
            options.map((option) =>
              h(
                'option',
                {
                  key: option.value,
                  value: option.value,
                  // Only there: the browser's options carry no such key, so
                  // the hydration has nothing to compare it with.
                  ...(onServer() && option.value === cell.value ? { selected: true } : {}),
                },
                option.label
              )
            )
          ),
          cell.reason
            ? h(
                'span',
                {
                  'id': reasonId,
                  'data-inbox-frequency-reason': category,
                  'class': cn(styles.preferencesReasonClass, classes.description),
                },
                cell.reason
              )
            : null,
          cell.error
            ? h(
                'span',
                {
                  'id': errorId,
                  'role': 'alert',
                  'data-inbox-frequency-error': category,
                  'class': cn(styles.preferencesFieldErrorClass, classes.error),
                },
                cell.error
              )
            : null,
        ]
      }
      const toggle = (
        key: string,
        cell: { checked: boolean; ariaLabel: string; disabled?: boolean },
        onToggle: () => void,
        data: Record<string, string>
      ) =>
        h(
          'button',
          {
            'key': key,
            'type': 'button',
            'role': 'switch',
            'aria-checked': String(cell.checked),
            // Not `disabled`: it stays in the tab order, so it is found and heard.
            'aria-disabled': cell.disabled || undefined,
            'aria-label': cell.ariaLabel,
            'class': cn(styles.switchClass, classes.switch),
            'onClick': () => {
              if (!cell.disabled) onToggle()
            },
            ...data,
          },
          [h('span', { 'aria-hidden': 'true', 'class': styles.switchThumbClass })]
        )

      const head = h('thead', [
        h('tr', [
          h(
            'th',
            { scope: 'col', class: cn(styles.preferencesHeadClass, classes.head) },
            view.category
          ),
          ...table.columns.map((column) =>
            h(
              'th',
              {
                key: column.key,
                scope: 'col',
                class: cn(styles.preferencesChannelHeadClass, classes.head),
              },
              slots.channel ? slots.channel(column) : column.label
            )
          ),
          frequencies
            ? h(
                'th',
                { scope: 'col', class: cn(styles.preferencesFrequencyHeadClass, classes.head) },
                preferencesLabel(labels.value, 'frequency')
              )
            : null,
        ]),
      ])
      const global = table.global
        ? h('tbody', { 'data-inbox-preferences-global': '' }, [
            h('tr', { class: cn(styles.preferencesRowClass, classes.row) }, [
              h('th', { scope: 'row', class: styles.preferencesCategoryClass }, [
                h(
                  'span',
                  { class: cn(styles.preferencesLabelClass, classes.label) },
                  table.global.label
                ),
                h(
                  'span',
                  { class: cn(styles.preferencesDescriptionClass, classes.description) },
                  table.global.description
                ),
              ]),
              ...table.global.cells.map((cell, index) =>
                h('td', { key: table.columns[index].key, class: styles.preferencesCellClass }, [
                  cell
                    ? toggle(
                        cell.channel,
                        cell,
                        () => void preferences.setChannel(cell.channel, !cell.checked),
                        { 'data-inbox-preference-channel': cell.channel }
                      )
                    : null,
                ])
              ),
              frequencies ? h('td', { class: styles.preferencesFrequencyCellClass }) : null,
            ]),
          ])
        : null
      const sections = table.sections.map((section) =>
        h(
          'tbody',
          {
            'key': section.group?.key ?? '',
            'data-inbox-preference-group': section.group?.key ?? '',
          },
          [
            section.group
              ? h('tr', { class: styles.preferencesRowClass }, [
                  h(
                    'th',
                    {
                      scope: 'rowgroup',
                      colspan: columns,
                      class: cn(styles.preferencesGroupClass, classes.group),
                    },
                    slots.group
                      ? slots.group(section.group)
                      : [
                          h(
                            'span',
                            { class: styles.preferencesGroupLabelClass },
                            section.group.label
                          ),
                          section.group.description
                            ? h(
                                'span',
                                {
                                  class: cn(
                                    styles.preferencesDescriptionClass,
                                    classes.description
                                  ),
                                },
                                section.group.description
                              )
                            : null,
                        ]
                  ),
                ])
              : null,
            ...section.rows.map((row) =>
              h(
                'tr',
                {
                  'key': row.key,
                  'data-inbox-preference-category': row.key,
                  'class': cn(styles.preferencesRowClass, classes.row),
                },
                [
                  h(
                    'th',
                    { scope: 'row', class: styles.preferencesCategoryClass },
                    slots.category
                      ? slots.category(row)
                      : [
                          h(
                            'span',
                            { class: cn(styles.preferencesCategoryLabelClass, classes.label) },
                            row.label
                          ),
                          row.locked
                            ? h(
                                'span',
                                { class: cn(styles.preferencesLockedClass, classes.badge) },
                                view.locked
                              )
                            : null,
                          row.description
                            ? h(
                                'span',
                                {
                                  class: cn(
                                    styles.preferencesDescriptionClass,
                                    classes.description
                                  ),
                                },
                                row.description
                              )
                            : null,
                        ]
                  ),
                  ...row.cells.map((cell, index) =>
                    h('td', { key: table.columns[index].key, class: styles.preferencesCellClass }, [
                      cell
                        ? toggle(
                            cell.channel,
                            cell,
                            () =>
                              void preferences.setPreference(row.key, cell.channel, !cell.checked),
                            { 'data-inbox-preference': `${row.key}.${cell.channel}` }
                          )
                        : null,
                    ])
                  ),
                  frequencies
                    ? h(
                        'td',
                        { class: styles.preferencesFrequencyCellClass },
                        frequencyMenu(row.key) ?? undefined
                      )
                    : null,
                ]
              )
            ),
          ]
        )
      )

      return root([
        reloadError,
        h('div', { class: styles.preferencesTableScrollClass }, [
          h('table', { class: cn(styles.preferencesTableClass, classes.table) }, [
            h('caption', { class: styles.srOnlyClass }, view.title),
            head,
            global,
            ...sections,
          ]),
        ]),
        zoneError,
        hoursEditor,
        control(),
      ])
    }
  },
})
