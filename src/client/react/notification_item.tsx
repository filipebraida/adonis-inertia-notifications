// Adapted from inertiaui/notifications (react/src/NotificationItem.tsx), MIT, © Protone Media B.V.
// The snooze button and its times, the "Snoozed until" line, the mute
// button and its note, and the stacked actors follow the reference's
// NotificationItem.tsx (lines 80-106, 166-193, 246-310).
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
import * as styles from '../ui/classes.js'
import type { InboxClasses } from '../ui/classes.js'
import { sharedActionsOf } from '../core/bound_actions.js'
import { resolveClientStores, type ClientStores } from '../core/client_stores.js'
import { InboxSnapshotContext, useLabels, useLocale } from './notifications_provider.js'
import {
  ActionControl,
  Icon,
  customIconNode,
  type IconValue,
  type ReactIconResolver,
} from './parts.js'
import { Tooltip } from './tooltip.js'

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
  /**
   * The snooze times to offer, from the current time, in place of the
   * built-in ones (`snoozeOptions`). Keep it stable: the item is memoized.
   */
  snooze?: (now: Date) => SnoozeOption[]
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
   * (`notification`, `read`, `unread`, `snooze`, `unsnooze`, `mute`,
   * `unmute`, `archive`, `unarchive`, `delete`, `result`, `spinner`). Keep
   * the object stable.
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
 * server's text (`suppressHydrationWarning` does not patch it), and only a
 * new node shows the browser's at once instead of at the text's next change.
 */
function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  )
}

/**
 * How long a change of an item waits for the server before the row (and the
 * control pressed) shows it is busy: a fast answer marks nothing, so the
 * busy look does not flicker on every click.
 */
export const BUSY_DELAY_MS = 300

/** The client's stores, held like the hooks hold them. */
function useStores(): ClientStores {
  const held = useRef<ClientStores | null>(null)
  return (held.current = resolveClientStores(held.current))
}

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
 * One notification: its avatar or icon, title (a link when it has a safe
 * url), body, image, its actors, its time (or until when it is snoozed),
 * its actions or the result of the one that ran, and the read, snooze,
 * mute, archive and delete controls the server allows. The snooze button
 * opens the snooze times in the item itself. Render it inside a focusable
 * list item (`ItemGroup` does).
 *
 * Memoized: an item renders again only when one of its props changed (or
 * its own running action), so a list re-renders just the rows that did.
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
  // On the server and while hydrating, the provider's (the page's prop), so
  // the controls and the snooze line render there too and hydration matches.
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

  // The snooze times while they show in the item, counted from when they
  // opened (`createSnoozeMenu`). They close once snoozing is no longer what
  // the button offers (the item got snoozed elsewhere, the app turned
  // snoozing off), when focus leaves the item, and when another item opens
  // its own.
  const [menuState, setMenuState] = useState<SnoozeMenuState>(CLOSED_MENU)
  const options = menuState.options
  const updated = menuState.updated
  const optionsId = useId()
  const optionsElement = useRef<HTMLDivElement>(null)
  // What the menu reads at a click: the latest committed render's.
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
  // Snoozing no longer offered closes the times: on commit, before paint
  // (never while rendering, which React may throw away).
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
  // Escape closes the times and gives the focus back to the button; it
  // stops there, so the panel (and a modal around it) stays open.
  const onOptionsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (menu.onKeyDown(event.nativeEvent)) event.stopPropagation()
  }
  const onItemBlur = (event: FocusEvent<HTMLDivElement>) =>
    menu.onFocusOut(event.nativeEvent, event.currentTarget)
  // A change of the item waiting for the server (a slow request, its re-read).
  const inFlight = useSyncExternalStore(
    inbox.store.subscribe,
    () => inbox.store.getSnapshot().pendingChanges[id],
    () => undefined
  )
  // Marked busy only once the change waited BUSY_DELAY_MS, and no longer
  // the moment it settles. The timer runs in an effect: none on the server.
  // The change that waited that long: another one that follows it waits
  // again, even with no render in between where nothing was in flight.
  const [lateFor, setLateFor] = useState<string | undefined>(undefined)
  if (lateFor !== undefined && lateFor !== inFlight) setLateFor(undefined)
  useEffect(() => {
    if (inFlight === undefined) return undefined
    const timer = setTimeout(() => setLateFor(inFlight), BUSY_DELAY_MS)
    return () => clearTimeout(timer)
  }, [inFlight])
  const busy = inFlight !== undefined && lateFor === inFlight
  const hydrated = useHydrated()
  // Until hydrated, the times that depend on a zone are in the provider's
  // `timeZone` when it names one (the user's, known to the server), as the
  // paused line: the server's own zone would show another hour until then.
  const providedZone = useContext(InboxSnapshotContext)?.timeZone
  const zone = hydrated ? undefined : providedZone
  const busyControl = busy ? CONTROL_OF[inFlight] : undefined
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
      onItemClick?.(item, event)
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

  // An avatar first, then the item's own icon, then the actor's initials,
  // then the bell (the megaphone for an announcement).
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
    // The click handler is a convenience for pointer users: keyboard users
    // reach the title link, or the list's Enter shortcut.
    <div
      // Marks the built-in item, which handles its own clicks: the list's
      // handling of custom items (`ItemGroup`) leaves it alone.
      data-inbox-builtin=""
      data-read={String(!unread)}
      data-archived={String(item.archivedAt !== null)}
      data-selected={selectable ? String(selected) : undefined}
      ref={root}
      aria-busy={busy || undefined}
      className={cn(styles.itemClass, classes.item)}
      onClick={onClick}
      onBlur={onItemBlur}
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
            // The time zone and the clock of the server may differ from the browser's.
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
            // Rendered again once hydrated: React keeps an attribute that
            // hydrated as it was, so the title would stay in the server's
            // zone for the whole mount.
            key={hydrated ? 'browser' : 'server'}
            dateTime={item.createdAt}
            title={absoluteTime(item.createdAt, locale, zone)}
            // The server's clock, time zone and locale may differ from the browser's.
            suppressHydrationWarning
            className={cn(styles.timeClass, classes.time)}
          >
            {relativeTime(item.createdAt, now, locale, itemLabel(labels, 'justNow'))}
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
        {options && (
          <div
            id={optionsId}
            ref={optionsElement}
            role="group"
            aria-label={itemLabel(labels, 'snoozeUntil')}
            data-inbox-snooze-options=""
            className={styles.itemActionsClass}
            onKeyDown={onOptionsKeyDown}
            // The focus stays where it is, as in a menu: WebKit focuses no
            // button on a click, so the focus would leave the item at the
            // mousedown and the times close before the click chose one.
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
