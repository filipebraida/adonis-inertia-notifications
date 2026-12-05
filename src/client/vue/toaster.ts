// Adapted from inertiaui/notifications (vue/src/Toaster.vue), MIT, © Protone Media B.V.
import {
  Teleport,
  computed,
  defineComponent,
  h,
  mergeProps,
  onUpdated,
  ref,
  watch,
  type Component,
  type PropType,
  type SlotsType,
  type VNode,
  type VNodeChild,
} from 'vue'

import type { ToastPosition } from '../../wire.js'
import {
  attachToaster,
  type ActionClick,
  type ToastApi,
  type VisibleToast,
} from '../core/toast_store.js'
import * as styles from '../ui/classes.js'
import type { ToastClasses } from '../ui/classes.js'
import { cn } from '../ui/cn.js'
import { icons as builtInIcons, own } from '../ui/icons.js'
import {
  DEFAULT_HOTKEY,
  createToasterController,
  dismissLabel,
  regionLabel,
  toastTypeWords,
  toastsByPosition,
  typeLabel,
  type ToasterSettings,
} from '../ui/toaster.js'
import { formatTranslation, labelsFrom, type TranslationValue } from '../ui/translations.js'
import {
  ActionControl,
  Icon,
  customIconNode,
  pathIcon,
  type IconValue,
  type VueIconResolver,
} from './parts.js'
import { useNotificationLabels, useTranslate } from './provider.js'
import { useClient, useExternalStore, whileActive } from './use_store.js'

/** What the `toast` slot and the `components` receive to act on their toast. */
export interface ToastRenderHelpers {
  /** Closes the toast, as its dismiss button does. */
  dismiss: () => void
  /**
   * Runs one of its actions through the URL rule, then closes it unless the
   * action has `keepOpen`. Pass the click event: a modified or non-primary
   * click on a link (new tab, new window) is left to the browser and runs
   * nothing; a plain click is prevented and runs it.
   */
  runAction: (index: number, event?: ActionClick) => void
}

/** The props of a component in the Toaster's `components` prop, which renders the toasts of one type. */
export interface ToastComponentProps extends ToastRenderHelpers {
  toast: VisibleToast
}

/** Texts of one Toaster, in place of the app-wide translations. */
export interface ToasterLabels {
  /** The accessible name of the region, in place of `toaster_label`. The shortcut is added to it. */
  region?: string
  /** Each dismiss button's accessible name, in place of `toast_dismiss`; `{title}` is the toast's title. */
  dismiss?: TranslationValue
  /** The duplicate counter, in place of `toast_count`; `{count}` is the number. */
  count?: TranslationValue
  /** The words announced before a toast's title, by type, in place of the `toast_type_` translations. */
  types?: Readonly<Partial<Record<string, string>>>
}

/** The translation key of each label a Toaster takes (its type words aside). */
const TOASTER_LABEL_KEYS = {
  region: 'toaster_label',
  dismiss: 'toast_dismiss',
  count: 'toast_count',
} as const

export interface ToasterProps {
  /** Where toasts without a position of their own show. Defaults to `bottom-right`. */
  position?: ToastPosition
  /** Shows only the toasts whose `toaster` option has this name. */
  name?: string
  /** Show every toast at full height instead of stacking them. */
  expand?: boolean
  /** Whether a toast can be swiped away toward its edge. Defaults to true. */
  swipe?: boolean
  /**
   * `KeyboardEvent.code` of the key that focuses the newest toast, or codes
   * and modifier names such as `['altKey', 'KeyT']`. `false` turns it off.
   * Defaults to `'F8'`.
   */
  hotkey?: string | readonly string[] | false
  /** Keep the toasts usable above modal dialogs and dialog popovers. Defaults to true. */
  aboveModals?: boolean
  /** How many toasts show in the collapsed stack. Defaults to 3. */
  visibleToasts?: number
  /** Show a bar that counts down the time left on timed toasts. */
  progress?: boolean
  /** Distance from the edges of the screen, any CSS length. */
  offset?: string
  /** Space between expanded toasts, any CSS length. */
  gap?: string
  /** Texts of this Toaster, in place of the translations. */
  labels?: ToasterLabels
  /** Icons by name: for a toast's `icon`, for a type, or replacing a built-in one such as `dismiss`. */
  icons?: Readonly<Record<string, IconValue>>
  /** Resolves the icons that `icons` does not have, in place of the global `setIconResolver()`. */
  iconResolver?: VueIconResolver | null
  /** Class names added to the parts of each toast. */
  classes?: ToastClasses
  /** Components that render the toasts of a type in place of the default content, keyed by type. */
  components?: Readonly<Record<string, Component>>
}

/** The built-in types with an icon of their own; others show a dot. */
const TYPE_ICONS = new Set(['success', 'info', 'warning', 'error'])

function typeIcon(
  toast: VisibleToast,
  icons: Readonly<Record<string, IconValue>> | undefined,
  resolver: VueIconResolver | null | undefined
): VNodeChild {
  // The store keeps only rooted paths and http(s) urls as images.
  if (toast.image) return h('img', { src: toast.image, alt: '', class: styles.imageClass })

  // The toast's own icon is a name, never a url: from the props or a
  // resolver, else a built-in icon of that name.
  if (toast.icon) {
    const custom = customIconNode(toast.icon, 'toast', icons, resolver, styles.typeIconClass)
    if (custom !== undefined) return custom
    const path = toast.icon === 'spinner' ? undefined : own(builtInIcons, toast.icon)
    if (path !== undefined) return pathIcon(path, styles.typeIconClass)
  }

  const custom = customIconNode(toast.type, 'toast', icons, resolver, styles.typeIconClass)
  if (custom !== undefined) return custom

  if (toast.type === 'loading') {
    return h(Icon, {
      name: 'spinner',
      context: 'toast',
      icons,
      resolver,
      className: styles.spinnerClass,
    })
  }

  // The default type, and custom types without an icon.
  if (!TYPE_ICONS.has(toast.type)) return h('span', { class: styles.dotClass })

  return pathIcon(builtInIcons[toast.type], styles.typeIconClass)
}

/**
 * Shows the toasts. Render one in a persistent layout; several with
 * different `name`s each show the toasts sent to them.
 *
 * Nothing renders on the server or before it is mounted: the toasts render,
 * through a `Teleport`, into an element of their own that the controller
 * may move into an open modal dialog. The `toast` slot replaces the content
 * of each toast (`{ toast, helpers }`), the `icon` slot its icon (`{ toast }`).
 */
export const Toaster = defineComponent({
  name: 'Toaster',
  props: {
    position: { type: String as PropType<ToastPosition>, default: 'bottom-right' },
    name: { type: String, default: undefined },
    expand: { type: Boolean, default: false },
    swipe: { type: Boolean, default: true },
    hotkey: {
      type: [String, Array, Boolean] as PropType<string | readonly string[] | false>,
      default: DEFAULT_HOTKEY,
    },
    aboveModals: { type: Boolean, default: true },
    visibleToasts: { type: Number, default: 3 },
    progress: { type: Boolean, default: false },
    offset: { type: String, default: undefined },
    gap: { type: String, default: undefined },
    labels: { type: Object as PropType<ToasterLabels>, default: undefined },
    icons: { type: Object as PropType<Readonly<Record<string, IconValue>>>, default: undefined },
    iconResolver: { type: Function as PropType<VueIconResolver | null>, default: undefined },
    classes: { type: Object as PropType<ToastClasses>, default: undefined },
    components: {
      type: Object as PropType<Readonly<Record<string, Component>>>,
      default: undefined,
    },
  },
  slots: Object as SlotsType<{
    toast?: (props: { toast: VisibleToast; helpers: ToastRenderHelpers }) => VNode[]
    icon?: (props: { toast: VisibleToast }) => VNode[]
  }>,
  // The root is a Teleport: an app's `class` and other attributes go on the
  // region itself.
  inheritAttrs: false,
  setup(props, { slots, attrs }) {
    const client = useClient()
    // The current client's: a new client (hot reload) takes over while mounted.
    const current = computed(() => client.stores.value.toast)
    const api: ToastApi = new Proxy({} as ToastApi, {
      get: (_, key) => Reflect.get(current.value, key),
    })
    // This Toaster's own texts, then the provider's (`NotificationsProvider`
    // `labels`), then the global translations.
    const { labels: providedTable } = useNotificationLabels()
    const translate = useTranslate()
    const labels = computed<ToasterLabels>(() => {
      const given = props.labels ?? {}
      const table = providedTable.value
      const filled = labelsFrom(given, table, TOASTER_LABEL_KEYS) ?? given
      const types = toastTypeWords(table)
      return {
        ...filled,
        // The region's name is plain text: a translation value is resolved here.
        region:
          typeof filled.region === 'string' || filled.region === undefined
            ? filled.region
            : formatTranslation(filled.region),
        types: types === undefined ? filled.types : { ...types, ...filled.types },
      }
    })
    // Every toast is drawn after mounting only: the server snapshot until then.
    const state = useExternalStore(
      () => current.value.store,
      () => current.value.store.getServerSnapshot()
    )
    const mounted = ref(false)
    // Created here, never placed by Vue: the controller moves it into modal
    // dialogs and back. `null` on the server.
    const host =
      typeof window === 'undefined' || typeof document === 'undefined'
        ? null
        : Object.assign(document.createElement('div'), {
            className: 'notifications-toaster-host',
          })

    // An empty name is the unnamed Toaster, as `toaster: ''` is no name either.
    const ownName = computed(() => props.name || null)
    const settings = (): ToasterSettings => ({
      position: props.position,
      expand: props.expand,
      swipe: props.swipe,
      hotkey: props.hotkey,
      aboveModals: props.aboveModals,
      offset: props.offset,
      gap: props.gap,
      name: ownName.value,
      visibleToasts: props.visibleToasts,
      typeLabels: labels.value.types,
    })
    const controller = createToasterController(api, () => host, settings)

    // One ref callback per toast, kept across renders, so Vue does not
    // detach and re-attach every toast element on each render.
    const refs = new Map<string, (el: unknown) => void>()
    const refFor = (id: string) => {
      let fn = refs.get(id)
      if (!fn) {
        fn = (el) => controller.onToastElement(id, el instanceof HTMLElement ? el : null)
        refs.set(id, fn)
      }
      return fn
    }

    // While in the page: from the mount (or an activation under
    // `<KeepAlive>`) to the unmount (or a deactivation), so a kept Toaster
    // leaves no host, hotkey or name claim behind.
    whileActive(() => {
      // Lets the store warn about toasts sent to a name no Toaster shows.
      const stopAttach = watch(
        [current, ownName],
        ([target, name], _previous, onCleanup) => onCleanup(attachToaster(target, name)),
        { immediate: true, flush: 'sync' }
      )
      if (!host) return stopAttach
      document.body.append(host)
      const dispose = controller.mount()
      mounted.value = true
      return () => {
        stopAttach()
        dispose()
        host.remove()
      }
    })
    // The controller lays out, observes and announces what was rendered.
    onUpdated(() => {
      for (const id of refs.keys()) {
        if (!state.value.toasts.some((toast) => toast.id === id)) refs.delete(id)
      }
      controller.update()
    })

    const typeClass = (toast: VisibleToast) =>
      own(styles.typeClasses, toast.type) ?? styles.typeClasses.default

    const content = (toast: VisibleToast): VNodeChild => {
      const classes = props.classes ?? {}
      const helpers: ToastRenderHelpers = {
        dismiss: () => api.dismiss(toast.id, 'dismiss'),
        runAction: (index, event) => api.runAction(toast.id, index, event),
      }
      const TypeComponent = props.components ? own(props.components, toast.type) : undefined
      if (TypeComponent) return h(TypeComponent, { toast, ...helpers })
      if (slots.toast) return slots.toast({ toast, helpers })

      const typeName = typeLabel(toast.type, labels.value.types)
      const countLabel = labels.value.count
      const count =
        countLabel === undefined
          ? translate.value('toast_count', { count: toast.count })
          : formatTranslation(countLabel, { count: toast.count })

      const parts: VNode[] = []
      if (toast.icon !== false) {
        parts.push(
          h(
            'span',
            {
              'aria-hidden': 'true',
              'class': cn(styles.iconClass, typeClass(toast), classes.icon),
            },
            [slots.icon ? slots.icon({ toast }) : typeIcon(toast, props.icons, props.iconResolver)]
          )
        )
      }
      const title: VNodeChild[] = []
      if (typeName) title.push(h('span', { class: styles.srOnlyClass }, `${typeName}: `))
      title.push(toast.title)
      if (toast.count > 1) {
        title.push(
          h(
            'span',
            { 'data-toast-count': '', 'aria-hidden': 'true', 'class': styles.countClass },
            count
          )
        )
      }
      const body: VNode[] = [h('p', { class: cn(styles.titleClass, classes.title) }, title)]
      if (toast.description) {
        body.push(
          h('p', { class: cn(styles.descriptionClass, classes.description) }, toast.description)
        )
      }
      if (toast.progress !== null) {
        body.push(
          h(
            'div',
            {
              'role': 'progressbar',
              'aria-label': toast.title,
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': Math.round(toast.progress * 100),
              'data-toast-progressbar': '',
              'class': styles.progressBarClass,
            },
            [
              h('div', {
                class: cn(styles.progressBarFillClass, typeClass(toast)),
                style: { width: `${toast.progress * 100}%` },
              }),
            ]
          )
        )
      }
      if (toast.actions.length > 0) {
        body.push(
          h(
            'div',
            { class: cn(styles.actionsClass, classes.actions) },
            toast.actions.map((action, index) =>
              h(ActionControl, {
                key: index,
                action,
                index,
                // A locked toast (its notification runs an action in the
                // panel) shows every action disabled, with none busy.
                pending: toast.pendingAction ?? (toast.locked ? -1 : null),
                attributes: { 'data-toast-action': '' },
                className: cn(
                  index === 0 ? styles.primaryActionClass : styles.secondaryActionClass,
                  classes.action
                ),
                spinner: h(Icon, {
                  name: 'spinner',
                  context: 'toast',
                  icons: props.icons,
                  resolver: props.iconResolver,
                  className: styles.actionSpinnerClass,
                }),
                onClick: (event: MouseEvent) => helpers.runAction(index, event),
              })
            )
          )
        )
      }
      parts.push(h('div', { class: styles.contentClass }, body))
      if (toast.dismissible) {
        parts.push(
          h(
            'button',
            {
              'type': 'button',
              'aria-label': dismissLabel(labels.value.dismiss, toast),
              'class': cn(styles.dismissClass, classes.dismiss),
              'onClick': helpers.dismiss,
            },
            [
              h(Icon, {
                name: 'dismiss',
                context: 'toast',
                icons: props.icons,
                resolver: props.iconResolver,
                className: styles.dismissIconClass,
              }),
            ]
          )
        )
      }
      return parts
    }

    return () => {
      if (!host || !mounted.value) return null
      const classes = props.classes ?? {}
      const groups = toastsByPosition(
        state.value.toasts.filter((toast) => toast.toaster === ownName.value),
        props.position
      )
      return h(Teleport, { to: host }, [
        h(
          'section',
          mergeProps(attrs, {
            'aria-label': regionLabel(labels.value.region, props.hotkey, translate.value),
            'tabindex': -1,
            'class': styles.toasterClass,
            'data-toaster': props.name || '',
          }),
          [
            ...groups.map(([listPosition, items]) =>
              h(
                'ol',
                {
                  'key': listPosition,
                  'role': 'list',
                  'data-toast-list': '',
                  'data-position': listPosition,
                  'class': styles.listClass,
                },
                items.map((toast) =>
                  h(
                    'li',
                    {
                      'key': toast.id,
                      'ref': refFor(toast.id),
                      'data-toast-id': toast.id,
                      'data-type': toast.type,
                      'data-state': toast.state,
                      'data-dismissible': String(toast.dismissible),
                      'aria-busy': toast.type === 'loading' ? 'true' : undefined,
                      'tabindex': 0,
                      'class': cn(styles.toastClass, classes.toast),
                    },
                    [
                      h(
                        'div',
                        { 'data-toast-body': '', 'class': styles.bodyClass },
                        content(toast) as VNode[]
                      ),
                      props.progress && toast.duration !== null
                        ? h('div', {
                            'data-toast-progress': '',
                            'aria-hidden': 'true',
                            'class': cn(styles.progressClass, typeClass(toast), classes.progress),
                          })
                        : undefined,
                    ].filter((child) => child !== undefined)
                  )
                )
              )
            ),
            h('div', {
              'key': 'polite',
              'data-toaster-live': 'polite',
              'role': 'status',
              'aria-live': 'polite',
              'aria-atomic': 'true',
              'class': styles.srOnlyClass,
            }),
            h('div', {
              'key': 'assertive',
              'data-toaster-live': 'assertive',
              'aria-live': 'assertive',
              'aria-atomic': 'true',
              'class': styles.srOnlyClass,
            }),
          ]
        ),
      ])
    }
  },
})
