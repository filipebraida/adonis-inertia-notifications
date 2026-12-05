// Adapted from inertiaui/notifications (vue/src/NotificationItem.vue, react/src/NotificationItem.tsx), MIT, © Protone Media B.V.
// The twin of `react/notification_item.tsx`: the same markup, classes,
// names and keys over the same core (`ui/inbox_item.ts`, `ui/snooze_menu.ts`,
// `ui/busy_timer.ts`); the hours carry `data-allow-mismatch`, as the
// reference's NotificationItem.vue does.
import {
  computed,
  defineComponent,
  h,
  onMounted,
  onUpdated,
  ref,
  shallowRef,
  useId,
  watch,
  type PropType,
  type VNode,
  type VNodeChild,
} from 'vue'

import type { InboxItem } from '../../wire.js'
import { isImageUrl } from '../../url_rule.js'
import { isSnoozed, type InboxFilter } from '../core/inbox_reducers.js'
import { itemHref } from '../core/inbox_store.js'
import { createBusyTimer } from '../ui/busy_timer.js'
import * as styles from '../ui/classes.js'
import type { InboxClasses } from '../ui/classes.js'
import { cn } from '../ui/cn.js'
import {
  absoluteTime,
  actorsText,
  controlLabel,
  initials,
  ITEM_LABEL_KEYS,
  itemControls,
  itemLabel,
  relativeTime,
  runItemControl,
  snoozeOptions,
  snoozeTime,
  stackedActors,
  type InboxItemLabels,
  type ItemControl,
  type SnoozeOption,
} from '../ui/inbox_item.js'
import { createSnoozeMenu, type SnoozeMenuState } from '../ui/snooze_menu.js'
import {
  ActionControl,
  Icon,
  customIconNode,
  type IconValue,
  type VueIconResolver,
} from './parts.js'
import { startsFromServer, useInboxSnapshot, useLabels, useLocale } from './provider.js'
import { Tooltip } from './tooltip.js'
import { useSharedState } from './use_notifications.js'
import { useClient, whileActive } from './use_store.js'

export interface NotificationItemProps {
  item: InboxItem
  /**
   * The current time in milliseconds, for the relative time. The list that
   * renders the items owns one clock for all of them (an item starts no
   * timer); keep it current, or "Just now" stays.
   */
  now: number
  /** The locale of the times (`Intl`); the provider's, else the browser's. */
  locale?: string
  /**
   * The server's action names that the item shows controls for: `read`,
   * `unread`, `snooze`, `unsnooze`, `mute`, `unmute`, `archive`,
   * `unarchive`, `delete`. Defaults to `allowedActions` of the inbox state,
   * which is what the server allows.
   */
  allowedActions?: readonly string[]
  /**
   * The filter of the list the item shows in. In the Snoozed list the
   * snooze button takes the item out of its snooze at once.
   */
  filter?: InboxFilter
  /** The snooze times to offer, from the current time, in place of the built-in ones (`snoozeOptions`). */
  snooze?: (now: Date) => SnoozeOption[]
  /** Whether the item has a selection checkbox. */
  selectable?: boolean
  /** Whether the checkbox is checked: the parent's state (`select` asks to change it). */
  selected?: boolean
  /** Texts of the item, in place of the `inbox_*` translations. */
  labels?: InboxItemLabels
  /** Class names added to the parts of the item. */
  classes?: InboxClasses
  /**
   * Icons by name: for an item's `icon`, or replacing a built-in one
   * (`notification`, `read`, `unread`, `snooze`, `unsnooze`, `mute`,
   * `unmute`, `archive`, `unarchive`, `delete`, `result`, `spinner`): Vue
   * components (they receive the built-in icon's `class`) or VNodes.
   */
  icons?: Readonly<Record<string, IconValue>>
  /** Resolves the icons that `icons` does not have, in place of the global `setIconResolver()`. */
  iconResolver?: VueIconResolver | null
  /**
   * The listener of the `select` event (`@select`), as `h()` takes it:
   * the user checked or unchecked the item.
   */
  onSelect?: (selected: boolean, item: InboxItem) => void
  /**
   * The listener of the `item-click` event (`@item-click`): a click on the
   * item (its title link included), before it opens (`open(item, event)`:
   * marks it read and visits its url). `event.preventDefault()` (or
   * `@item-click.prevent`) handles the click instead, before any `await`.
   */
  onItemClick?: (event: MouseEvent, item: InboxItem) => void
  /**
   * The listener of the `action` event (`@action`): a click on one of the
   * item's actions (or a middle click on a link action), before it runs
   * (`runItemAction`). `event.preventDefault()` (or `@action.prevent`)
   * handles it instead, before any `await`. Not fired while an action of the
   * item runs (the click is swallowed).
   */
  onAction?: (event: MouseEvent, item: InboxItem, index: number) => void
}

/** What a click inside the item that is not the title (a control, an action, the checkbox) leaves alone. */
const INTERACTIVE = 'a, button, input, label, select, textarea, [role="button"]'

/** The control a change in flight was asked from, by the change's name. */
const CONTROL_OF: Readonly<Record<string, string>> = {
  read: 'data-inbox-toggle-read',
  unread: 'data-inbox-toggle-read',
  snooze: 'data-inbox-snooze',
  unsnooze: 'data-inbox-snooze',
  mute: 'data-inbox-mute',
  unmute: 'data-inbox-mute',
  archive: 'data-inbox-toggle-archive',
  unarchive: 'data-inbox-toggle-archive',
  delete: 'data-inbox-delete',
}

const NO_CLASSES: InboxClasses = {}

/** An avatar of an actor: its image when it is a safe one, else its initials. */
const actorAvatar = (name: string | null, avatar: string | null): VNodeChild =>
  avatar && isImageUrl(avatar)
    ? h('img', { src: avatar, alt: '', class: styles.mediaImageClass })
    : name
      ? initials(name)
      : null

/** The runtime props of the item, which `ItemGroup` declares too. */
export const itemPropsOptions = {
  now: { type: Number, required: true },
  locale: { type: String, default: undefined },
  allowedActions: { type: Array as PropType<readonly string[]>, default: undefined },
  filter: { type: String as PropType<InboxFilter>, default: undefined },
  snooze: { type: Function as PropType<(now: Date) => SnoozeOption[]>, default: undefined },
  selectable: { type: Boolean, default: false },
  labels: { type: Object as PropType<InboxItemLabels>, default: undefined },
  classes: { type: Object as PropType<InboxClasses>, default: undefined },
  icons: { type: Object as PropType<Readonly<Record<string, IconValue>>>, default: undefined },
  iconResolver: { type: Function as PropType<VueIconResolver | null>, default: undefined },
} as const

/**
 * One notification: its avatar or icon, title (a link when it has a safe
 * url), body, image, its actors, its time (or until when it is snoozed),
 * its actions or the result of the one that ran, and the read, snooze,
 * mute, archive and delete controls the server allows. The snooze button
 * opens the snooze times in the item itself. Render it inside a focusable
 * list item (`ItemGroup` does). Events: `select(selected, item)`,
 * `item-click(event, item)` and `action(event, item, index)`. The last two
 * pass the click first, as a native event does, so `@item-click.prevent`
 * works as well as `event.preventDefault()` in the listener; either must
 * happen before the listener's first `await` (the item reads
 * `defaultPrevented` as soon as the listener returns).
 */
export const NotificationItem = defineComponent({
  name: 'NotificationItem',
  props: {
    item: { type: Object as PropType<InboxItem>, required: true },
    ...itemPropsOptions,
    selected: { type: Boolean, default: false },
  },
  emits: {
    select: (_selected: boolean, _item: InboxItem) => true,
    itemClick: (_event: MouseEvent, _item: InboxItem) => true,
    action: (_event: MouseEvent, _item: InboxItem, _index: number) => true,
  },
  setup(props, { emit }) {
    const client = useClient()
    // Its own texts, then the provider's, then the global translations.
    const labels = useLabels(() => props.labels, ITEM_LABEL_KEYS)
    const locale = useLocale(() => props.locale)
    // The shared state; on the server and while hydrating the provider's (the
    // page's prop), so the controls and the snooze line render there too.
    const shared = useSharedState(client.stores)
    // Each a computed: the item renders again only when its own value changes.
    const pending = computed(() => shared.value.pendingActions[props.item.id] ?? null)
    const allowedByServer = computed(() => shared.value.allowedActions)
    const inFlight = computed(() => shared.value.pendingChanges[props.item.id])
    const snapshot = useInboxSnapshot()
    // `false` on the server and while hydrating, `true` once mounted (at
    // once for an item mounted later in the browser). Texts that depend on
    // the browser's time zone are keyed by it: hydration keeps the server's.
    const hydrated = ref(!startsFromServer())
    const root = ref<HTMLElement | null>(null)
    const optionsElement = ref<HTMLElement | null>(null)
    const optionsId = useId()

    const allowed = () => props.allowedActions ?? allowedByServer.value
    const controlsNow = () =>
      itemControls(props.item, allowed(), { filter: props.filter, now: new Date(props.now) })

    // The snooze times while they show in the item, counted from when they
    // opened (`createSnoozeMenu`). They close once snoozing is no longer what
    // the button offers, when focus leaves the item, and when another item
    // opens its own.
    const menuState = shallowRef<SnoozeMenuState>({ options: null, updated: false })
    const menu = createSnoozeMenu({
      times: (at) => (props.snooze ? props.snooze(at) : snoozeOptions(labels.value, at)),
      optionAttribute: 'inboxSnoozeOption',
      button: () => root.value?.querySelector<HTMLElement>('[data-inbox-snooze]') ?? null,
      fallback: () => root.value?.closest<HTMLElement>('[data-inbox-item]') ?? null,
      onState: (state) => (menuState.value = state),
      onChoose: (until) => void runItemControl(client.shared, 'snooze', props.item, until),
    })
    menuState.value = menu.state()
    // Snoozing no longer offered closes the times, before the render.
    const offered = computed(() => controlsNow().snooze === 'snooze')
    watch([offered, () => menuState.value.options], ([isOffered]) => {
      if (!isOffered && menu.state().options) menu.close()
    })

    // Marked busy only once the change waited BUSY_DELAY_MS, and no longer
    // the moment it settles. Tracked once mounted: no timer on the server.
    const late = ref(0)
    const busyTimer = createBusyTimer(() => late.value++)

    onMounted(() => {
      hydrated.value = true
      menu.afterRender(optionsElement.value)
    })
    onUpdated(() => menu.afterRender(optionsElement.value))
    // While in the page: a `<KeepAlive>` deactivation stops the busy timer
    // and closes the times (the page's one open set), as an unmount does.
    whileActive(() => {
      const stopBusy = watch(inFlight, (change) => busyTimer.track(change), {
        immediate: true,
        flush: 'sync',
      })
      return () => {
        stopBusy()
        busyTimer.dispose()
        menu.close()
        menu.dispose()
      }
    })

    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null
      const control = target?.closest(INTERACTIVE)
      // The title link is the item; any other control does its own thing.
      if (control && !control.hasAttribute('data-inbox-link')) return
      // Without a link, a click that ends a text selection is not an open.
      if (!control && window.getSelection()?.isCollapsed === false) return
      emit('itemClick', event, props.item)
      client.shared.open(props.item, event)
    }

    const toggleSnooze = (snooze: 'snooze' | 'unsnooze') => {
      if (snooze === 'unsnooze') void runItemControl(client.shared, 'unsnooze', props.item.id)
      else menu.toggle()
    }

    return () => {
      void late.value
      const item = props.item
      const classes = props.classes ?? NO_CLASSES
      const icons = props.icons
      const resolver = props.iconResolver
      const now = props.now
      const controls = controlsNow()
      const running = pending.value
      const change = inFlight.value
      const busy = busyTimer.busy(change)
      const busyControl = busy && change !== undefined ? CONTROL_OF[change] : undefined
      // Until hydrated, the times that depend on a zone are in the provider's
      // `timeZone` when it names one (the user's, known to the server).
      const zone = hydrated.value ? undefined : snapshot?.timeZone
      const options = menuState.value.options
      const updated = menuState.value.updated
      const snoozedUntil =
        item.snoozedUntil !== null && allowed().includes('snooze') && isSnoozed(item, new Date(now))
          ? item.snoozedUntil
          : null
      const actors = actorsText(labels.value, item)
      const stacked = actors === undefined ? [] : stackedActors(item)
      const unread = item.readAt === null
      const href = itemHref(item)
      const icon = (name: string, className: string) =>
        h(Icon, { name, context: 'inbox', icons, resolver, className })

      const control = (
        name: ItemControl,
        attribute: string,
        iconName: string,
        shortcut: string | undefined,
        extra: { onClick?: () => void; expanded?: boolean; controls?: string } = {}
      ) => {
        const text = controlLabel(labels.value, name, item)
        return h(Tooltip, { text, shortcut }, () =>
          h(
            'button',
            {
              'type': 'button',
              [attribute]: '',
              'aria-keyshortcuts': shortcut,
              'aria-label': itemLabel(labels.value, 'itemControl', {
                action: text,
                title: item.title,
              }),
              'aria-expanded': extra.expanded === undefined ? undefined : String(extra.expanded),
              'aria-controls': extra.controls,
              'aria-busy': busyControl === attribute ? 'true' : undefined,
              'class': cn(styles.controlClass, classes.control),
              'onClick': extra.onClick ?? (() => void runItemControl(client.shared, name, item)),
            },
            [icon(iconName, styles.controlIconClass)]
          )
        )
      }

      // An avatar first, then the item's own icon, then the actor's initials,
      // then the bell (the megaphone for an announcement).
      let media: VNodeChild
      const custom = item.icon
        ? customIconNode(item.icon, 'inbox', icons, resolver, styles.mediaIconClass)
        : undefined
      if (item.actor?.avatar && isImageUrl(item.actor.avatar)) {
        media = h('img', { src: item.actor.avatar, alt: '', class: styles.mediaImageClass })
      } else if (custom !== undefined) {
        media = custom
      } else if (item.actor?.name) {
        media = initials(item.actor.name)
      } else {
        media = icon(
          item.announcement === true ? 'announcement' : 'notification',
          styles.mediaIconClass
        )
      }

      const leading: VNode[] = [
        h(
          'span',
          {
            'aria-hidden': 'true',
            'data-inbox-media': '',
            'class': cn(styles.mediaClass, classes.media),
          },
          [media]
        ),
      ]
      if (props.selectable) {
        leading.push(
          h('span', { class: styles.checkboxOverlayClass }, [
            h('input', {
              'type': 'checkbox',
              'data-inbox-select': '',
              'aria-keyshortcuts': 'X',
              'checked': props.selected,
              'aria-label': itemLabel(labels.value, 'select', { title: item.title }),
              'class': styles.checkboxClass,
              'onChange': (event: Event) => {
                const box = event.target as HTMLInputElement
                emit('select', box.checked, props.item)
                // Controlled: the box shows `selected` until the parent changes it.
                box.checked = props.selected
              },
            }),
          ])
        )
      }
      if (unread) {
        leading.push(
          h('span', {
            'aria-hidden': 'true',
            'data-inbox-unread-dot': '',
            'class': styles.unreadDotClass,
          })
        )
      }

      const titleParts: VNodeChild[] = []
      if (unread) {
        titleParts.push(
          h('span', { class: styles.srOnlyClass }, `${itemLabel(labels.value, 'unreadState')}: `)
        )
      }
      if (item.announcement === true) {
        titleParts.push(
          h(
            'span',
            { 'data-inbox-announcement-label': '', 'class': styles.srOnlyClass },
            `${itemLabel(labels.value, 'announcement')}: `
          )
        )
      }
      titleParts.push(
        href === undefined
          ? h('span', { 'data-inbox-title': '' }, item.title)
          : h(
              'a',
              {
                'data-inbox-link': '',
                'data-inbox-title': '',
                href,
                'class': styles.linkClass,
                // A middle click opens the link in a new tab, as a ctrl-click
                // does; both mark the item read (`open` leaves them to the browser).
                'onAuxclick': (event: MouseEvent) => {
                  if (event.button === 1) client.shared.open(props.item, event)
                },
              },
              item.title
            )
      )

      const content: VNodeChild[] = [
        h('p', { class: cn(styles.itemTitleClass, classes.title) }, titleParts),
      ]
      if (item.body)
        content.push(h('p', { class: cn(styles.itemBodyClass, classes.body) }, item.body))
      if (item.image && isImageUrl(item.image)) {
        content.push(h('img', { src: item.image, alt: '', class: styles.itemImageClass }))
      }
      if (actors !== undefined) {
        content.push(
          h('p', { 'data-inbox-actors': '', 'class': cn(styles.itemActorsClass, classes.actors) }, [
            h(
              'span',
              { 'aria-hidden': 'true', 'class': styles.actorStackClass },
              stacked.map((actor, index) =>
                h(
                  'span',
                  {
                    key: index,
                    style: { zIndex: stacked.length - index },
                    class: styles.stackedAvatarClass,
                  },
                  [actorAvatar(actor.name, actor.avatar)]
                )
              )
            ),
            actors,
          ])
        )
      }
      const key = hydrated.value ? 'browser' : 'server'
      if (snoozedUntil !== null) {
        content.push(
          h(
            'p',
            { 'data-inbox-snoozed-until': '', 'class': cn(styles.snoozedUntilClass, classes.time) },
            [
              icon('snooze', styles.noteIconClass),
              // A new node once hydrated; the server's zone and clock may differ.
              h(
                'span',
                { key, 'data-allow-mismatch': 'text' },
                itemLabel(labels.value, 'snoozedUntil', {
                  time: snoozeTime(snoozedUntil, now, locale.value, zone),
                })
              ),
            ]
          )
        )
      } else {
        content.push(
          h(
            'time',
            {
              // Rendered again once hydrated: Vue keeps an attribute that
              // hydrated as it was, so the title would stay in the server's zone.
              key,
              'dateTime': item.createdAt,
              'title': absoluteTime(item.createdAt, locale.value, zone),
              // The server's clock, time zone and locale may differ from the browser's.
              'data-allow-mismatch': 'text,attribute',
              'class': cn(styles.timeClass, classes.time),
            },
            relativeTime(item.createdAt, now, locale.value, itemLabel(labels.value, 'justNow'))
          )
        )
      }
      if (controls.mute === 'unmute') {
        content.push(
          h('p', { 'data-inbox-muted': '', 'class': cn(styles.mutedClass, classes.time) }, [
            icon('mute', styles.noteIconClass),
            itemLabel(labels.value, 'muted'),
          ])
        )
      }
      if (item.result !== null) {
        content.push(
          h('p', { 'data-inbox-result': '', 'class': cn(styles.itemResultClass, classes.result) }, [
            icon('result', styles.resultIconClass),
            item.result.message ?? itemLabel(labels.value, 'resultDone'),
          ])
        )
      } else if (item.actions.length > 0) {
        content.push(
          h(
            'div',
            { class: styles.itemActionsClass },
            item.actions.map((action, index) =>
              h(ActionControl, {
                key: index,
                action,
                index,
                pending: running,
                attributes: { 'data-inbox-action': String(index) },
                className: cn(
                  index === 0 ? styles.itemPrimaryActionClass : styles.itemSecondaryActionClass,
                  classes.action
                ),
                spinner: icon('spinner', styles.actionSpinnerClass),
                onClick: (event: MouseEvent) => {
                  // While an action runs, every click is swallowed, before
                  // the app's listener hears of it.
                  if (pending.value !== null) {
                    event.preventDefault()
                    return
                  }
                  emit('action', event, props.item, index)
                  if (event.defaultPrevented) return
                  // Synchronously, within the click: a new tab opened later
                  // would be blocked as a popup.
                  void client.shared.runItemAction(props.item, index, event)
                },
              })
            )
          )
        )
      }
      if (options) {
        content.push(
          h(
            'div',
            {
              'id': optionsId,
              'ref': optionsElement,
              'role': 'group',
              'aria-label': itemLabel(labels.value, 'snoozeUntil'),
              'data-inbox-snooze-options': '',
              'class': styles.itemActionsClass,
              // Escape closes the times and gives the focus back to the
              // button; it stops there, so the panel stays open.
              'onKeydown': (event: KeyboardEvent) => menu.onKeyDown(event),
              // The focus stays where it is, as in a menu (WebKit focuses no
              // button on a click: the times would close before the click).
              'onMousedown': (event: MouseEvent) => event.preventDefault(),
            },
            [
              h(
                'span',
                {
                  'aria-live': 'polite',
                  'data-inbox-snooze-status': '',
                  'class': styles.srOnlyClass,
                },
                updated ? itemLabel(labels.value, 'snoozeTimesUpdated') : ''
              ),
              ...options.map((option) =>
                h(
                  'button',
                  {
                    'key': option.key,
                    'type': 'button',
                    'data-inbox-snooze-option': option.key,
                    'class': cn(styles.itemSecondaryActionClass, classes.action),
                    'onClick': () => menu.choose(option),
                  },
                  [
                    option.label,
                    ' ',
                    h(
                      'span',
                      { class: styles.snoozeTimeClass },
                      snoozeTime(option.until, now, locale.value)
                    ),
                  ]
                )
              ),
            ]
          )
        )
      }

      const showsControls =
        controls.read !== null ||
        controls.snooze !== null ||
        controls.mute !== null ||
        controls.archive !== null ||
        controls.delete
      const controlButtons: VNode[] = []
      if (controls.read !== null) {
        controlButtons.push(
          control(controls.read, 'data-inbox-toggle-read', unread ? 'read' : 'unread', 'U')
        )
      }
      if (controls.snooze !== null) {
        const snooze = controls.snooze
        controlButtons.push(
          control(snooze, 'data-inbox-snooze', snooze, 'H', {
            onClick: () => toggleSnooze(snooze),
            expanded: snooze === 'snooze' ? options !== null : undefined,
            controls: snooze === 'snooze' && options ? optionsId : undefined,
          })
        )
      }
      if (controls.mute !== null) {
        controlButtons.push(control(controls.mute, 'data-inbox-mute', controls.mute, undefined))
      }
      if (controls.archive !== null) {
        controlButtons.push(
          control(controls.archive, 'data-inbox-toggle-archive', controls.archive, 'E')
        )
      }
      if (controls.delete)
        controlButtons.push(control('delete', 'data-inbox-delete', 'delete', undefined))

      const children: VNode[] = [
        h(
          props.selectable ? 'label' : 'span',
          { class: cn(styles.leadingClass, props.selectable && styles.selectableLeadingClass) },
          leading
        ),
        h('div', { class: styles.itemContentClass }, content),
      ]
      if (showsControls) {
        children.push(
          h('div', { 'data-inbox-controls': '', 'class': styles.controlsClass }, controlButtons)
        )
      }

      // The click handler is a convenience for pointer users: keyboard users
      // reach the title link, or the list's Enter shortcut.
      return h(
        'div',
        {
          // Marks the built-in item, which handles its own clicks: the list's
          // handling of custom items (`ItemGroup`) leaves it alone.
          'data-inbox-builtin': '',
          'data-read': String(!unread),
          'data-archived': String(item.archivedAt !== null),
          'data-selected': props.selectable ? String(props.selected) : undefined,
          'ref': root,
          'aria-busy': busy ? 'true' : undefined,
          'class': cn(styles.itemClass, classes.item),
          'onClick': onClick,
          // `focusout`, not `blur`: it bubbles from the item's buttons.
          'onFocusout': (event: FocusEvent) =>
            menu.onFocusOut(event, event.currentTarget as Element),
        },
        children
      )
    }
  },
})
