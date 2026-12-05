// Adapted from inertiaui/notifications (vue/src/NotificationPreferences.vue: the notification hours editor; react/src/NotificationPreferences.tsx), MIT, © Protone Media B.V.
// The twin of `react/notification_hours_editor.tsx`: the same markup,
// classes and names over the same core (`ui/notification_hours.ts` for
// what each day shows, `ui/hours_editor.ts` for the drafts, the delayed
// save and the focus). Time fields answer `input`, the event React's
// `onChange` is.
import {
  computed,
  defineComponent,
  h,
  onMounted,
  onUpdated,
  ref,
  useId,
  watch,
  type PropType,
  type VNode,
} from 'vue'

import type { InboxWeekday, PreferencesResponse } from '../../wire.js'
import type { NotificationHoursChange, PreferencesInvalid } from '../core/preferences_store.js'
import * as styles from '../ui/classes.js'
import type { PreferencesClasses } from '../ui/classes.js'
import { cn } from '../ui/cn.js'
import { createHoursEditor, hoursFieldIds, standaloneHoursEditors } from '../ui/hours_editor.js'
import {
  NOTIFICATION_HOURS_LABEL_KEYS,
  addRange,
  hoursView,
  notificationHoursLabel,
  removeRange,
  setRange,
  toggleDay,
  type NotificationHoursLabels,
} from '../ui/notification_hours.js'
import { startsFromServer, useLabels, useLocale } from './provider.js'
import { usePreferences } from './use_preferences.js'
import { useClient, useExternalStore, whileActive } from './use_store.js'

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

/** The value a field's `input` event carries. */
const valueOf = (event: Event) => (event.target as HTMLInputElement).value

/**
 * Internal: the editor itself, for a table that has `notificationHours`:
 * shared by `<NotificationPreferences>` (below its table) and
 * `<NotificationHoursEditor>`.
 */
export const HoursEditor = defineComponent({
  name: 'NotificationHoursEditorBody',
  props: {
    data: { type: Object as PropType<PreferencesResponse>, required: true },
    invalid: {
      type: Object as PropType<Readonly<Record<string, PreferencesInvalid>>>,
      default: undefined,
    },
    setNotificationHours: {
      type: Function as PropType<(change: NotificationHoursChange) => Promise<void>>,
      required: true,
    },
    labels: { type: Object as PropType<NotificationHoursLabels>, default: undefined },
    classes: { type: Object as PropType<NotificationHoursClasses>, default: undefined },
    locale: { type: String, default: undefined },
  },
  setup(props) {
    const idBase = useId()
    const root = ref<HTMLElement | null>(null)
    const client = useClient()
    // The drafts, the waiting saves and the focus after an add or a remove
    // live in the core; its version renders again.
    const editor = createHoursEditor({
      save: (change) => props.setNotificationHours(change),
      saved: (day) => client.stores.value.preferences.getState().data?.notificationHours?.days[day],
    })
    const version = useExternalStore(editor, () => editor.getSnapshot())
    const hours = computed(() => props.data.notificationHours!)
    const days = computed(() => {
      void version.value
      return editor.days(hours.value.days)
    })
    const view = computed(() =>
      hoursView(
        { enabled: hours.value.enabled, days: days.value },
        {
          labels: props.labels,
          locale: props.locale,
          invalid: props.invalid,
          timezone: props.data.timezone,
          digests: Array.isArray(props.data.frequencies),
          // What the store judges a change by: a range being typed never
          // makes the last saved day look free to turn off.
          saved: hours.value.days,
        }
      )
    )

    // Leaving the page sends what still waits: when the page goes away
    // without an unmount (pagehide) or is hidden, and when the editor
    // leaves (an unmount, a `<KeepAlive>` deactivation). Never on the server.
    whileActive(() => editor.listen(window))
    const afterRender = () => editor.afterRender(root.value)
    onMounted(afterRender)
    onUpdated(afterRender)

    const edit = (day: InboxWeekday, next: ReturnType<typeof toggleDay>, typed: boolean) =>
      editor.edit(day, next, typed)

    return () => {
      const v = view.value
      const shown = days.value
      const classes = props.classes ?? NO_CLASSES
      const ids = hoursFieldIds(idBase)
      const notSaved = notificationHoursLabel(props.labels, 'notSaved')
      const described =
        [
          ids.description,
          v.enableReason && ids.enableReason,
          v.error && ids.error,
          v.zoneError && ids.zoneError,
        ]
          .filter(Boolean)
          .join(' ') || undefined
      const text = (id: string | undefined, data: string, className: string, content: string) =>
        h('span', { id, [data]: '', class: className }, content)

      const header = h('div', { class: styles.hoursHeaderClass }, [
        h(
          'button',
          {
            'type': 'button',
            'role': 'switch',
            'aria-checked': String(v.enabled),
            'aria-labelledby': ids.title,
            // Not `disabled`: in the tab order, so its reason is heard.
            'aria-disabled': !v.canEnable || undefined,
            'aria-describedby': described,
            'data-inbox-hours-switch': '',
            'class': cn(styles.switchClass, classes.switch),
            'onClick': () => {
              if (v.canEnable) void props.setNotificationHours({ enabled: !v.enabled })
            },
          },
          [h('span', { 'aria-hidden': 'true', 'class': styles.switchThumbClass })]
        ),
        h('div', { class: styles.hoursTextClass }, [
          text(
            ids.title,
            'data-inbox-hours-title',
            cn(styles.preferencesLabelClass, styles.blockClass, classes.label),
            v.title
          ),
          text(
            ids.description,
            'data-inbox-hours-description',
            cn(styles.preferencesDescriptionClass, classes.description),
            v.description
          ),
          v.offNote
            ? text(
                ids.offNote,
                'data-inbox-hours-off-note',
                cn(styles.preferencesReasonClass, classes.description),
                v.offNote
              )
            : null,
          v.zone
            ? text(
                undefined,
                'data-inbox-hours-zone',
                cn(styles.preferencesDescriptionClass, classes.description),
                v.zone
              )
            : null,
          v.enableReason
            ? text(
                ids.enableReason,
                'data-inbox-hours-enable-reason',
                cn(styles.preferencesReasonClass, classes.description),
                v.enableReason
              )
            : null,
          v.error
            ? h(
                'span',
                {
                  'id': ids.error,
                  'role': 'alert',
                  'data-inbox-hours-error': '',
                  'class': cn(styles.preferencesFieldErrorClass, classes.error),
                },
                v.error
              )
            : null,
          v.zoneError
            ? h(
                'span',
                {
                  'id': ids.zoneError,
                  'role': 'alert',
                  'data-inbox-hours-zone-error': '',
                  'class': cn(styles.preferencesFieldErrorClass, classes.error),
                },
                v.zoneError
              )
            : null,
        ]),
      ])

      const dayRows = v.days.map((day) => {
        const dayIds = ids.day(day.day)
        const switchDisabled = day.on && !day.canTurnOff
        const dayError = day.error ?? (editor.reverted(day.day) ? notSaved : null)
        const errorNode = () =>
          h(
            'span',
            {
              'id': dayIds.error,
              'role': 'alert',
              'data-inbox-hours-day-error': '',
              'class': cn(styles.preferencesFieldErrorClass, classes.error),
            },
            dayError!
          )
        const name = h('div', { class: styles.hoursDayNameClass }, [
          h(
            'button',
            {
              'type': 'button',
              'role': 'switch',
              'aria-checked': String(day.on),
              'aria-label': day.label,
              'aria-disabled': switchDisabled || undefined,
              // A day that is off has no other control: its refusal is the switch's to say.
              'aria-describedby':
                [day.turnOffReason && dayIds.turnOff, !day.on && dayError && dayIds.error]
                  .filter(Boolean)
                  .join(' ') || undefined,
              'data-inbox-hours-day-switch': '',
              'class': cn(styles.switchClass, classes.switch),
              'onClick': () => {
                if (!switchDisabled) edit(day.day, toggleDay(shown, day.day), false)
              },
            },
            [h('span', { 'aria-hidden': 'true', 'class': styles.switchThumbClass })]
          ),
          h('div', { class: styles.hoursTextClass }, [
            h(
              'span',
              {
                id: dayIds.name,
                class: cn(styles.preferencesLabelClass, styles.blockClass, classes.label),
              },
              day.name
            ),
            day.turnOffReason
              ? text(
                  dayIds.turnOff,
                  'data-inbox-hours-day-reason',
                  cn(styles.preferencesReasonClass, classes.description),
                  day.turnOffReason
                )
              : null,
          ]),
        ])
        let body: VNode
        if (day.on) {
          const ranges = day.ranges.map((range, index) => {
            const endTextId = dayIds.endText(index)
            const extra = range.endText !== range.end
            const describe = (more: string | false) =>
              [dayError && dayIds.error, more].filter(Boolean).join(' ') || undefined
            const last = index === day.ranges.length - 1
            const field = (edge: 'start' | 'end') => {
              const shownValue = edge === 'start' ? range.start : range.end
              return h('input', {
                'type': 'time',
                'required': true,
                'value': shownValue,
                'aria-label': edge === 'start' ? range.startLabel : range.endLabel,
                'aria-invalid': dayError !== null || undefined,
                'aria-describedby': describe(edge === 'end' && extra && endTextId),
                [`data-inbox-hours-${edge}`]: '',
                'class': cn(styles.preferencesControlClass, classes.time),
                'onInput': (event: Event) =>
                  edit(day.day, setRange(shown, day.day, index, { [edge]: valueOf(event) }), true),
                // React's onChange also takes `change` (a picker may send it
                // alone); the one a browser sends after the `input` of the
                // same value is no edit, or the save would wait again.
                'onChange': (event: Event) => {
                  const value = valueOf(event)
                  if (value === shownValue) return
                  edit(day.day, setRange(shown, day.day, index, { [edge]: value }), true)
                },
              })
            }
            return h(
              'div',
              {
                'key': range.id,
                'data-inbox-hours-range': range.id,
                'class': styles.hoursRangeClass,
              },
              [
                field('start'),
                h('span', { 'aria-hidden': 'true' }, '–'),
                field('end'),
                extra
                  ? h(
                      'span',
                      {
                        'id': endTextId,
                        'data-inbox-hours-end-text': '',
                        'class': styles.hoursEndTextClass,
                      },
                      range.endText
                    )
                  : null,
                // One range is turned off by the day's switch, as in the reference.
                day.ranges.length > 1
                  ? h(
                      'button',
                      {
                        'type': 'button',
                        'aria-label': range.removeLabel,
                        'data-inbox-hours-remove': '',
                        'class': styles.itemSecondaryActionClass,
                        'onClick': () =>
                          editor.remove(day.day, index, removeRange(shown, day.day, index)),
                      },
                      v.remove
                    )
                  : null,
                last
                  ? h(
                      'button',
                      {
                        'type': 'button',
                        'aria-label': day.addLabel,
                        'aria-disabled': !day.canAdd || undefined,
                        'aria-describedby': day.addReason ? dayIds.addReason : undefined,
                        'data-inbox-hours-add': '',
                        'class': styles.itemSecondaryActionClass,
                        'onClick': () => {
                          if (!day.canAdd) return
                          editor.add(day.day, index, addRange(shown, day.day))
                        },
                      },
                      v.add
                    )
                  : null,
              ]
            )
          })
          body = h('div', { class: styles.hoursRangesClass }, [
            ...ranges,
            day.addReason
              ? text(
                  dayIds.addReason,
                  'data-inbox-hours-add-reason',
                  cn(styles.preferencesReasonClass, classes.description),
                  day.addReason
                )
              : null,
            dayError ? errorNode() : null,
          ])
        } else {
          body = h('p', { 'data-inbox-hours-off': '', 'class': styles.hoursOffClass }, [
            day.off,
            dayError ? errorNode() : null,
          ])
        }
        return h(
          'div',
          {
            'key': day.day,
            'role': 'group',
            'aria-labelledby': dayIds.name,
            'data-inbox-hours-day': day.day,
            'data-state': day.on ? 'on' : 'off',
            'class': styles.hoursDayClass,
            // The focus left the day: what was typed is sent, and its draft goes.
            'onFocusout': (event: FocusEvent) =>
              editor.leaveDay(day.day, event.currentTarget as Element, event.relatedTarget),
          },
          [name, body]
        )
      })

      return h(
        'div',
        {
          'ref': root,
          'role': 'group',
          'aria-labelledby': ids.title,
          'aria-describedby': v.offNote ? ids.offNote : undefined,
          'data-inbox-hours': '',
          'data-state': v.enabled ? 'on' : 'off',
          'class': cn(styles.hoursClass, classes.hours),
        },
        [header, h('div', { class: styles.hoursDaysClass }, dayRows)]
      )
    }
  },
})

/** Internal: whether a standalone `<NotificationHoursEditor>` shows on the page. */
export function useStandaloneHoursEditor(): Readonly<{ value: boolean }> {
  const fromServer = startsFromServer()
  return useExternalStore(standaloneHoursEditors, () =>
    fromServer ? standaloneHoursEditors.getServerSnapshot() : standaloneHoursEditors.getSnapshot()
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
 * and a message with a retry when it could not be loaded. An app's class
 * and attributes go on the editor's root.
 */
export const NotificationHoursEditor = defineComponent({
  name: 'NotificationHoursEditor',
  props: {
    initial: { type: Object as PropType<PreferencesResponse | null>, default: undefined },
    labels: { type: Object as PropType<NotificationHoursLabels>, default: undefined },
    classes: { type: Object as PropType<NotificationHoursClasses>, default: undefined },
    locale: { type: String, default: undefined },
  },
  setup(props) {
    const preferences = usePreferences({ initial: () => props.initial })
    const labels = useLabels(() => props.labels, NOTIFICATION_HOURS_LABEL_KEYS)
    const locale = useLocale(() => props.locale)
    const shows = computed(
      () => preferences.enabled.value && Boolean(preferences.data.value?.notificationHours)
    )
    // Counted while it shows on the page: a table without its own editor
    // leaves a refused zone to this one to say.
    whileActive(() =>
      watch(
        shows,
        (on, _previous, onCleanup) => {
          if (on) onCleanup(standaloneHoursEditors.show())
        },
        { immediate: true, flush: 'sync' }
      )
    )
    const retrying = ref(false)
    const reload = () => {
      if (retrying.value) return
      retrying.value = true
      void preferences.reload().finally(() => (retrying.value = false))
    }
    return () => {
      const classes = props.classes ?? NO_CLASSES
      const data = preferences.data.value
      if (preferences.enabled.value && !data && preferences.status.value === 'error') {
        return h(
          'div',
          {
            'data-inbox-hours-load-error': '',
            'aria-busy': retrying.value || undefined,
            'class': cn(styles.stateClass, classes.error),
          },
          [
            h('p', { role: 'alert' }, notificationHoursLabel(labels.value, 'loadFailed')),
            h(
              'button',
              {
                'type': 'button',
                'data-inbox-hours-retry': '',
                'aria-disabled': retrying.value || undefined,
                'class': styles.itemSecondaryActionClass,
                'onClick': reload,
              },
              notificationHoursLabel(labels.value, 'retry')
            ),
          ]
        )
      }
      if (!shows.value || !data) return null
      return h(HoursEditor, {
        data,
        invalid: preferences.invalid.value,
        setNotificationHours: preferences.setNotificationHours,
        labels: labels.value,
        classes,
        locale: locale.value,
      })
    }
  },
})
