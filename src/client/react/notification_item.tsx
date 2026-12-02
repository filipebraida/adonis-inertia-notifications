// Adapted from inertiaui/notifications (react/src/NotificationItem.tsx), MIT, © Protone Media B.V.
import {
  memo,
  useCallback,
  useRef,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from 'react'

import type { InboxItem } from '../../wire.js'
import { isImageUrl } from '../../url_rule.js'
import { itemHref } from '../core/inbox_store.js'
import { cn } from '../ui/cn.js'
import {
  absoluteTime,
  controlLabel,
  initials,
  ITEM_LABEL_KEYS,
  itemControls,
  itemLabel,
  relativeTime,
  runItemControl,
  type InboxItemLabels,
  type ItemControl,
} from '../ui/inbox_item.js'
import * as styles from './classes.js'
import type { InboxClasses } from './classes.js'
import { resolveClientStores, type ClientStores } from './client.js'
import { useLabels, useLocale } from './notifications_provider.js'
import {
  ActionControl,
  Icon,
  customIconNode,
  type IconValue,
  type ReactIconResolver,
} from './parts.js'
import { Tooltip } from './tooltip.js'
import { sharedActionsOf } from './use_notifications.js'

export interface NotificationItemProps {
  item: InboxItem
  /**
   * The current time in milliseconds, for the relative time. The list that
   * renders the items owns one clock for all of them (an item starts no
   * timer); keep it current, or "Just now" stays.
   */
  now: number
  /** The locale of the times (`Intl`); the browser's by default. */
  locale?: string
  /**
   * The server's action names that the item shows controls for: `read`,
   * `unread`, `archive`, `unarchive`, `delete`. Defaults to `allowedActions`
   * of the inbox state, which is what the server allows.
   */
  allowedActions?: readonly string[]
  /** Whether the item has a selection checkbox. */
  selectable?: boolean
  /** Whether the checkbox is checked. */
  selected?: boolean
  /**
   * Called when the user checks or unchecks the item, with the item, so one
   * callback serves a whole list. Keep it stable (`useCallback`): the item
   * is memoized and a new function renders it again.
   */
  onSelect?: (selected: boolean, item: InboxItem) => void
  /**
   * Called on a click on the item (its title link included) before it opens
   * (`open(item, event)`: marks it read and visits its url). Call
   * `event.preventDefault()` to handle the click instead. Keep it stable.
   */
  onItemClick?: (item: InboxItem, event: MouseEvent<HTMLElement>) => void
  /**
   * Called on a click on one of the item's actions (or a middle click on a
   * link action) before it runs (`runItemAction`). Call `event.preventDefault()` to handle it instead.
   * Not called while an action of the item runs (the click is swallowed).
   * Keep it stable.
   */
  onAction?: (item: InboxItem, index: number, event: MouseEvent) => void
  /** Texts of the item, in place of the `inbox_*` translations. Keep the object stable (module constant or `useMemo`). */
  labels?: InboxItemLabels
  /** Class names added to the parts of the item. Keep the object stable. */
  classes?: InboxClasses
  /**
   * Icons by name: for an item's `icon`, or replacing a built-in one
   * (`notification`, `read`, `unread`, `archive`, `unarchive`, `delete`,
   * `result`, `spinner`). Keep the object stable.
   */
  icons?: Readonly<Record<string, IconValue>>
  /** Resolves the icons that `icons` does not have, in place of the global `setIconResolver()`. */
  iconResolver?: ReactIconResolver | null
}

/** What a click inside the item that is not the title (a control, an action, the checkbox) leaves alone. */
const INTERACTIVE = 'a, button, input, label, select, textarea, [role="button"]'

/** The client's stores, held like the hooks hold them. */
function useStores(): ClientStores {
  const held = useRef<ClientStores | null>(null)
  return (held.current = resolveClientStores(held.current))
}

const NO_CLASSES: InboxClasses = {}

/**
 * One notification: its avatar or icon, title (a link when it has a safe
 * url), body, image and time, its actions or the result of the one that
 * ran, and the read, archive and delete controls the server allows. Render
 * it inside a focusable list item (`ItemGroup` does).
 *
 * Memoized: an item renders again only when one of its props changed (or
 * its own running action), so a list re-renders just the rows that did.
 */
export const NotificationItem = memo(function NotificationItemComponent({
  item,
  now,
  locale: localeProp,
  allowedActions,
  selectable = false,
  selected = false,
  onSelect,
  onItemClick,
  onAction,
  labels: labelsProp,
  classes = NO_CLASSES,
  icons,
  iconResolver,
}: NotificationItemProps) {
  const stores = useStores()
  // Its own texts, then the provider's, then the global translations.
  const labels = useLabels(labelsProp, ITEM_LABEL_KEYS)
  const locale = useLocale(localeProp)
  const { inbox } = stores
  const actions = sharedActionsOf(stores)
  const id = item.id
  // Only this item's running action, so an item re-renders when its own changes.
  const pending = useSyncExternalStore(
    inbox.store.subscribe,
    () => inbox.store.getSnapshot().pendingActions[id],
    () => inbox.store.getServerSnapshot().pendingActions[id]
  )
  const allowedByServer = useSyncExternalStore(
    inbox.store.subscribe,
    () => inbox.store.getSnapshot().allowedActions,
    () => inbox.store.getServerSnapshot().allowedActions
  )
  const controls = itemControls(item, allowedActions ?? allowedByServer, { now: new Date(now) })
  const running = pending ?? null
  const unread = item.readAt === null
  const href = itemHref(item)

  const onClick = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const target = event.target instanceof Element ? event.target : null
      const control = target?.closest(INTERACTIVE)
      // The title link is the item; any other control does its own thing.
      if (control && !control.hasAttribute('data-inbox-link')) return
      // Without a link, a click that ends a text selection is not an open.
      if (!control && window.getSelection()?.isCollapsed === false) return
      onItemClick?.(item, event)
      actions.open(item, event.nativeEvent)
    },
    [actions, item, onItemClick]
  )

  const control = (
    name: ItemControl,
    attribute: string,
    icon: string,
    shortcut: string | undefined
  ) => {
    const text = controlLabel(labels, name)
    return (
      <Tooltip text={text} shortcut={shortcut}>
        <button
          type="button"
          {...{ [attribute]: '' }}
          aria-keyshortcuts={shortcut}
          aria-label={itemLabel(labels, 'itemControl', { action: text, title: item.title })}
          className={cn(styles.controlClass, classes.control)}
          onClick={() => void runItemControl(actions, name, id)}
        >
          <Icon
            name={icon}
            context="inbox"
            icons={icons}
            resolver={iconResolver}
            className={styles.controlIconClass}
          />
        </button>
      </Tooltip>
    )
  }

  // An avatar first, then the item's own icon, then the actor's initials,
  // then the bell.
  let media: ReactNode
  const custom = item.icon
    ? customIconNode(item.icon, 'inbox', icons, iconResolver, styles.mediaIconClass)
    : undefined
  if (item.actor?.avatar && isImageUrl(item.actor.avatar)) {
    media = <img src={item.actor.avatar} alt="" className={styles.mediaImageClass} />
  } else if (custom !== undefined) {
    media = custom
  } else if (item.actor?.name) {
    media = initials(item.actor.name)
  } else {
    media = (
      <Icon
        name="notification"
        context="inbox"
        icons={icons}
        resolver={iconResolver}
        className={styles.mediaIconClass}
      />
    )
  }

  const Leading = selectable ? 'label' : 'span'
  const showsControls = controls.read !== null || controls.archive !== null || controls.delete

  return (
    // The click handler is a convenience for pointer users: keyboard users
    // reach the title link, or the list's Enter shortcut.
    <div
      // Marks the built-in item, which handles its own clicks: the list's
      // handling of custom items (`ItemGroup`) leaves it alone.
      data-inbox-builtin=""
      data-read={String(!unread)}
      data-archived={String(item.archivedAt !== null)}
      data-selected={selectable ? String(selected) : undefined}
      className={cn(styles.itemClass, classes.item)}
      onClick={onClick}
    >
      <Leading className={cn(styles.leadingClass, selectable && styles.selectableLeadingClass)}>
        <span
          aria-hidden="true"
          data-inbox-media=""
          className={cn(styles.mediaClass, classes.media)}
        >
          {media}
        </span>
        {selectable && (
          <span className={styles.checkboxOverlayClass}>
            <input
              type="checkbox"
              data-inbox-select=""
              aria-keyshortcuts="X"
              checked={selected}
              aria-label={itemLabel(labels, 'select', { title: item.title })}
              className={styles.checkboxClass}
              onChange={(event) => onSelect?.(event.target.checked, item)}
            />
          </span>
        )}
        {unread && (
          <span aria-hidden="true" data-inbox-unread-dot="" className={styles.unreadDotClass} />
        )}
      </Leading>
      <div className={styles.itemContentClass}>
        <p className={cn(styles.itemTitleClass, classes.title)}>
          {unread && (
            <span className={styles.srOnlyClass}>{itemLabel(labels, 'unreadState')}: </span>
          )}
          {href === undefined ? (
            <span data-inbox-title="">{item.title}</span>
          ) : (
            <a
              data-inbox-link=""
              data-inbox-title=""
              href={href}
              className={styles.linkClass}
              // A middle click opens the link in a new tab, as a ctrl-click
              // does; both mark the item read (`open` leaves them to the browser).
              onAuxClick={(event) => {
                if (event.button === 1) actions.open(item, event.nativeEvent)
              }}
            >
              {item.title}
            </a>
          )}
        </p>
        {item.body && <p className={cn(styles.itemBodyClass, classes.body)}>{item.body}</p>}
        {item.image && isImageUrl(item.image) && (
          <img src={item.image} alt="" className={styles.itemImageClass} />
        )}
        <time
          dateTime={item.createdAt}
          title={absoluteTime(item.createdAt, locale)}
          // The server's clock, time zone and locale may differ from the browser's.
          suppressHydrationWarning
          className={cn(styles.timeClass, classes.time)}
        >
          {relativeTime(item.createdAt, now, locale, itemLabel(labels, 'justNow'))}
        </time>
        {item.result !== null ? (
          <p data-inbox-result="" className={cn(styles.itemResultClass, classes.result)}>
            <Icon
              name="result"
              context="inbox"
              icons={icons}
              resolver={iconResolver}
              className={styles.resultIconClass}
            />
            {item.result.message ?? itemLabel(labels, 'resultDone')}
          </p>
        ) : (
          item.actions.length > 0 && (
            <div className={styles.itemActionsClass}>
              {item.actions.map((action, index) => (
                <ActionControl
                  key={index}
                  action={action}
                  index={index}
                  pending={running}
                  attributes={{ 'data-inbox-action': String(index) }}
                  className={cn(
                    index === 0 ? styles.itemPrimaryActionClass : styles.itemSecondaryActionClass,
                    classes.action
                  )}
                  spinner={
                    <Icon
                      name="spinner"
                      context="inbox"
                      icons={icons}
                      resolver={iconResolver}
                      className={styles.actionSpinnerClass}
                    />
                  }
                  onClick={(event) => {
                    // While an action runs, every click is swallowed, before
                    // the app's handler hears of it.
                    if (running !== null) {
                      event.preventDefault()
                      return
                    }
                    onAction?.(item, index, event)
                    if (event.defaultPrevented) return
                    // Synchronously, within the click: a new tab opened
                    // later would be blocked as a popup. A modified or
                    // middle click on a link is left to the browser and only
                    // marks the item read (and completes it).
                    void actions.runItemAction(item, index, event)
                  }}
                />
              ))}
            </div>
          )
        )}
      </div>
      {showsControls && (
        <div data-inbox-controls="" className={styles.controlsClass}>
          {controls.read !== null &&
            control(controls.read, 'data-inbox-toggle-read', unread ? 'read' : 'unread', 'U')}
          {controls.archive !== null &&
            control(controls.archive, 'data-inbox-toggle-archive', controls.archive, 'E')}
          {controls.delete && control('delete', 'data-inbox-delete', 'delete', undefined)}
        </div>
      )}
    </div>
  )
})
