// Adapted from inertiaui/notifications (vue/src/NotificationCenter.vue,
// react/src/NotificationCenter.tsx), MIT, © Protone Media B.V.
// The twin of `react/notification_center.tsx` over the same core; slots replace the render props,
// `v-model:open` replaces `open` and `onOpenChange`, and the `item-click` and `action` events
// replace `onItemClick` and `onAction`.
import {
  defineComponent,
  h,
  onMounted,
  ref,
  shallowRef,
  useId,
  watch,
  type PropType,
  type SlotsType,
  type VNode,
  type VNodeChild,
} from 'vue'

import type { InboxCounts, InboxItem } from '../../wire.js'
import { inertCounts } from '../core/inert/counts.js'
import { badgeText } from '../ui/badge_text.js'
import { BELL_LABEL_KEYS, bellKind, bellLabel } from '../ui/bell.js'
import * as styles from '../ui/classes.js'
import type { NotificationCenterClasses } from '../ui/classes.js'
import { cn } from '../ui/cn.js'
import { supportsPopover } from '../ui/dom.js'
import type { InboxHeaderLabels, InboxTabProps, SelectionBarLabels } from '../ui/inbox_header.js'
import type { InboxItemLabels, SnoozeOption } from '../ui/inbox_item.js'
import type { InboxListLabels, Placement } from '../ui/notification_center.js'
import type { InboxHeaderRenderProps } from './inbox_header.js'
import type { InboxListEmptyProps, InboxListErrorProps } from './inbox_list.js'
import type { ItemSlotProps } from './item_group.js'
import type { CenterKeys, NotificationCenterPanel } from './notification_center_panel.js'
import { Icon, type IconValue, type VueIconResolver } from './parts.js'
import { startsFromServer, useLabels, useLocale } from './provided.js'
import { useSharedState } from './use_counts.js'
import { useClient } from './use_store.js'

export type {
  InboxListEmptyProps as NotificationCenterEmptyProps,
  InboxListErrorProps as NotificationCenterErrorProps,
} from './inbox_list.js'

/** The view a panel reads unless told otherwise: its own list, paged apart from a list page's. */
const DEFAULT_CENTER_VIEW = 'center'

/**
 * Texts of the notification center, in place of the `inbox_*` translations. `{count}` and
 * `{title}` are replaced.
 */
export interface NotificationCenterLabels
  extends InboxItemLabels, InboxHeaderLabels, SelectionBarLabels, InboxListLabels {
  /** The bell's accessible name without new notifications (`inbox_bell`). */
  bell?: InboxListLabels['empty']
  /** With new ones (`inbox_bell_new`); `{count}` is the count as the badge shows it. */
  bellNew?: InboxListLabels['empty']
  /** While notifications are paused (`inbox_bell_paused`); `{label}` is the name above. */
  bellPaused?: InboxListLabels['empty']
}

/** What the `trigger` slot receives: the content of the bell button. */
export interface NotificationCenterTriggerProps {
  open: boolean
  /** The count the badge shows, as chosen with the `count` prop. */
  count: number
  counts: InboxCounts
}

/** What the `badge` slot receives. It renders only while the count is above zero (and `badge` is not `none`). */
export interface NotificationCenterBadgeProps {
  count: number
  /** The count as the built-in badge shows it, such as "99+". */
  text: string
}

/**
 * What the `header` slot receives: everything the header row needs, plus `close()`. Only that row
 * is replaced; the tabs and chips stay below it. Give your heading `:id="titleId"`: it names the
 * panel and its tab list.
 */
export interface NotificationCenterHeaderProps extends InboxHeaderRenderProps {
  close(): void
}

/** What the `footer` slot receives: the bottom of the panel. */
export interface NotificationCenterFooterProps {
  href: string | undefined
  close(): void
}

export interface NotificationCenterProps {
  /**
   * The view the panel reads (list, tab, pages, held arrivals, seen tracking). Defaults to
   * `center`. Two bells on the same view share all of it; give each its own view when they must
   * not follow each other (e.g. a mobile and a desktop header).
   */
  'view'?: string
  /** The url of the page with every notification: the panel's footer links to it. */
  'href'?: string
  /** What the bell shows when there are notifications: the number, a dot, or nothing. Defaults to `count`. */
  'badge'?: 'count' | 'dot' | 'none'
  /** What the badge counts: those not seen yet (the default), or every unread one. */
  'count'?: 'unseen' | 'unread'
  /** The highest number the badge, the tabs and the chips show; above it, "99+". Defaults to 99. */
  'maxCount'?: number
  /** Show the items with the same `group` key as one, with a toggle for the others. Defaults to true. */
  'group'?: boolean
  /** Where the panel opens next to the bell, such as `bottom-end` (the default). It flips when there is no room. */
  'placement'?: Placement
  /** Opens or closes the panel from elsewhere: `v-model:open` (or a one-way `:open`). */
  'open'?: boolean
  /** Texts, in place of the translations. */
  'labels'?: NotificationCenterLabels
  /** Class names added to the parts. */
  'classes'?: NotificationCenterClasses
  /** Icons by name: for the items' `icon`, or replacing a built-in one (`bell`, `empty`, `spinner`…): Vue components or VNodes. */
  'icons'?: Readonly<Record<string, IconValue>>
  /** Resolves the icons that `icons` does not have, in place of the global `setIconResolver()`. */
  'iconResolver'?: VueIconResolver | null
  /** The locale of the relative times and the numbers; the provider's, else the browser's. */
  'locale'?: string
  /**
   * The snooze times the items and the selection bar offer, in place of the built-in ones
   * (`snoozeOptions`).
   */
  'snooze'?: (now: Date) => SnoozeOption[]
  /** The listener of `update:open` (`v-model:open`), as `h()` takes it: the panel opened or closed. */
  'onUpdate:open'?: (open: boolean) => void
  /**
   * Listener of `item-click`: a click on an item, before it opens. `event.preventDefault()` keeps
   * it from opening, before any `await`.
   */
  'onItemClick'?: (event: MouseEvent, item: InboxItem) => void
  /**
   * Listener of `action`: a click on an item's action, before it runs. `event.preventDefault()`
   * keeps it from running, before any `await`.
   */
  'onAction'?: (event: MouseEvent, item: InboxItem, index: number) => void
}

/** The center's slots, in place of React's render props of the same names. */
export interface NotificationCenterSlots {
  /** Replaces the content of the bell button (the icon and the badge). */
  trigger?: (props: NotificationCenterTriggerProps) => VNode[]
  /** Replaces the badge. */
  badge?: (props: NotificationCenterBadgeProps) => VNode[]
  /** Replaces the header row; the tabs and the category chips stay below it. */
  header?: (props: NotificationCenterHeaderProps) => VNode[]
  /** Replaces the content of each tab of the built-in header. */
  tab?: (tab: InboxTabProps) => VNode[]
  /** Replaces the bottom of the panel, which links to `href` by default. */
  footer?: (props: NotificationCenterFooterProps) => VNode[]
  /** Replaces each item's content; `props` are the built-in item's (`h(NotificationItem, props)`). */
  item?: (props: ItemSlotProps) => VNode[]
  /** Replaces the empty text. */
  empty?: (props: InboxListEmptyProps) => VNode[]
  /** Replaces the spinner while the list loads. */
  loading?: () => VNode[]
  /** Replaces the message and the button shown when loading the list, or its next page, failed. */
  error?: (props: InboxListErrorProps) => VNode[]
}

const NO_CLASSES: NotificationCenterClasses = {}

type Panel = typeof NotificationCenterPanel
let loadedPanel: Panel | null = null
let loadingPanel: Promise<Panel> | null = null
let importPanel = () => import('./notification_center_panel.js')

/** Internal: the panel's module, fetched once, when the user reaches for the bell. A failed fetch is tried again next time. */
export function loadPanel(): Promise<Panel> {
  loadingPanel ??= importPanel().then(
    (module) => (loadedPanel = module.NotificationCenterPanel),
    (error: unknown) => {
      loadingPanel = null
      throw error
    }
  )
  return loadingPanel
}

/** Internal, for tests: the next bell fetches the panel again, with `load` in place of the import. */
export function forgetPanel(load?: () => Promise<{ NotificationCenterPanel: Panel }>): void {
  loadedPanel = null
  loadingPanel = null
  importPanel = load ?? (() => import('./notification_center_panel.js'))
}

/**
 * A bell that opens a panel with the user's notifications. The bell counts the unseen ones; an
 * item is seen once it was in view in the panel for a second. The panel (a `popover="auto"` dialog
 * next to the bell, a sheet on narrow screens) has the header, the list (infinite scroll, a "N
 * new" button for arrivals while scrolled), the selection bar and a link to `href`. The bell
 * renders on the server too: inside `<NotificationsProvider>` with the page's count, otherwise as
 * the empty state, with the badge shown once mounted. The panel renders only in the browser, once
 * mounted, teleported into an element that follows the bell into an open modal dialog. Without the
 * Popover API the bell is a link to `href`. An app's `class` and attributes go on the root around
 * the bell.
 */
export const NotificationCenter = defineComponent({
  name: 'NotificationCenter',
  props: {
    view: { type: String, default: DEFAULT_CENTER_VIEW },
    href: { type: String, default: undefined },
    badge: { type: String as PropType<'count' | 'dot' | 'none'>, default: 'count' },
    count: { type: String as PropType<'unseen' | 'unread'>, default: 'unseen' },
    maxCount: { type: Number, default: 99 },
    group: { type: Boolean, default: true },
    placement: { type: String as PropType<Placement>, default: 'bottom-end' },
    open: { type: Boolean, default: undefined },
    labels: { type: Object as PropType<NotificationCenterLabels>, default: undefined },
    classes: { type: Object as PropType<NotificationCenterClasses>, default: undefined },
    icons: { type: Object as PropType<Readonly<Record<string, IconValue>>>, default: undefined },
    iconResolver: { type: Function as PropType<VueIconResolver | null>, default: undefined },
    locale: { type: String, default: undefined },
    snooze: { type: Function as PropType<(now: Date) => SnoozeOption[]>, default: undefined },
  },
  emits: {
    'update:open': (_open: boolean) => true,
    'itemClick': (_event: MouseEvent, _item: InboxItem) => true,
    'action': (_event: MouseEvent, _item: InboxItem, _index: number) => true,
  },
  slots: Object as SlotsType<NotificationCenterSlots>,
  setup(props, { emit, slots }) {
    const client = useClient()
    const shared = useSharedState(client.part('counts', inertCounts, 'NotificationCenter'))

    // The server's and the hydration's render: no panel, and the Popover API
    // taken as there (read once mounted), so both draw the same bell.
    const fromServer = startsFromServer()
    const hydrated = ref(false)
    const popover = ref(fromServer ? true : supportsPopover())

    const id = useId()
    const ids = {
      panel: `${id}-panel`,
      title: `${id}-title`,
      list: `${id}-list`,
      tabs: `${id}-tab`,
    }

    const isOpen = ref(false)
    // The texts: this bell's own, then the provider's, then the global ones.
    const labels = useLabels(() => props.labels, BELL_LABEL_KEYS)
    const locale = useLocale(() => props.locale)

    const trigger = shallowRef<HTMLElement | null>(null)
    // The panel's Escape handling, once it is there.
    const keys: CenterKeys = { handle: null }

    onMounted(() => {
      hydrated.value = true
      popover.value = supportsPopover()
    })

    // The panel loads on the first hover, focus or click of the bell. A click
    // before it is there opens it once it is.
    const panel = shallowRef<Panel | null>(loadedPanel)
    const openOnMount = { current: false }
    const loadPanelNow = () => {
      loadPanel().then(
        (loaded) => (panel.value = loaded),
        () => {
          openOnMount.current = false
        }
      )
    }
    const clickBeforePanel = () => {
      openOnMount.current = true
      loadPanelNow()
    }
    watch([() => props.open, hydrated], ([open, mounted]) => {
      if (open === true && mounted && !panel.value) loadPanelNow()
    })

    const onBellKeydown = (event: KeyboardEvent) => void keys.handle?.(event)
    const toPanel = {
      'onUpdate:open': (next: boolean) => emit('update:open', next),
      'onItemClick': (event: MouseEvent, item: InboxItem) => emit('itemClick', event, item),
      'onAction': (event: MouseEvent, item: InboxItem, index: number) =>
        emit('action', event, item, index),
    }

    return () => {
      const classes = props.classes ?? NO_CLASSES
      const icons = props.icons
      const resolver = props.iconResolver
      const counts = shared.value.counts
      const maxCount = props.maxCount

      const badgeCount = counts[props.count]
      // "Paused" on the first render is the server's (its snapshot judges the
      // pause by the counts' stamp); the live store takes over once mounted.
      const paused = shared.value.pausedUntil !== null
      const bellName = bellLabel(counts, {
        count: props.count,
        max: maxCount,
        locale: locale.value,
        paused,
        labels: {
          bell: labels.value?.bell,
          bellNew: labels.value?.bellNew,
          bellPaused: labels.value?.bellPaused,
        },
      })
      const shownBadge = props.badge !== 'none' && badgeCount > 0
      let bellContent: VNodeChild[]
      if (slots.trigger) {
        bellContent = slots.trigger({ open: isOpen.value, count: badgeCount, counts })
      } else {
        bellContent = [
          h(Icon, {
            name: paused ? 'paused' : 'bell',
            context: 'inbox',
            icons,
            resolver,
            className: styles.bellIconClass,
          }),
        ]
        const text = () => badgeText(badgeCount, maxCount, locale.value)
        if (shownBadge && slots.badge) {
          bellContent.push(...slots.badge({ count: badgeCount, text: text() }))
        } else if (shownBadge && props.badge === 'count') {
          bellContent.push(
            h(
              'span',
              {
                'data-inbox-badge': '',
                'aria-hidden': 'true',
                'class': cn(styles.badgeClass, classes.badge),
              },
              text()
            )
          )
        } else if (shownBadge && props.badge === 'dot') {
          bellContent.push(
            h('span', {
              'data-inbox-badge': '',
              'aria-hidden': 'true',
              'class': cn(styles.badgeDotClass, classes.badge),
            })
          )
        }
      }

      const bellClass = cn(styles.bellClass, classes.bell)
      const pausedMark = paused ? '' : undefined
      const kind = bellKind(popover.value, props.href)
      let bell: VNode
      if (kind === 'button') {
        bell = h(
          'button',
          {
            'ref': trigger,
            'type': 'button',
            // The attribute: Vue would look for a DOM property of that name.
            'popovertarget': ids.panel,
            'aria-haspopup': 'dialog',
            'aria-controls': ids.panel,
            'aria-label': bellName,
            'data-inbox-bell': '',
            'data-inbox-paused': pausedMark,
            'class': bellClass,
            'onKeydown': onBellKeydown,
            'onPointerenter': panel.value ? undefined : loadPanelNow,
            'onFocus': panel.value ? undefined : loadPanelNow,
            'onClick': panel.value ? undefined : clickBeforePanel,
          },
          bellContent
        )
      } else if (kind === 'link') {
        // Without the Popover API the panel cannot open: the bell leads to the full page.
        bell = h(
          'a',
          {
            'href': props.href,
            'aria-label': bellName,
            'data-inbox-bell': '',
            'data-inbox-paused': pausedMark,
            'class': bellClass,
          },
          bellContent
        )
      } else {
        bell = h(
          'button',
          {
            'type': 'button',
            'aria-label': bellName,
            'aria-disabled': 'true',
            'data-inbox-bell': '',
            'data-inbox-paused': pausedMark,
            'class': bellClass,
          },
          bellContent
        )
      }

      const children: VNodeChild[] = [bell]
      if (hydrated.value && popover.value && panel.value) {
        children.push(
          h(panel.value, {
            view: props.view,
            href: props.href,
            maxCount,
            group: props.group,
            placement: props.placement,
            open: props.open,
            labels: props.labels,
            classes: props.classes,
            icons,
            iconResolver: resolver,
            locale: props.locale,
            snooze: props.snooze,
            ids,
            trigger,
            shown: isOpen,
            keys,
            openOnMount,
            appSlots: {
              header: slots.header,
              tab: slots.tab,
              footer: slots.footer,
              item: slots.item,
              empty: slots.empty,
              loading: slots.loading,
              error: slots.error,
            },
            ...toPanel,
          })
        )
      }

      return h('div', { 'data-inbox': '', 'class': styles.centerClass }, children)
    }
  },
})
