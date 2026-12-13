// Adapted from inertiaui/notifications (react/src/NotificationItem.tsx), MIT, © Protone Media B.V.
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'

import type { InboxItem } from '../../wire.js'
import { isImageUrl } from '../../url_rule.js'
import { isSnoozed, type InboxFilter } from '../core/inbox_reducers.js'
import { itemHref } from '../core/inbox_store.js'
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
import { createBusyTimer } from '../ui/busy_timer.js'
import * as styles from '../ui/classes.js'
import type { InboxClasses } from '../ui/classes.js'
import { sharedActionsOf } from '../core/bound_actions.js'
import { inertInbox } from '../core/inert/inbox.js'
import { inbox as startInbox } from '../parts/inbox.js'
import { rootProps, useMergedRef, type RootAttributes } from './root_props.js'
import { useClientBindings, useClientPart } from './use_part.js'
import { InboxSnapshotContext, useLabels, useLocale } from './notifications_provider.js'
import {
  ActionControl,
  Icon,
  customIconNode,
  type IconValue,
  type ReactIconResolver,
} from './parts.js'
import { Tooltip } from './tooltip.js'

export interface NotificationItemProps extends RootAttributes<HTMLDivElement, 'onSelect'> {
  item: InboxItem
  /**
   * The current time in milliseconds, for the relative time. The item has no
   * timer: keep this current, or "Just now" stays.
   */
  now: number
  /** The locale of the times (`Intl`); the browser's by default. */
  locale?: string
  /**
   * The action names the item shows controls for: `read`, `unread`,
   * `snooze`, `unsnooze`, `mute`, `unmute`, `archive`, `unarchive`,
   * `delete`. Defaults to what the server allows.
   */
  allowedActions?: readonly string[]
  /** The filter of the list the item shows in. In the Snoozed list the snooze button unsnoozes at once. */
  filter?: InboxFilter
  /** The snooze times to offer, in place of the built-in ones. Keep it stable: the item is memoized. */
  snooze?: (now: Date) => SnoozeOption[]
  /** Whether the item has a selection checkbox. */
  selectable?: boolean
  /** Whether the checkbox is checked. */
  selected?: boolean
  /**
   * Called when the user checks or unchecks the item, so one callback can
   * serve a whole list. Keep it stable: the item is memoized.
   */
  onSelect?: (selected: boolean, item: InboxItem) => void
  /**
   * Called on a click on the item before it opens (marks it read and visits
   * its url). Call `event.preventDefault()` to handle the click instead.
   * Keep it stable.
   */
  onItemClick?: (event: MouseEvent<HTMLElement>, item: InboxItem) => void
  /**
   * Called on a click on one of the item's actions before it runs. Call
   * `event.preventDefault()` to handle it instead. Not called while an
   * action of the item runs. Keep it stable.
   */
  onAction?: (event: MouseEvent, item: InboxItem, index: number) => void
  /** Texts of the item, in place of the `inbox_*` translations. Keep the object stable. */
  labels?: InboxItemLabels
  /** Class names added to the parts of the item. Keep the object stable. */
  classes?: InboxClasses
  /**
   * Icons by name: for an item's `icon`, or replacing a built-in one
   * (`notification`, `read`, `snooze`, `mute`, `archive`, `delete`,
   * `result`, `spinner`...). Keep the object stable.
   */
  icons?: Readonly<Record<string, IconValue>>
  /** Resolves the icons that `icons` does not have, in place of the global `setIconResolver()`. */
  iconResolver?: ReactIconResolver | null
}

/** What a click inside the item that is not the title (a control, an action, the checkbox) leaves alone. */
const INTERACTIVE = 'a, button, input, label, select, textarea, [role="button"]'

const subscribeNothing = () => () => {}

/**
 * `false` on the server and while hydrating, `true` right after. Texts that
 * depend on the browser's time zone are keyed by it: hydration keeps the
 * server's text, and only a new node shows the browser's.
 */
function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  )
}

export { BUSY_DELAY_MS } from '../ui/busy_timer.js'

const NO_CLASSES: InboxClasses = {}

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

const CLOSED_MENU: SnoozeMenuState = { options: null, updated: false }

/** The snooze times from `now`: the app's (`snooze` prop), else the built-in ones. */
const snoozeTimes = (
  snooze: ((now: Date) => SnoozeOption[]) | undefined,
  labels: InboxItemLabels | undefined,
  now: Date
): SnoozeOption[] => (snooze ? snooze(now) : snoozeOptions(labels, now))

/** An avatar of an actor: its image when it is a safe one, else its initials. */
function ActorAvatar({ name, avatar }: { name: string | null; avatar: string | null }) {
  return avatar && isImageUrl(avatar) ? (
    <img src={avatar} alt="" className={styles.mediaImageClass} />
  ) : (
    <>{name ? initials(name) : null}</>
  )
}

/**
 * One notification: avatar or icon, title (a link when it has a safe url),
 * body, image, actors, time, actions, and the read, snooze, mute, archive
 * and delete controls the server allows. Render it inside a focusable list
 * item (`ItemGroup` does).
 *
 * Memoized: it renders again only when a prop or its own running action
 * changes.
 */
export const NotificationItem = memo(function NotificationItemComponent({
  item,
  now,
  locale: localeProp,
  allowedActions,
  filter,
  snooze,
  selectable = false,
  selected = false,
  onSelect,
  onItemClick,
  onAction,
  labels: labelsProp,
  classes = NO_CLASSES,
  icons,
  iconResolver,
  ref,
  ...attributes
}: NotificationItemProps) {
  const inbox = useClientPart('inbox', 'NotificationItem', inertInbox, startInbox)
  const bindings = useClientBindings()
  const labels = useLabels(labelsProp, ITEM_LABEL_KEYS)
  const locale = useLocale(localeProp)
  const actions = sharedActionsOf(inbox, bindings)
  const id = item.id
  // Only this item's running action, so an item re-renders when its own changes.
  const pending = useSyncExternalStore(
    inbox.store.subscribe,
    () => inbox.store.getSnapshot().pendingActions[id],
    () => inbox.store.getServerSnapshot().pendingActions[id]
  )
  // The provider's snapshot on the server and while hydrating, so hydration matches.
  const serverShared = useContext(InboxSnapshotContext)?.shared
  const allowedByServer = useSyncExternalStore(
    inbox.store.subscribe,
    () => inbox.store.getSnapshot().allowedActions,
    () => (serverShared ?? inbox.store.getServerSnapshot()).allowedActions
  )
  const allowed = allowedActions ?? allowedByServer
  const controls = itemControls(item, allowed, { filter, now: new Date(now) })
  const running = pending ?? null
  const root = useRef<HTMLDivElement>(null)
  const rootRef = useMergedRef(ref, root)

  // The snooze times, counted from when they opened. They close when
  // snoozing is no longer offered, when focus leaves the item, and when
  // another item opens its own.
  const [menuState, setMenuState] = useState<SnoozeMenuState>(CLOSED_MENU)
  const options = menuState.options
  const updated = menuState.updated
  const optionsId = useId()
  const optionsElement = useRef<HTMLDivElement>(null)
  // What the menu reads at a click: the latest render's.
  const latestMenu = useRef({ snooze, labels, actions, item })
  useLayoutEffect(() => {
    latestMenu.current = { snooze, labels, actions, item }
  })
  const [menu] = useState(() =>
    createSnoozeMenu({
      times: (at) => snoozeTimes(latestMenu.current.snooze, latestMenu.current.labels, at),
      optionAttribute: 'inboxSnoozeOption',
      button: () => root.current?.querySelector<HTMLElement>('[data-inbox-snooze]') ?? null,
      fallback: () => root.current?.closest<HTMLElement>('[data-inbox-item]') ?? null,
      onState: setMenuState,
      onChoose: (until) => {
        const current = latestMenu.current
        void runItemControl(current.actions, 'snooze', current.item, until)
      },
    })
  )
  // Close the times on commit, not while rendering (React may discard that).
  const offered = controls.snooze === 'snooze'
  useLayoutEffect(() => {
    if (!offered && menu.state().options) menu.close()
  }, [offered, options, menu])
  useEffect(() => menu.afterRender(optionsElement.current), [menu, options])
  useEffect(() => () => menu.dispose(), [menu])
  const toggleSnooze = () => {
    if (controls.snooze === 'unsnooze') {
      void runItemControl(actions, 'unsnooze', id)
    } else {
      menu.toggle()
    }
  }
  const chooseSnooze = (option: SnoozeOption) => menu.choose(option)
  // Escape closes the times and refocuses the button, but not the panel around.
  const onOptionsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (menu.onKeyDown(event.nativeEvent)) event.stopPropagation()
  }
  const onItemBlur = (event: FocusEvent<HTMLDivElement>) =>
    menu.onFocusOut(event.nativeEvent, event.currentTarget)
  // A change of the item waiting for the server.
  const inFlight = useSyncExternalStore(
    inbox.store.subscribe,
    () => inbox.store.getSnapshot().pendingChanges[id],
    () => undefined
  )
  // Marked busy only after BUSY_DELAY_MS. Tracked in an effect: no timer on the server.
  const [, setLate] = useState(0)
  const [busyTimer] = useState(() => createBusyTimer(() => setLate((n) => n + 1)))
  useEffect(() => busyTimer.track(inFlight), [busyTimer, inFlight])
  useEffect(() => () => busyTimer.dispose(), [busyTimer])
  const busy = busyTimer.busy(inFlight)
  const hydrated = useHydrated()
  // Until hydrated, zone-dependent times use the provider's `timeZone`, if any.
  const providedZone = useContext(InboxSnapshotContext)?.timeZone
  const zone = hydrated ? undefined : providedZone
  const busyControl = busy && inFlight !== undefined ? CONTROL_OF[inFlight] : undefined
  // "Snoozed until" in place of the relative time, while snoozing is offered.
  const snoozedUntil =
    item.snoozedUntil !== null && allowed.includes('snooze') && isSnoozed(item, new Date(now))
      ? item.snoozedUntil
      : null
  const actors = actorsText(labels, item)
  const stacked = actors === undefined ? [] : stackedActors(item)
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
      onItemClick?.(event, item)
      actions.open(item, event.nativeEvent)
    },
    [actions, item, onItemClick]
  )

  const control = (
    name: ItemControl,
    attribute: string,
    icon: string,
    shortcut: string | undefined,
    extra: { onClick?: () => void; expanded?: boolean; controls?: string } = {}
  ) => {
    const text = controlLabel(labels, name, item)
    return (
      <Tooltip text={text} shortcut={shortcut}>
        <button
          type="button"
          {...{ [attribute]: '' }}
          aria-keyshortcuts={shortcut}
          aria-label={itemLabel(labels, 'itemControl', { action: text, title: item.title })}
          aria-expanded={extra.expanded}
          aria-controls={extra.controls}
          aria-busy={busyControl === attribute || undefined}
          className={cn(styles.controlClass, classes.control)}
          onClick={extra.onClick ?? (() => void runItemControl(actions, name, item))}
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

  // An avatar, else the item's icon, else the actor's initials, else the bell (a megaphone for an
  // announcement).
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
        name={item.announcement === true ? 'announcement' : 'notification'}
        context="inbox"
        icons={icons}
        resolver={iconResolver}
        className={styles.mediaIconClass}
      />
    )
  }

  const Leading = selectable ? 'label' : 'span'
  const showsControls =
    controls.read !== null ||
    controls.snooze !== null ||
    controls.mute !== null ||
    controls.archive !== null ||
    controls.delete

  return (
    // The click handler is for pointer users: keyboard users have the title link or Enter.
    <div
      {...rootProps(attributes, {
        // Marks the built-in item, which `ItemGroup`'s custom click handling skips.
        'data-inbox-builtin': '',
        'data-read': String(!unread),
        'data-archived': String(item.archivedAt !== null),
        'data-selected': selectable ? String(selected) : undefined,
        'ref': rootRef,
        'aria-busy': busy || undefined,
        'className': cn(styles.itemClass, classes.item),
        'onClick': onClick,
        'onBlur': onItemBlur,
      })}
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
          {item.announcement === true && (
            <span data-inbox-announcement-label="" className={styles.srOnlyClass}>
              {itemLabel(labels, 'announcement')}:{' '}
            </span>
          )}
          {href === undefined ? (
            <span data-inbox-title="">{item.title}</span>
          ) : (
            <a
              data-inbox-link=""
              data-inbox-title=""
              href={href}
              className={styles.linkClass}
              // A middle click opens a new tab like ctrl-click; both mark the item read.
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
        {actors !== undefined && (
          <p data-inbox-actors="" className={cn(styles.itemActorsClass, classes.actors)}>
            <span aria-hidden="true" className={styles.actorStackClass}>
              {stacked.map((actor, index) => (
                <span
                  key={index}
                  style={{ zIndex: stacked.length - index }}
                  className={styles.stackedAvatarClass}
                >
                  <ActorAvatar name={actor.name} avatar={actor.avatar} />
                </span>
              ))}
            </span>
            {actors}
          </p>
        )}
        {snoozedUntil !== null ? (
          <p
            data-inbox-snoozed-until=""
            // The server's time zone and clock may differ from the browser's.
            suppressHydrationWarning
            className={cn(styles.snoozedUntilClass, classes.time)}
          >
            <Icon
              name="snooze"
              context="inbox"
              icons={icons}
              resolver={iconResolver}
              className={styles.noteIconClass}
            />
            <span key={hydrated ? 'browser' : 'server'} suppressHydrationWarning>
              {itemLabel(labels, 'snoozedUntil', {
                time: snoozeTime(snoozedUntil, now, locale, zone),
              })}
            </span>
          </p>
        ) : (
          <time
            // Re-created once hydrated: React keeps hydrated attributes, so the title would keep
            // the server's zone.
            key={hydrated ? 'browser' : 'server'}
            dateTime={item.createdAt}
            title={absoluteTime(item.createdAt, locale, zone)}
            // The server's clock, time zone and locale may differ from the browser's.
            suppressHydrationWarning
            className={cn(styles.timeClass, classes.time)}
          >
            {relativeTime(item.createdAt, now, locale, itemLabel(labels, 'justNow'), zone)}
          </time>
        )}
        {controls.mute === 'unmute' && (
          <p data-inbox-muted="" className={cn(styles.mutedClass, classes.time)}>
            <Icon
              name="mute"
              context="inbox"
              icons={icons}
              resolver={iconResolver}
              className={styles.noteIconClass}
            />
            {itemLabel(labels, 'muted')}
          </p>
        )}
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
                    // While an action runs, every click is swallowed.
                    if (running !== null) {
                      event.preventDefault()
                      return
                    }
                    onAction?.(event, item, index)
                    if (event.defaultPrevented) return
                    // Synchronously, within the click: a later new tab would be
                    // blocked as a popup. Modified clicks on links are left to the browser.
                    void actions.runItemAction(item, index, event)
                  }}
                />
              ))}
            </div>
          )
        )}
        {options && (
          <div
            id={optionsId}
            ref={optionsElement}
            role="group"
            aria-label={itemLabel(labels, 'snoozeUntil')}
            data-inbox-snooze-options=""
            className={styles.itemActionsClass}
            onKeyDown={onOptionsKeyDown}
            // WebKit focuses no button on click, so focus would leave the item
            // on mousedown and close the times before one is chosen.
            onMouseDown={(event) => event.preventDefault()}
          >
            <span aria-live="polite" data-inbox-snooze-status="" className={styles.srOnlyClass}>
              {updated ? itemLabel(labels, 'snoozeTimesUpdated') : ''}
            </span>
            {options.map((option) => (
              <button
                key={option.key}
                type="button"
                data-inbox-snooze-option={option.key}
                className={cn(styles.itemSecondaryActionClass, classes.action)}
                onClick={() => chooseSnooze(option)}
              >
                {option.label}{' '}
                <span suppressHydrationWarning className={styles.snoozeTimeClass}>
                  {snoozeTime(option.until, now, locale)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {showsControls && (
        <div data-inbox-controls="" className={styles.controlsClass}>
          {controls.read !== null &&
            control(controls.read, 'data-inbox-toggle-read', unread ? 'read' : 'unread', 'U')}
          {controls.snooze !== null &&
            control(controls.snooze, 'data-inbox-snooze', controls.snooze, 'H', {
              onClick: toggleSnooze,
              expanded: controls.snooze === 'snooze' ? options !== null : undefined,
              controls: controls.snooze === 'snooze' && options ? optionsId : undefined,
            })}
          {controls.mute !== null &&
            control(controls.mute, 'data-inbox-mute', controls.mute, undefined)}
          {controls.archive !== null &&
            control(controls.archive, 'data-inbox-toggle-archive', controls.archive, 'E')}
          {controls.delete && control('delete', 'data-inbox-delete', 'delete', undefined)}
        </div>
      )}
    </div>
  )
})
