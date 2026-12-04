// Adapted from inertiaui/notifications (js/browserAlerts.ts), MIT, © Protone Media B.V.
//
// Where it departs from the reference, on purpose:
// - an elected tab that goes hidden keeps the lock (as the reference) but
//   says so on the cross-tab BroadcastChannel; a visible tab of the app that
//   hears it takes the lock over with `steal`, as a tab that becomes visible
//   does. So a visible tab holds it whenever one exists (the reference keeps
//   it in the hidden tab, which then shows a system notification while
//   another window is in front);
// - at most one sound per `soundInterval`, measured in the tab on the
//   monotonic clock and shared by the tabs of the device through
//   `localStorage` (the reference plays one per arrival);
// - a system notification closes when its item is read, archived, deleted,
//   retracted, snoozed or completed, here or elsewhere, and when the alerts
//   stop; a user switch, or turning the notifications off, drops every
//   click target;
// - one instance per window: a second one that turns something on (a
//   duplicated copy of the package, a hot reload) replaces the first;
// - the system notification's tag is the item's thread (`pushTagOf`), and
//   while the push worker is active it is shown through its registration
//   (decision 6 of Stage 5): it works on Android, and its click goes the
//   way of a push's (the worker asks a window to open the item's link).
import { pushTagOf } from '../../push/tag.js'
import type { InboxItem, InboxPushSettings, RealtimeMessage } from '../../wire.js'
import { badgeText } from '../ui/badge_text.js'
import { trans } from '../ui/translations.js'
import { CROSS_TAB_CHANNEL } from './cross_tab.js'
import {
  onAnnouncementEnd,
  onInboxReset,
  type AnnouncementEnd,
  type InboxApi,
} from './inbox_store.js'

/**
 * What reaches a user who is not looking at the page. Each is off until it
 * is turned on; `configure()` changes them while the page runs, and an
 * option left out keeps its value.
 */
export interface AlertsOptions {
  /** The unread count in the tab's title, "(3) Dashboard" (`inbox_title_count`). */
  titleCount?: boolean
  /** The unread count on the installed app's icon (`navigator.setAppBadge`). */
  appBadge?: boolean
  /**
   * A system notification for each arrival while no tab of the app is
   * visible. Needs the user's permission: ask for it from a click with
   * `requestNotificationPermission()`.
   */
  desktopNotifications?: boolean
  /**
   * A sound for each arrival, also while the tab is visible: `true` plays a
   * built-in chime, a string is the URL of your own audio file.
   */
  sound?: boolean | string
  /** At most one sound per this many ms: a burst plays once. Default 2000; 0 plays each. */
  soundInterval?: number
}

/**
 * The title a system notification shows instead of the item's under the
 * server's `push.preview: 'generic'` (the shared prop's `push`), or `null`.
 * A server from before `preview` gives `null`; one that says `'generic'`
 * without a title gets the English one.
 */
export function genericTitleOf(push: InboxPushSettings | null | undefined): string | null {
  if (push?.preview !== 'generic') return null
  return typeof push.genericTitle === 'string' && push.genericTitle !== ''
    ? push.genericTitle
    : 'New notification'
}

/** The Web Lock the tabs of a browser hold in turn: its holder alerts the user. */
export const ALERTS_LOCK = CROSS_TAB_CHANNEL

/**
 * What an elected tab that goes hidden posts on the cross-tab channel (same
 * name as the lock): a visible tab hearing it takes the election over. It
 * has no `tab` nor `msg`, so the cross-tab relay's reader ignores it.
 */
export const ALERTS_HIDDEN_MESSAGE = { type: 'adonis-inertia-notifications:alerts-hidden' } as const

export const DEFAULT_SOUND_INTERVAL = 2000

/** What the alerts read from the document: the title, the `<head>`, and whether the tab is in front. */
export interface AlertsDocument {
  title: string
  readonly head: Node | null
  readonly visibilityState: DocumentVisibilityState
  addEventListener(type: 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'visibilitychange', listener: () => void): void
}

/** The part of the Web Locks API the election uses. */
export interface AlertsLocks {
  request(
    name: string,
    options: { steal?: boolean; signal?: AbortSignal },
    callback: () => unknown
  ): Promise<unknown>
}

export interface AlertsNavigator {
  locks?: AlertsLocks
  userActivation?: { readonly hasBeenActive: boolean }
  setAppBadge?(count?: number): Promise<void>
  clearAppBadge?(): Promise<void>
}

interface SystemNotification {
  addEventListener(type: 'click' | 'close', listener: () => void): void
  close(): void
  /** Set on one shown through the push worker's registration. */
  readonly tag?: string
}

export interface NotificationConstructor {
  new (title: string, options?: NotificationOptions): SystemNotification
  readonly permission: NotificationPermission
}

interface ChimeContext {
  readonly currentTime: number
  readonly destination: unknown
  readonly state?: string
  resume?(): Promise<void>
  close?(): Promise<void>
  createOscillator(): {
    frequency: { value: number }
    connect(node: unknown): unknown
    start(at: number): void
    stop(at: number): void
  }
  createGain(): {
    gain: {
      setValueAtTime(value: number, at: number): unknown
      exponentialRampToValueAtTime(value: number, at: number): unknown
    }
    connect(node: unknown): unknown
  }
}

interface SoundFile {
  currentTime: number
  play(): Promise<void>
}

/**
 * The browser the alerts run in. Each entry defaults to the global of the
 * same name, read when it is first needed; `null` is "not available". For
 * tests and for a server render, where `document` is missing and the
 * alerts do nothing.
 * @internal
 */
export interface AlertsEnvironment {
  document?: AlertsDocument | null
  navigator?: AlertsNavigator | null
  Notification?: NotificationConstructor | null
  AudioContext?: (new () => ChimeContext) | null
  Audio?: (new (src: string) => SoundFile) | null
  MutationObserver?: typeof MutationObserver | null
  /**
   * The window: brought to the front when a system notification is
   * clicked, and where the one instance of the alerts is marked.
   */
  window?: AlertsWindow | null
  /** Where an elected tab that goes hidden tells the other tabs (`ALERTS_HIDDEN_MESSAGE`). */
  BroadcastChannel?: AlertsChannelConstructor | null
  /** The device's `localStorage`, where the tabs share the sound window. */
  storage?: AlertsStorage | null
  /** The tab's monotonic clock in ms. Defaults to `performance.now()`. */
  now?: () => number
  /** The wall clock in ms, shared by the tabs. Defaults to `Date.now()`. */
  wallNow?: () => number
  /**
   * The push worker's registration while it is active (the push store's):
   * system notifications are shown through it. Without it, or when it
   * resolves `undefined`, they are `new Notification(...)`.
   */
  registration?: () => Promise<AlertsRegistration | undefined>
  /**
   * The generic title of a push while the server's `push.preview` is
   * `'generic'` (the shared prop's `push.genericTitle`), else `null`: a
   * system notification then shows it alone, as the push does, so a locked
   * screen shows nothing of the item. Read at each arrival.
   */
  genericTitle?: () => string | null
}

export interface AlertsWindow {
  focus?(): void
  /** Where the link of a notification shown through the push worker is resolved. */
  location?: { readonly href: string }
}

/** A notification on screen in the push worker's registration. */
interface WorkerNotification {
  readonly tag: string
  readonly data?: unknown
  close(): void
}

/** The parts of the push worker's registration the alerts show through. */
export interface AlertsRegistration {
  showNotification(title: string, options?: NotificationOptions): Promise<void>
  getNotifications(filter?: { tag?: string }): Promise<readonly WorkerNotification[]>
}

export type AlertsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface TabElection {
  /** Whether this tab is the one that alerts the user. */
  elected(): boolean
  /** Leaves the election, so a waiting tab takes over. */
  stop(): void
}

/** The BroadcastChannel constructor the election talks to the other tabs with. */
export type AlertsChannelConstructor = new (name: string) => AlertsChannel

interface AlertsChannel {
  // Typed loosely so the DOM's own BroadcastChannel (a MessageEvent handler) fits.
  onmessage: unknown
  postMessage(data: unknown): void
  close(): void
}

type ChannelListener = ((event: { data: unknown }) => void) | null

/**
 * Elects one tab of the browser with a Web Lock. A tab the user looks at
 * takes the lock over (`steal`), the tab it took it from waits again, and a
 * waiting tab follows once the elected one closes. An elected tab that goes
 * hidden keeps the lock and posts `ALERTS_HIDDEN_MESSAGE` on `Channel`; a
 * visible tab that hears it takes over with `steal`. So the holder is a
 * visible tab whenever one exists, and with every tab hidden the last
 * holder keeps it. Without `Channel`, a hidden holder keeps it until a tab
 * becomes visible (the reference's behaviour). Without Web Locks (a site
 * without HTTPS), the visible tab is elected.
 */
export function electTab(
  name: string,
  page: AlertsDocument,
  locks?: AlertsLocks,
  Channel?: AlertsChannelConstructor
): TabElection {
  if (!locks) {
    return { elected: () => page.visibilityState === 'visible', stop: () => {} }
  }

  let elected = false
  let stopped = false
  // Lets go of the lock this tab holds or waits for.
  let leave: (() => void) | undefined
  let channel: AlertsChannel | undefined
  try {
    channel = typeof Channel === 'function' ? new Channel(name) : undefined
  } catch {
    channel = undefined
  }

  /** Tells the other tabs this holder is hidden: a visible one takes over. */
  const announceHidden = (): void => {
    try {
      channel?.postMessage(ALERTS_HIDDEN_MESSAGE)
    } catch {
      // A closed channel: the reference's behaviour, the holder keeps it.
    }
  }

  const request = (steal: boolean): void => {
    leave?.()
    const controller = new AbortController()
    let release = (): void => {}
    const attempt = (): void => {
      controller.abort()
      release()
      elected = false
    }
    leave = attempt
    locks
      .request(name, steal ? { steal: true } : { signal: controller.signal }, () => {
        // A steal cannot be aborted, so a tab that left meanwhile lets go at once.
        if (leave !== attempt) return undefined
        elected = true
        // Granted while hidden (the page flipped back meanwhile, or every
        // tab is hidden): a visible tab, if any, should hold it instead.
        if (page.visibilityState === 'hidden') announceHidden()
        return new Promise<void>((resolve) => (release = resolve))
      })
      .catch(() => {
        // Another tab took the lock: wait for it again. A tab that left
        // ignores its own abort.
        if (leave === attempt && !stopped) {
          elected = false
          request(false)
        }
      })
  }

  const onVisibilityChange = (): void => {
    if (page.visibilityState === 'visible' && !elected) request(true)
    else if (page.visibilityState === 'hidden' && elected) announceHidden()
  }

  if (channel) {
    channel.onmessage = ((event) => {
      const data = event?.data as { type?: unknown } | null | undefined
      if (data?.type !== ALERTS_HIDDEN_MESSAGE.type) return
      // Only a visible tab takes over; a hidden one would not help.
      if (!stopped && page.visibilityState === 'visible' && !elected) request(true)
    }) satisfies ChannelListener
  }

  page.addEventListener('visibilitychange', onVisibilityChange)
  request(page.visibilityState === 'visible')

  return {
    elected: () => elected,
    stop() {
      stopped = true
      page.removeEventListener('visibilitychange', onVisibilityChange)
      if (channel) {
        channel.onmessage = null
        channel.close()
      }
      leave?.()
      leave = undefined
    },
  }
}

/**
 * Asks the user to allow system notifications and resolves with their
 * choice. Browsers only show the prompt after a gesture, so call it from a
 * click handler, never on load. Without the Notification API (a server
 * render, an insecure origin, some mobile browsers) it resolves `'denied'`.
 */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  const Ctor = (globalThis as { Notification?: typeof Notification }).Notification
  if (typeof Ctor !== 'function' || typeof Ctor.requestPermission !== 'function') return 'denied'
  try {
    // Older Safari takes a callback and returns nothing.
    return await new Promise<NotificationPermission>((resolve, reject) => {
      const answer = Ctor.requestPermission(resolve)
      if (answer) answer.then(resolve, reject)
    })
  } catch {
    return Ctor.permission ?? 'denied'
  }
}

export interface BrowserAlerts {
  /** Turns alerts on or off; an option left out keeps its value. */
  configure(options: AlertsOptions): void
  /** Turns every alert off and lets go of everything: the title, the badge, the lock. */
  destroy(): void
}

/** Throws on a `soundInterval` that is not a number of ms from 0 up. */
export function checkAlertsOptions(options: AlertsOptions | undefined): void {
  const interval = options?.soundInterval
  if (interval === undefined) return
  if (!(interval >= 0) || !Number.isFinite(interval)) {
    throw new RangeError(
      '[adonis-inertia-notifications] alerts.soundInterval must be a number of ms, 0 or more'
    )
  }
}

const NO_ALERTS: BrowserAlerts = { configure: checkAlertsOptions, destroy: () => {} }

function globalOf<T>(name: string): T | undefined {
  return (globalThis as Record<string, unknown>)[name] as T | undefined
}

function pick<T>(given: T | null | undefined, name: string): T | undefined {
  if (given === null) return undefined
  return given ?? globalOf<T>(name)
}

/** Marks the one instance of the alerts on a window (shared by every copy of the package). */
const INSTANCE = Symbol.for('adonis-inertia-notifications.alerts')

/** The `localStorage` key where the tabs of a device keep when a sound last played. */
export const SOUND_KEY = 'adonis-inertia-notifications:sound'

/** Changes after which a system notification has nothing left to say. */
// `complete` reads the item too (InboxManager.complete).
const CLOSING_ACTIONS = new Set(['read', 'archive', 'delete', 'retract', 'snooze', 'complete'])

/**
 * The browser alerts of an inbox: the unread count in the tab's title and
 * on the app's icon, and, in the one tab the election picks, a sound and a
 * system notification for each arrival (`inbox.onArrival`, which never
 * fires for a quiet one: a pause, the throttle, `.quiet()`).
 *
 * Everything starts off. Nothing is attached (no store listener, no
 * observer, no lock, no audio) until an option turns on, and turning it off
 * detaches it again. Without a document (a server render) it does nothing.
 * One instance per window: creating one destroys the one before it.
 */
export function connectBrowserAlerts(
  inbox: InboxApi,
  options: AlertsOptions = {},
  env: AlertsEnvironment = {}
): BrowserAlerts {
  checkAlertsOptions(options)
  const page = pick(env.document, 'document')
  if (!page) return NO_ALERTS
  const win = pick(env.window, 'window') as
    (AlertsWindow & { [INSTANCE]?: BrowserAlerts }) | undefined
  const nav = (): AlertsNavigator | undefined => pick(env.navigator, 'navigator')
  const now =
    env.now ?? (() => globalOf<{ now?: () => number }>('performance')?.now?.() ?? Date.now())
  const wallNow = env.wallNow ?? (() => Date.now())
  const storage = (): AlertsStorage | undefined => {
    try {
      return pick(env.storage, 'localStorage')
    } catch {
      // Reading `localStorage` itself throws where storage is blocked.
      return undefined
    }
  }

  let titleCount = false
  // The page's own title, and the title written last as the browser reads
  // it back. A title that differs from the written one was set by the page
  // (Inertia's <Head>), so it becomes the page's title.
  let pageTitle = ''
  let intended: string | undefined
  let written: string | undefined
  let observer: MutationObserver | undefined
  let appBadge = false
  // The count this tab last put on the app's icon.
  let badge: number | undefined
  let desktopNotifications = false
  let sound: boolean | string = false
  let soundInterval = DEFAULT_SOUND_INTERVAL
  // When this tab last played a sound, on its monotonic clock.
  let lastSound: number | undefined
  let audio: { src: string; file: SoundFile } | undefined
  let chime: ChimeContext | undefined
  let election: TabElection | undefined
  let offStore: (() => void) | undefined
  let offArrival: (() => void) | undefined
  let offReset: (() => void) | undefined
  let offChanges: (() => void) | undefined
  // The system notifications on screen, with their item's id.
  const shown = new Map<SystemNotification, string>()
  /** The end (ms) of each announcement shown, by its id; `null` without one. */
  const announcementEnds = new Map<string, number | null>()
  // Closed by the alerts (the item was read, the user switched): a click
  // that still comes for one does nothing. Dismissed ones are not stale.
  const stale = new WeakSet<SystemNotification>()
  // The tag each constructed notification was shown with.
  const tags = new WeakMap<SystemNotification, string>()
  // Bumped on a user switch and on destroy: a notification shown before
  // opens nothing, even one the browser had already closed (dismissed).
  let generation = 0
  // Whether this instance marked the window (at the first option turned on).
  let claimed = false
  let destroyed = false

  const showTitleCount = (): void => {
    const changed = page.title !== written
    if (changed) pageTitle = page.title
    const { unread } = inbox.store.getSnapshot().counts
    const title =
      titleCount && unread > 0
        ? trans('inbox_title_count', {
            count: badgeText(unread, 99),
            number: unread,
            title: pageTitle,
          })
        : pageTitle
    // Writing the title changes the <head>, which calls this again: only a
    // new title is written, so the observer and this never loop.
    if (changed || title !== intended) {
      intended = title
      if (page.title !== title) page.title = title
      written = page.title
    }
  }

  const toggleTitleCount = (enabled: boolean): void => {
    if (enabled === titleCount) return
    titleCount = enabled
    showTitleCount()
    observer?.disconnect()
    observer = undefined
    // Inertia replaces the <title> element on visits, which drops the count.
    const Observer = pick(env.MutationObserver, 'MutationObserver')
    if (enabled && typeof Observer === 'function' && page.head) {
      observer = new Observer(showTitleCount)
      observer.observe(page.head, { childList: true, subtree: true, characterData: true })
    }
  }

  const showAppBadge = (): void => {
    const { ready, counts } = inbox.store.getSnapshot()
    const count = appBadge ? counts.unread : 0
    const navigator = nav()
    // Until the first page brings the counts, the badge keeps the previous
    // session's count. Signing out (not ready again) clears what this tab set.
    if (count === badge || (!ready && badge === undefined)) return
    if (typeof navigator?.setAppBadge !== 'function') return
    badge = count
    const result =
      count > 0
        ? navigator.setAppBadge(count)
        : (navigator.clearAppBadge?.() ?? navigator.setAppBadge(0))
    // A browser may refuse the badge of a site that is not installed.
    Promise.resolve(result).catch(() => {})
  }

  const toggleAppBadge = (enabled: boolean): void => {
    if (enabled === appBadge) return
    appBadge = enabled
    showAppBadge()
  }

  /** Closes the notifications on screen whose item `matches`. */
  const closeShown = (matches: (id: string) => boolean = () => true): void => {
    for (const [notification, id] of [...shown]) {
      if (!matches(id)) continue
      shown.delete(notification)
      stale.add(notification)
      notification.close()
    }
  }

  /** The absolute link of the package's `open` route for the item, which the push worker opens. */
  const openLink = (item: InboxItem): string => {
    const path = `${inbox.store.getSnapshot().url.replace(/\/+$/, '')}/${encodeURIComponent(item.id)}/open`
    try {
      return new URL(path, win?.location?.href).href
    } catch {
      return path
    }
  }

  /**
   * Forgets the notifications this one replaces on screen (same tag): they
   * are gone, and closing one later (its item read) would close this one in
   * a browser that keys notifications by tag.
   */
  const forgetReplaced = (tag: string): void => {
    for (const [entry] of shown) {
      if ((entry.tag ?? tags.get(entry)) !== tag) continue
      shown.delete(entry)
      stale.add(entry)
    }
  }

  /** Shows it through the push worker's registration; its click is the worker's. */
  const showThrough = async (
    registration: AlertsRegistration,
    item: InboxItem,
    title: string,
    shownOptions: NotificationOptions
  ): Promise<void> => {
    const tag = shownOptions.tag!
    const shownIn = generation
    await registration.showNotification(title, {
      ...shownOptions,
      data: { id: item.id, navigate: openLink(item) },
    })
    const entry: SystemNotification = {
      tag,
      addEventListener: () => {},
      // By the item it carries: another item of the thread may show under the tag.
      close: () =>
        void registration
          .getNotifications({ tag })
          .then((list) => {
            for (const notification of list) {
              const data = notification.data as { id?: unknown } | null | undefined
              if (data?.id === item.id) notification.close()
            }
          })
          .catch(() => {}),
    }
    // Another user, or the notifications went off, while it was being
    // shown: the close that ran meanwhile could not see it, so it goes now.
    if (shownIn !== generation || !desktopNotifications) return entry.close()
    forgetReplaced(tag)
    shown.set(entry, item.id)
  }

  const showSystemNotification = (item: InboxItem): void => {
    const Ctor = pick(env.Notification, 'Notification')
    if (typeof Ctor !== 'function' || Ctor.permission !== 'granted') return
    // The tag is the item's thread: a browser that replaces by tag shows
    // one per thread, and the push of the same thread replaces it.
    const generic = env.genericTitle?.() ?? null
    const shownOptions: NotificationOptions =
      generic === null
        ? {
            body: item.body ?? undefined,
            icon: item.actor?.avatar ?? undefined,
            tag: pushTagOf(item),
          }
        : { tag: pushTagOf(item) }
    const title = generic ?? item.title
    if (!env.registration) return showConstructed(Ctor, item, title, shownOptions)
    const shownIn = generation
    const fallback = () => {
      if (shownIn === generation && desktopNotifications) {
        showConstructed(Ctor, item, title, shownOptions)
      }
    }
    void env
      .registration()
      .then((registration) => {
        // Another user, or the notifications went off, while it was looked up.
        if (shownIn !== generation || !desktopNotifications) return
        if (!registration) return fallback()
        return showThrough(registration, item, title, shownOptions).catch(fallback)
      })
      .catch(fallback)
  }

  const showConstructed = (
    Ctor: NotificationConstructor,
    item: InboxItem,
    title: string,
    shownOptions: NotificationOptions
  ): void => {
    let notification: SystemNotification
    try {
      notification = new Ctor(title, shownOptions)
    } catch {
      // Android only shows a service worker's notifications.
      return
    }
    forgetReplaced(shownOptions.tag!)
    tags.set(notification, shownOptions.tag!)
    shown.set(notification, item.id)
    const shownIn = generation
    // Dismissed by the user, or replaced by the browser: no longer on screen.
    notification.addEventListener('close', () => shown.delete(notification))
    // Like a click on the row: marks it read and visits its url. Some
    // browsers fire `close` first, so only a stale notification is ignored.
    notification.addEventListener('click', () => {
      if (stale.has(notification) || shownIn !== generation) return
      stale.add(notification)
      shown.delete(notification)
      win?.focus?.()
      notification.close()
      inbox.open(item)
    })
  }

  /** A change seen here or elsewhere: the notifications it settles close. */
  const followChange = (msg: RealtimeMessage): void => {
    if (shown.size === 0) return
    // Nothing unread any more ("mark all as read" anywhere).
    if (msg.counts.unread === 0) return closeShown()
    if (msg.event === 'arrived') {
      // Moved to the top under a new id, which shows its own.
      if (msg.replaces !== undefined) closeShown((id) => id === msg.replaces)
      return
    }
    if (!CLOSING_ACTIONS.has(msg.change.action)) return
    const ids = new Set(msg.change.ids)
    closeShown((id) => ids.has(id))
  }

  /** Announcements gone (withdrawn, out of the audience, ended): theirs close. */
  const followAnnouncementEnd = ({ ids, through }: AnnouncementEnd): void => {
    if (shown.size === 0 || announcementEnds.size === 0) return
    const gone = new Set(ids)
    if (through !== undefined) {
      for (const [id, end] of announcementEnds) if (end !== null && end <= through) gone.add(id)
    }
    const closing = [...gone].filter((id) => announcementEnds.has(id))
    if (closing.length === 0) return
    for (const id of closing) announcementEnds.delete(id)
    const set = new Set(closing)
    closeShown((id) => set.has(id))
  }

  const playChime = (): void => {
    const Ctor = pick(env.AudioContext, 'AudioContext')
    if (typeof Ctor !== 'function') return
    chime ??= new Ctor()
    const context = chime
    if (context.state === 'suspended') context.resume?.().catch(() => {})
    for (const [index, frequency] of [880, 1320].entries()) {
      const at = context.currentTime + index * 0.15
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.2, at)
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.4)
      ;(oscillator.connect(gain) as typeof gain).connect(context.destination)
      oscillator.start(at)
      oscillator.stop(at + 0.4)
    }
  }

  /** Whether a sound played, in this tab or another of the device, less than `soundInterval` ago. */
  const soundRecently = (): boolean => {
    if (lastSound !== undefined && now() - lastSound < soundInterval) return true
    let shared: number | undefined
    try {
      const value = storage()?.getItem(SOUND_KEY)
      if (value !== null && value !== undefined) shared = Number(value)
    } catch {}
    if (shared === undefined || !Number.isFinite(shared)) return false
    const since = wallNow() - shared
    // A wall clock set back (negative) does not silence the device.
    return since >= 0 && since < soundInterval
  }

  /** Records a sound as played; returns how to take it back (the browser refused it). */
  const markSound = (): (() => void) => {
    const previous = lastSound
    const at = now()
    lastSound = at
    const stamp = String(wallNow())
    let before: string | null = null
    let stored = false
    try {
      const store = storage()
      if (store) {
        before = store.getItem(SOUND_KEY)
        store.setItem(SOUND_KEY, stamp)
        stored = true
      }
    } catch {}
    return () => {
      if (lastSound === at) lastSound = previous
      if (!stored) return
      try {
        const store = storage()
        if (store?.getItem(SOUND_KEY) !== stamp) return
        if (before === null) store.removeItem(SOUND_KEY)
        else store.setItem(SOUND_KEY, before)
      } catch {}
    }
  }

  /** Another user: the sound window starts over. */
  const forgetSound = (): void => {
    lastSound = undefined
    try {
      storage()?.removeItem(SOUND_KEY)
    } catch {}
  }

  const playSound = (source: true | string): void => {
    // Browsers only play sound once the user interacted with the page; a
    // sound that waited for it would play late.
    if (nav()?.userActivation?.hasBeenActive === false) return
    if (soundRecently()) return
    const takeBack = markSound()
    if (source === true) return playChime()
    const Ctor = pick(env.Audio, 'Audio')
    if (typeof Ctor !== 'function') return takeBack()
    if (audio?.src !== source) audio = { src: source, file: new Ctor(source) }
    audio.file.currentTime = 0
    // A browser that blocks the sound rejects it: it did not use the window up.
    Promise.resolve(audio.file.play()).catch(takeBack)
  }

  const alertUser = (item: InboxItem): void => {
    // Read or archived before it arrived (in another session): no alert.
    if (!election?.elected() || item.readAt !== null || item.archivedAt !== null) return
    if (item.announcement === true) {
      const end = item.expiresAt ? Date.parse(item.expiresAt) : Number.NaN
      announcementEnds.set(item.id, Number.isFinite(end) ? end : null)
      // Bounded: the oldest are forgotten first.
      if (announcementEnds.size > 100) {
        announcementEnds.delete(announcementEnds.keys().next().value!)
      }
    }
    // The holder is a visible tab whenever one exists, so a hidden elected
    // tab means no tab of the app is visible.
    if (desktopNotifications && page.visibilityState === 'hidden') showSystemNotification(item)
    if (sound !== false) playSound(sound)
  }

  /** Attaches what the options on need and detaches what nothing needs any more. */
  const attach = (): void => {
    const counting = titleCount || appBadge
    if (counting && !offStore) {
      offStore = inbox.store.subscribe(() => {
        if (titleCount) showTitleCount()
        if (appBadge) showAppBadge()
      })
    } else if (!counting && offStore) {
      offStore()
      offStore = undefined
    }

    // The tab takes part in the election while an alert only one tab gives is on.
    const alerting = desktopNotifications || sound !== false
    if (alerting && !election) {
      election = electTab(
        ALERTS_LOCK,
        page,
        nav()?.locks,
        pick(env.BroadcastChannel, 'BroadcastChannel')
      )
      offArrival = inbox.onArrival(alertUser)
      offReset = onInboxReset(inbox, () => {
        generation++
        closeShown()
        forgetSound()
      })
    } else if (!alerting && election) {
      election.stop()
      election = undefined
      offArrival?.()
      offReset?.()
      offArrival = offReset = undefined
      // The reset listener is gone, so a later user switch cannot bump the
      // guard: every notification shown so far, dismissed ones included,
      // opens nothing from now on.
      generation++
      closeShown()
    }

    // The notifications on screen follow their items.
    if (desktopNotifications && !offChanges) {
      const offLocal = inbox.onChange(followChange)
      const offRemote = inbox.onReceive(followChange)
      const offEnded = onAnnouncementEnd(inbox, followAnnouncementEnd)
      offChanges = () => {
        offLocal()
        offRemote()
        offEnded()
      }
    } else if (!desktopNotifications && offChanges) {
      offChanges()
      offChanges = undefined
      // Turning them off invalidates every click target shown so far.
      generation++
      closeShown()
    }
  }

  // A second copy on this window (a duplicated package, a hot reload)
  // replaces the first: two would take each other's count for the page's
  // title and grow it without end. Only once something turns on: an
  // instance with every alert off touches nothing, the window included.
  const claim = (): void => {
    if (claimed || !win) return
    claimed = true
    const other = win[INSTANCE]
    if (other && other !== alerts) other.destroy()
    win[INSTANCE] = alerts
  }

  const configure = (next: AlertsOptions): void => {
    if (destroyed) return
    checkAlertsOptions(next)
    const on =
      (next.titleCount ?? titleCount) ||
      (next.appBadge ?? appBadge) ||
      (next.desktopNotifications ?? desktopNotifications) ||
      (next.sound ?? sound) !== false
    if (on) claim()
    if (next.titleCount !== undefined) toggleTitleCount(next.titleCount)
    if (next.appBadge !== undefined) toggleAppBadge(next.appBadge)
    if (next.desktopNotifications !== undefined) desktopNotifications = next.desktopNotifications
    if (next.sound !== undefined) sound = next.sound
    if (next.soundInterval !== undefined) soundInterval = next.soundInterval
    attach()
  }

  const alerts: BrowserAlerts = {
    configure,
    destroy() {
      if (destroyed) return
      configure({ titleCount: false, appBadge: false, desktopNotifications: false, sound: false })
      destroyed = true
      generation++
      closeShown()
      void chime?.close?.().catch(() => {})
      chime = undefined
      if (win?.[INSTANCE] === alerts) delete win[INSTANCE]
    },
  }

  configure(options)
  return alerts
}
