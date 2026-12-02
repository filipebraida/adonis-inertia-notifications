// Adapted from inertiaui/notifications (js/toastStore.ts, js/toast.ts, js/flash.ts), MIT, © Protone Media B.V.
import type { ActionData, JsonObject, ToastData, ToastPosition, ToastType } from '../../wire.js'
import { isImageUrl, isSafeUrl } from '../../url_rule.js'
import { TOASTS_HEADER } from '../../wire.js'
import { runAction } from './actions.js'
import type { InertiaBindings } from './inertia.js'
import type { ExternalStore } from './store.js'

/** Why a toast closed, passed to `onClose`. */
export type ToastCloseReason =
  /** Its duration ran out. */
  | 'timeout'
  /** The user pressed its dismiss button. */
  | 'dismiss'
  /** The user ran one of its actions. */
  | 'action'
  /** A new toast with the same id took its place. */
  | 'replaced'
  /** The limit was reached with `overflow: 'drop-oldest'` and a newer toast pushed it out. */
  | 'overflow'
  /** The user swiped it away. */
  | 'swipe'
  /** The user pressed Escape while it had focus. */
  | 'escape'
  /** Code called `dismiss()` without a reason. */
  | 'programmatic'

/** What `runAction` reads from a click: a DOM `MouseEvent` or React's fits. */
export type ActionClick = Pick<
  MouseEvent,
  'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'preventDefault'
>

/** A click the browser handles itself: a middle or other button, or one with a modifier key. */
export function isModifiedClick(
  event: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>
): boolean {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
}

/**
 * The url a GET action can render as a link, so the browser offers "open in
 * new tab" and the like. The same rule `runAction` applies: unsafe urls and
 * other methods get a button.
 */
export function actionHref(action: Pick<ActionData, 'method' | 'url'>): string | undefined {
  return action.method === 'get' && isSafeUrl(action.url) ? action.url : undefined
}

/** What a click on an action control lets happen (see `claimActionClick`). */
export type ActionClaim = 'run' | 'browser' | 'blocked'

/**
 * Decides what a click on an action control does, for toasts and inbox
 * items alike:
 * - `blocked`: an action of the same toast or item runs (`busy`). Every
 *   click is swallowed (its default prevented), modified ones included: the
 *   controls are aria-disabled, but a link would still navigate, so nothing
 *   runs twice or leaves the page.
 * - `browser`: a modified or non-primary click on a link (`actionHref`). The
 *   browser opens it its own way (new tab, new window…); the action does not
 *   run here.
 * - `run`: the default was prevented (a link must not also navigate) and the
 *   action runs. Without an event (called from code), always `run`.
 */
export function claimActionClick(
  action: Pick<ActionData, 'method' | 'url'> | undefined,
  event: ActionClick | undefined,
  busy: boolean
): ActionClaim {
  if (!event) return 'run'
  if (busy) {
    event.preventDefault()
    return 'blocked'
  }
  if (action && actionHref(action) !== undefined && isModifiedClick(event)) return 'browser'
  event.preventDefault()
  return 'run'
}

/** A toast action as the client holds it: the wire shape, plus a callback for browser-made toasts. */
export interface ToastAction extends ActionData {
  /**
   * Runs when the action is clicked. Return a promise to keep the toast open,
   * with the action pending, until it settles.
   */
  onClick?: (toast: VisibleToast) => unknown
  /**
   * Saves the outcome once the action succeeded (`runAction`'s `save`): an
   * arrival toast completes its notification this way, as the panel does.
   */
  save?: () => Promise<unknown>
  /**
   * Runs when a modified or middle click on a link action is left to the
   * browser (which opens it in a new tab): nothing else runs then.
   */
  onFollow?: () => void
}

/** An action as code may pass it: a label and whichever fields it needs. */
export type ToastActionInput = Partial<Omit<ToastAction, 'label'>> & { label: string }

/** Every `ToastData` field, optional, plus the callbacks only a browser toast can carry. */
export interface ToastOptions {
  /** Replaces the open (or queued) toast with this id instead of adding another one. */
  id?: string
  type?: ToastType
  description?: string | null
  /**
   * Milliseconds on screen; `null` keeps it open. Left out, the default for
   * its type and length applies (see `defaultDuration`).
   */
  duration?: number | null
  /** Shorthand for a single action, placed before `actions`. */
  action?: ToastActionInput
  actions?: readonly ToastActionInput[]
  /** An icon name the UI resolves, never a url; `false` shows no icon, `null` the type's. */
  icon?: string | false | null
  /** Rooted paths and http(s) urls only; anything else becomes `null`. */
  image?: string | null
  progress?: number | null
  dismissible?: boolean
  position?: ToastPosition | null
  toaster?: string | null
  /** Toasts with data (any key) are never counted as duplicates. */
  data?: Record<string, unknown> | null
  /** Overrides how urgently screen readers announce it (errors are assertive, others polite). */
  politeness?: 'polite' | 'assertive'
  onClose?: (reason: ToastCloseReason) => void
  /** Runs after the exit animation, when the toast is removed. */
  onRemove?: () => void
}

/** Changes for `update()`; omitted fields keep their value. */
export type ToastUpdate = Omit<ToastOptions, 'id'> & { title?: string }

/** A toast on screen, or playing its exit animation (`closing`). */
export interface VisibleToast extends Omit<ToastData, 'actions' | 'duration' | 'data'> {
  /** The resolved duration: the client default already applied, `null` for persistent. */
  duration: number | null
  /** Always an object here: a toast the server sent without data gets `{}`. */
  data: Record<string, unknown>
  actions: ToastAction[]
  politeness: 'polite' | 'assertive' | null
  /** How often the same toast was shown while it was open ("×2"). */
  count: number
  /** Increases each time the text changes, so screen readers announce it again. */
  revision: number
  state: 'visible' | 'closing'
  /** The index of the action that is running. */
  pendingAction: number | null
  /**
   * The notification this toast shows runs an action elsewhere (its row in
   * the notification center): every action shows disabled and a click does
   * nothing, though none of the toast's own is running.
   */
  locked: boolean
}

export interface ToastState {
  toasts: VisibleToast[]
  /** Toasts waiting for room under the limit. */
  queued: number
}

/** What a `defaultDuration` function receives. */
export type ToastContent = Pick<VisibleToast, 'type' | 'title' | 'description'> & {
  actions: readonly Pick<ToastAction, 'altText'>[]
}

export interface ToastSettings {
  /** The most toasts each toaster shows at once. Defaults to 5. */
  limit: number
  /**
   * Beyond the limit a new toast waits for room (`queue`, the default), or
   * the least important showing toast closes (`drop-oldest`) or goes back to
   * the queue keeping the time it had left (`hide`).
   */
  overflow: 'queue' | 'drop-oldest' | 'hide'
  /** Multiplies every timed toast's duration. Defaults to 1. */
  durationScale: number
  /** `false` keeps every toast open until dismissed. Defaults to true. */
  autoDismiss: boolean
  /** Error toasts stay open until dismissed. Defaults to true. Ignored when `defaultDuration` is a function. */
  persistentErrors: boolean
  /** Milliseconds a closing toast stays rendered for its exit animation. Defaults to 200; 0 removes at once. */
  removeDelay: number
  /**
   * Milliseconds for toasts that do not set a duration (except the ones that
   * stay open), or a function deciding per toast. Unset: 5 to 12 s by length.
   */
  defaultDuration?: number | ((toast: ToastContent) => number | null)
  /** Counts an identical open toast ("×2") instead of adding it again. Defaults to true. */
  dedupe: boolean
}

/** A title, or a title with options. */
export type ToastInput = string | (ToastOptions & { title: string })

export interface PromiseMessages<T> extends Omit<ToastOptions, 'type'> {
  loading: ToastInput
  /** Replaces the loading toast when the promise resolves; omit to close it. */
  success?: ToastInput | ((value: T) => ToastInput)
  /** Replaces it when the promise rejects or resolves with a failed `Response`; omit to close it. */
  error?: ToastInput | ((error: unknown) => ToastInput)
}

export interface PromiseToast<T> {
  id: string
  /** The original promise. Returned behind a function so a failure is not an unhandled rejection. */
  unwrap(): Promise<T>
}

export interface TrackMessages extends Omit<ToastOptions, 'type'> {
  /** Shown while the visit runs, with the upload progress. */
  loading?: ToastInput
  /** Shown when the visit succeeds; omit when the server flashes its own toast. */
  success?: ToastInput | ((page: unknown) => ToastInput)
  /** Shown when the visit fails validation, with the errors; omit to just close the loading toast. */
  error?: ToastInput | ((errors: Record<string, string>) => ToastInput)
}

/**
 * Visit options passed through `track()`. `method` is spelled out so
 * `{ method: 'put' }` keeps its literal type and stays assignable to
 * Inertia's own `VisitOptions`.
 */
export interface TrackVisitOptions {
  method?: 'get' | 'post' | 'put' | 'patch' | 'delete'
  [option: string]: unknown
}

/** The visit callbacks `track()` fills in (Inertia's `VisitOptions` names). */
export interface VisitCallbacks {
  onStart: (visit: unknown) => void
  onProgress: (progress: unknown) => void
  onSuccess: (page: unknown) => void
  onError: (errors: unknown) => void
  onFinish: (visit: unknown) => void
}

type Typed = (title: string, opts?: Omit<ToastOptions, 'type'>) => string

export interface ToastApi {
  store: ExternalStore<ToastState>
  /** Adds a toast (type `info` unless given) and returns its id. */
  show(title: string, opts?: ToastOptions): string
  default: Typed
  info: Typed
  success: Typed
  warning: Typed
  error: Typed
  /** A spinner toast that stays open until replaced (same id) or dismissed. */
  loading: Typed
  /** Changes an open or queued toast. A change of text, type, duration or actions restarts its timer. */
  update(id: string, patch: ToastUpdate): void
  /** Closes one toast, or every toast without an id. */
  dismiss(id?: string, reason?: ToastCloseReason): void
  /** A loading toast until the promise settles, replaced in place by the success or error toast. */
  promise<T>(p: Promise<T> | (() => Promise<T>), msgs: PromiseMessages<T>): PromiseToast<T>
  /**
   * Returns visit options with Inertia callbacks that show a loading toast
   * (with the upload progress) while the visit runs:
   * `router.post(url, data, toast.track({ loading: 'Saving…' }))`. Your own
   * visit options go second; their callbacks still run.
   */
  track<V extends TrackVisitOptions = Record<never, never>>(
    msgs: TrackMessages,
    visit?: V
  ): V & VisitCallbacks
  /** Shows the toasts of a response that did not go through Inertia, such as `fetch()`. */
  fromHeaders(headers: Headers | Record<string, string>): void
  /**
   * Stops timers for a reason: one toast's, or every toast's without an id.
   * They run again once every reason is resumed, with at least a second left.
   */
  pause(id?: string, reason?: string): void
  resume(id?: string, reason?: string): void
  timer(id: string): { duration: number; remaining: number; paused: boolean } | null
  /**
   * Runs an action of an open toast through the URL rule and the bindings,
   * then closes the toast unless the action has `keepOpen`; ignored while
   * another of its actions runs. Pass the click event: a modified click on
   * a link (ctrl, middle button…) is left to the browser, which opens it its
   * own way, and a plain one is prevented and runs the action.
   */
  runAction(id: string, index: number, event?: ActionClick): void
  /** Changes the settings of toasts added from now on, and the limit. */
  configure(settings: Partial<ToastSettings>): void
  /** Removes every toast at once, without exit animations, and stops every timer. */
  clear(): void
  /**
   * `clear()`, and from then on every call is a no-op: a promise or a visit
   * that settles late, or a `show()`, adds no toast and starts no timer.
   */
  destroy(): void
}

export interface ToastApiOptions {
  settings?: Partial<ToastSettings>
  /** @deprecated alias of `settings.limit`, kept for `InitOptions.maxToasts`. */
  max?: number
  /** Runs toast actions; without it, only GET links (in the browser) and events work. */
  bindings?: InertiaBindings | null
  /** Clock and timers are injectable so tests do not depend on real time. */
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

type Status = 'queued' | 'visible' | 'closing'

/** The toast as stored; `queued` ones are kept out of the snapshot's list. */
interface Toast extends Omit<VisibleToast, 'state'> {
  state: Status
}

interface Timer {
  duration: number
  remaining: number
  startedAt: number
  handle?: unknown
}

interface Entry {
  toast: Toast
  /** The duration the caller asked for; `undefined` uses the default for its type and length. */
  requested: number | null | undefined
  timer?: Timer
  /** Pause reasons that apply to this toast only. */
  holds: Set<string>
  /** Insertion order, to queue toasts of the same priority first in, first out. */
  sequence: number
  removal?: unknown
  /** Whether the caller gave data: such toasts are never counted as duplicates. */
  hasData: boolean
  onClose?: (reason: ToastCloseReason) => void
  onRemove?: () => void
}

/** A resumed toast stays open at least this long, so it does not vanish the moment the pointer leaves. */
export const MIN_REMAINING = 1000

/** Time to read a toast: 2 seconds plus 60 ms per character, between 5 and 12 seconds. */
export function readingDuration({
  title,
  description,
}: Pick<ToastContent, 'title' | 'description'>): number {
  const characters = title.length + (description?.length ?? 0)
  return Math.min(Math.max(2000 + 60 * characters, 5000), 12_000)
}

export function defaultDuration(
  toast: ToastContent,
  settings: Partial<Pick<ToastSettings, 'defaultDuration' | 'persistentErrors'>> = {}
): number | null {
  if (typeof settings.defaultDuration === 'function') {
    const value: unknown = settings.defaultDuration(toast)
    if (value === null) return null
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
    // A function that answers nothing usable (undefined, NaN, a negative or
    // infinite number) gets the built-in rule rather than a broken timer.
    return defaultDuration(toast, { persistentErrors: settings.persistentErrors })
  }
  // Loading toasts wait to be replaced; toasts with actions wait for the
  // user, who may need time to reach them, unless the `altText` of each
  // action tells where else to do the same.
  if (toast.type === 'loading' || toast.actions.some((action) => !action.altText)) return null
  if (toast.type === 'error' && settings.persistentErrors !== false) return null
  if (typeof settings.defaultDuration === 'number') return settings.defaultDuration
  return toast.type === 'warning' ? Math.max(readingDuration(toast), 8000) : readingDuration(toast)
}

/** Lower is more important: errors, then warnings, then the rest; toasts with actions before those without. */
export function toastPriority(toast: { type: string; actions: readonly unknown[] }): number {
  const base = toast.type === 'error' ? 0 : toast.type === 'warning' ? 2 : 4
  return base + (toast.actions.length > 0 ? 0 : 1)
}

/** Same rule as the server: built-in or custom, a plain identifier. */
const TYPE_PATTERN = /^[a-z][a-z0-9-]*$/
const METHODS: readonly string[] = ['get', 'post', 'put', 'patch', 'delete']
const POSITIONS: readonly string[] = [
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const booleanOrNull = (value: unknown): boolean | null =>
  typeof value === 'boolean' ? value : null
const typeOf = (value: unknown): ToastType =>
  typeof value === 'string' && TYPE_PATTERN.test(value) ? value : 'info'
const positionOf = (value: unknown): ToastPosition | null =>
  POSITIONS.includes(value as string) ? (value as ToastPosition) : null
/** A name, `false` for no icon, else `null` (the type's icon). */
const iconOf = (value: unknown): string | false | null =>
  value === false ? false : stringOrNull(value)
const imageOf = (value: unknown): string | null =>
  typeof value === 'string' && isImageUrl(value) ? value : null

/**
 * Whether a toast carries data a component may render. The server leaves
 * `data` out when the app set none; an empty object (a hand-made payload,
 * an older server) is no data either, or it would never count as a repeat.
 */
const hasDataIn = (value: unknown): boolean => isRecord(value) && Object.keys(value).length > 0

/** A progress between 0 and 1, or `null` for none. */
const fraction = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : null

/**
 * Every field of an action, defaulted: hand-made header payloads and
 * browser toasts may leave any of them out. Unsafe urls become `null`, and
 * an action with nothing to run (no url, event or callback) is dropped,
 * reported through `onDrop` so the mistake does not go unnoticed.
 */
function normalizeAction(value: unknown, onDrop?: (label: string) => void): ToastAction | null {
  if (!isRecord(value) || typeof value.label !== 'string') return null
  const url = typeof value.url === 'string' && isSafeUrl(value.url) ? value.url : null
  const event = stringOrNull(value.event)
  const onClick = typeof value.onClick === 'function' ? value.onClick : undefined
  if (url === null && event === null && !onClick) {
    onDrop?.(value.label)
    return null
  }
  const action: ToastAction = {
    label: value.label,
    url,
    method: METHODS.includes(value.method as string)
      ? (value.method as ActionData['method'])
      : 'get',
    // Read from JSON (or about to be sent as JSON): typed as such.
    data: isRecord(value.data) ? (value.data as JsonObject) : null,
    external: value.external === true,
    newTab: value.newTab === true,
    event,
    payload: isRecord(value.payload) ? (value.payload as JsonObject) : null,
    preserveScroll: booleanOrNull(value.preserveScroll),
    preserveState: booleanOrNull(value.preserveState),
    only:
      Array.isArray(value.only) && value.only.every((p) => typeof p === 'string')
        ? (value.only as string[])
        : null,
    keepOpen: value.keepOpen === true,
    altText: stringOrNull(value.altText),
    result: stringOrNull(value.result),
  }
  if (onClick) action.onClick = onClick as ToastAction['onClick']
  if (typeof value.save === 'function') action.save = value.save as ToastAction['save']
  if (typeof value.onFollow === 'function') {
    action.onFollow = value.onFollow as ToastAction['onFollow']
  }
  return action
}

const actionsOf = (
  opts: Pick<ToastOptions, 'action' | 'actions'>,
  onDrop?: (label: string) => void
): ToastAction[] =>
  [...(opts.action ? [opts.action] : []), ...(Array.isArray(opts.actions) ? opts.actions : [])]
    .map((action) => normalizeAction(action, onDrop))
    .filter((a): a is ToastAction => a !== null)

/** A duration the caller asked for; anything unusable means "not set". */
const requestedOf = (value: unknown): number | null | undefined =>
  value === null
    ? null
    : typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? value
      : undefined

const DEFAULT_SETTINGS: ToastSettings = {
  limit: 5,
  overflow: 'queue',
  durationScale: 1,
  autoDismiss: true,
  persistentErrors: true,
  removeDelay: 200,
  defaultDuration: undefined,
  dedupe: true,
}

/** Stable reference: `getServerSnapshot` must not return a new object each call. */
const SERVER_STATE: ToastState = Object.freeze({
  toasts: Object.freeze([]) as unknown as VisibleToast[],
  queued: 0,
}) as ToastState

let counter = 0
function newId(): string {
  // randomUUID is missing outside secure contexts (plain http on a LAN ip).
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  counter += 1
  return `t-${counter}-${Math.random().toString(36).slice(2, 10)}`
}

export function createToastApi(opts: ToastApiOptions = {}): ToastApi {
  const now = opts.now ?? Date.now
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const bindings = opts.bindings ?? null

  let settings: ToastSettings = { ...DEFAULT_SETTINGS }
  let sequence = 0
  let state: ToastState = { toasts: [], queued: 0 }
  let dirty = false
  const entries = new Map<string, Entry>()
  const pauses = new Set<string>()
  const listeners = new Set<() => void>()
  // The run in progress on each toast, so an action settles only the toast
  // it started on.
  const actionRuns = new Map<string, object>()
  // Delivery ids of server toasts without an explicit id already shown, so
  // the same delivery arriving twice (flash and header of one response) is
  // not counted as a duplicate. Bounded: only recent deliveries can repeat.
  const delivered = new Set<string>()
  let destroyed = false
  // One warning per kind of mistake, so a loop does not flood the console.
  const warnedKinds = new Set<string>()
  const warnOnce = (kind: string, message: string) => {
    if (warnedKinds.has(kind)) return
    warnedKinds.add(kind)
    console.warn(`[adonis-inertia-notifications] ${message}`)
  }
  const dropped = (label: string) =>
    warnOnce(
      'action',
      `toast action "${label}" dropped: it has no url, event or onClick (or its url was refused as unsafe)`
    )
  // Mounted Toasters (and `useToasts`) by name, '' for the unnamed one.
  const mounted = new Map<string, number>()
  // Names that toasts were addressed to while nothing showed them.
  const unmountedNames = new Set<string>()
  let nameCheck: unknown
  // User callbacks run after the store is consistent and listeners were
  // notified, so a throwing callback cannot corrupt it.
  let callbacks: Array<() => void> = []

  const emit = () => {
    if (dirty) {
      dirty = false
      const all = [...entries.values()].map((entry) => entry.toast)
      state = {
        toasts: all.filter((t) => t.state !== 'queued') as VisibleToast[],
        queued: all.filter((t) => t.state === 'queued').length,
      }
    }
    // Also called when timers pause or resume, which keep the same snapshot.
    for (const fn of [...listeners]) fn()
    const pending = callbacks
    callbacks = []
    for (const callback of pending) callback()
  }

  const set = (entry: Entry, toast: Toast) => {
    entry.toast = toast
    dirty = true
  }

  const resolveDuration = (
    content: ToastContent,
    requested: number | null | undefined
  ): number | null => {
    const duration = requested === undefined ? defaultDuration(content, settings) : requested
    if (duration === null || !settings.autoDismiss) return null
    return Math.round(duration * settings.durationScale)
  }

  const stop = (running: Timer) => {
    if (running.handle === undefined) return
    clearTimer(running.handle)
    running.handle = undefined
    running.remaining -= now() - running.startedAt
  }

  // A timer runs while its toast is visible and nothing pauses it: no global
  // reason, no reason of its own, and no action running.
  const sync = (entry: Entry) => {
    const { timer: clock } = entry
    if (!clock) return
    const runnable =
      entry.toast.state === 'visible' &&
      pauses.size === 0 &&
      entry.holds.size === 0 &&
      entry.toast.pendingAction === null
    if (runnable && clock.handle === undefined) {
      clock.remaining = Math.max(clock.remaining, Math.min(MIN_REMAINING, clock.duration))
      clock.startedAt = now()
      clock.handle = setTimer(() => {
        clock.handle = undefined
        dismiss(entry.toast.id, 'timeout')
      }, clock.remaining)
    } else if (!runnable) {
      stop(clock)
    }
  }

  const restartTimer = (entry: Entry) => {
    if (entry.timer) stop(entry.timer)
    const { duration } = entry.toast
    entry.timer = duration === null ? undefined : { duration, remaining: duration, startedAt: 0 }
    sync(entry)
  }

  const group = (entry: Entry) =>
    [...entries.values()].filter((other) => other.toast.toaster === entry.toast.toaster)
  const limit = () => Math.max(1, settings.limit)

  const remove = (entry: Entry) => {
    if (entry.removal !== undefined) clearTimer(entry.removal)
    entry.removal = undefined
    if (entry.timer) stop(entry.timer)
    if (entries.get(entry.toast.id) === entry) {
      entries.delete(entry.toast.id)
      actionRuns.delete(entry.toast.id)
    }
    dirty = true
    const { onRemove } = entry
    if (onRemove) callbacks.push(onRemove)
  }

  const close = (entry: Entry, reason: ToastCloseReason) => {
    const queued = entry.toast.state === 'queued'
    if (entry.timer) {
      stop(entry.timer)
      entry.timer = undefined
    }
    set(entry, { ...entry.toast, state: 'closing', pendingAction: null })
    const { onClose } = entry
    if (onClose) callbacks.push(() => onClose(reason))
    // A queued toast was never shown, so it has no exit animation.
    if (queued || settings.removeDelay <= 0) {
      remove(entry)
    } else {
      entry.removal = setTimer(() => {
        entry.removal = undefined
        remove(entry)
        emit()
      }, settings.removeDelay)
    }
  }

  // Shows queued toasts while there is room, most important first: the
  // first added among equals, or with `hide` the last added.
  const promote = () => {
    const order = settings.overflow === 'hide' ? -1 : 1
    for (const entry of entries.values()) {
      if (entry.toast.state !== 'queued') continue
      const members = group(entry)
      let visible = members.filter((m) => m.toast.state === 'visible').length
      const queued = members
        .filter((m) => m.toast.state === 'queued')
        .sort(
          (a, b) =>
            toastPriority(a.toast) - toastPriority(b.toast) || order * (a.sequence - b.sequence)
        )
      for (const next of queued) {
        if (visible >= limit()) break
        visible++
        set(next, { ...next.toast, state: 'visible' })
        sync(next)
      }
    }
  }

  const initialState = (entry: Entry): Status => {
    const visible = group(entry).filter((m) => m !== entry && m.toast.state === 'visible')
    if (visible.length < limit()) return 'visible'
    if (settings.overflow === 'queue') return 'queued'
    // The least important toast makes way, the oldest among equals.
    const victim = visible.reduce((least, candidate) =>
      toastPriority(candidate.toast) > toastPriority(least.toast) ? candidate : least
    )
    if (settings.overflow === 'hide') {
      set(victim, { ...victim.toast, state: 'queued' })
      sync(victim)
    } else {
      close(victim, 'overflow')
    }
    return 'visible'
  }

  const build = (
    id: string,
    title: string,
    o: ToastOptions,
    requested: number | null | undefined,
    extra: Pick<Toast, 'count' | 'revision' | 'state' | 'explicitId'>
  ): Toast => {
    const content = {
      type: o.type === undefined ? 'info' : typeOf(o.type),
      title,
      description: stringOrNull(o.description),
      actions: actionsOf(o, dropped),
    }
    return {
      id,
      ...content,
      duration: resolveDuration(content, requested),
      icon: iconOf(o.icon),
      image: imageOf(o.image),
      progress: fraction(o.progress),
      dismissible: typeof o.dismissible === 'boolean' ? o.dismissible : true,
      position: positionOf(o.position),
      toaster: stringOrNull(o.toaster),
      data: isRecord(o.data) ? o.data : {},
      politeness: o.politeness === 'polite' || o.politeness === 'assertive' ? o.politeness : null,
      pendingAction: null,
      locked: false,
      ...extra,
    }
  }

  /**
   * An open toast the new one repeats. Loading toasts stand for separate
   * pieces of work, and data may change what a component of the type shows.
   * Browser toasts with actions are never counted (their callbacks may
   * differ); a server toast has no callbacks, so its actions only have to be
   * the same. A toast with an explicit id is never the target either: its
   * owner may replace or dismiss it by that id, which would take the counted
   * repeat along with it.
   */
  const findDuplicate = (title: string, o: ToastOptions, server: boolean): Entry | undefined => {
    const type = o.type === undefined ? 'info' : typeOf(o.type)
    const actions = actionsOf(o)
    if (
      !settings.dedupe ||
      o.id !== undefined ||
      type === 'loading' ||
      (!server && actions.length > 0) ||
      hasDataIn(o.data)
    ) {
      return undefined
    }
    const description = stringOrNull(o.description)
    const toaster = stringOrNull(o.toaster)
    const key = JSON.stringify(actions)
    return [...entries.values()].find(
      ({ toast, hasData }) =>
        toast.state !== 'closing' &&
        !toast.explicitId &&
        !hasData &&
        toast.actions.every((action) => !action.onClick) &&
        JSON.stringify(toast.actions) === key &&
        toast.toaster === toaster &&
        toast.type === type &&
        toast.title === title &&
        toast.description === description
    )
  }

  /** Titles reach here from untyped code too; an object must not be stored as one. */
  const titleOf = (value: unknown): string => {
    if (typeof value === 'string') return value
    warnOnce('title', 'a toast title must be a string; coercing it')
    return isRecord(value) && typeof value.title === 'string' ? value.title : String(value)
  }

  /**
   * Warns about names no mounted Toaster shows. Checked a tick later, so
   * Toasters mounted in the same render count, and only once some Toaster
   * is mounted: the first page's toasts arrive before the app renders.
   */
  const checkNames = () => {
    nameCheck = undefined
    if (mounted.size === 0) return
    for (const name of unmountedNames) {
      if (mounted.has(name)) continue
      const stillThere = [...entries.values()].some(
        (entry) => entry.toast.state !== 'closing' && (entry.toast.toaster ?? '') === name
      )
      if (stillThere) {
        warnOnce(
          `toaster:${name}`,
          `a toast was sent to the Toaster "${name}", but no <Toaster name="${name}"> is mounted; it will not show`
        )
      }
    }
    unmountedNames.clear()
  }
  const noteName = (toaster: string | null) => {
    const name = toaster ?? ''
    if (mounted.has(name)) return
    unmountedNames.add(name)
    // With nothing mounted yet, the first `attach` schedules the check.
    if (mounted.size > 0 && nameCheck === undefined) nameCheck = setTimer(checkNames, 0)
  }

  function attach(toaster?: string | null): () => void {
    const name = toaster ?? ''
    mounted.set(name, (mounted.get(name) ?? 0) + 1)
    if (unmountedNames.size > 0 && nameCheck === undefined) nameCheck = setTimer(checkNames, 0)
    let attached = true
    return () => {
      if (!attached) return
      attached = false
      const count = (mounted.get(name) ?? 1) - 1
      if (count > 0) mounted.set(name, count)
      else mounted.delete(name)
    }
  }

  function show(title: string, o: ToastOptions = {}): string {
    return add(titleOf(title), o)
  }

  /**
   * `delivery` is the id of a server toast whose id was generated: it names
   * the new toast but, unlike `o.id`, replaces nothing.
   */
  function add(title: string, o: ToastOptions, delivery?: string): string {
    if (destroyed) return ''
    if (delivery !== undefined) {
      if (delivered.has(delivery) || entries.has(delivery)) return delivery
      delivered.add(delivery)
      if (delivered.size > 100) delivered.delete(delivered.values().next().value!)
    }
    const requested = requestedOf(o.duration)
    const existing = o.id === undefined ? undefined : entries.get(o.id)

    if (existing && existing.toast.state !== 'closing') {
      const previous = existing.toast
      const next = build(previous.id, title, o, requested, {
        count: 1,
        revision: previous.revision,
        state: previous.state,
        explicitId: true,
      })
      // Screen readers announce the toast again only when its text changed.
      if (
        next.type !== previous.type ||
        next.title !== previous.title ||
        next.description !== previous.description
      ) {
        next.revision++
      }
      const replaced = existing.onClose
      if (replaced) callbacks.push(() => replaced('replaced'))
      existing.requested = requested
      existing.hasData = hasDataIn(o.data)
      existing.onClose = o.onClose
      existing.onRemove = o.onRemove
      set(existing, next)
      restartTimer(existing)
      emit()
      return previous.id
    }

    // A toast still playing its exit animation makes way for the new one.
    if (existing) remove(existing)

    const duplicate = findDuplicate(title, o, delivery !== undefined)
    if (duplicate) {
      set(duplicate, {
        ...duplicate.toast,
        count: duplicate.toast.count + 1,
        revision: duplicate.toast.revision + 1,
      })
      restartTimer(duplicate)
      emit()
      return duplicate.toast.id
    }

    const id = o.id ?? delivery ?? newId()
    const entry: Entry = {
      toast: build(id, title, o, requested, {
        count: 1,
        revision: 1,
        state: 'visible',
        explicitId: o.id !== undefined,
      }),
      requested,
      holds: new Set(),
      sequence: ++sequence,
      hasData: hasDataIn(o.data),
      onClose: o.onClose,
      onRemove: o.onRemove,
    }
    entries.set(id, entry)
    set(entry, { ...entry.toast, state: initialState(entry) })
    restartTimer(entry)
    noteName(entry.toast.toaster)
    emit()
    return id
  }

  function dismiss(id?: string, reason: ToastCloseReason = 'programmatic') {
    const targets = id === undefined ? [...entries.values()] : [entries.get(id)]
    let changed = false
    for (const entry of targets) {
      if (entry && entry.toast.state !== 'closing') {
        close(entry, reason)
        changed = true
      }
    }
    if (changed) {
      promote()
      emit()
    }
  }

  function update(id: string, changes: ToastUpdate) {
    if (destroyed) return
    const entry = entries.get(id)
    if (!entry || entry.toast.state === 'closing') return

    const contentChanged = ['title', 'type', 'description', 'duration', 'action', 'actions'].some(
      (key) => key in changes
    )
    const next: Toast = { ...entry.toast }
    if (typeof changes.title === 'string') next.title = changes.title
    if (changes.type !== undefined) next.type = typeOf(changes.type)
    if ('description' in changes) next.description = stringOrNull(changes.description)
    if (changes.icon !== undefined) next.icon = iconOf(changes.icon)
    if (changes.image !== undefined) next.image = imageOf(changes.image)
    if (changes.progress !== undefined) next.progress = fraction(changes.progress)
    if (typeof changes.dismissible === 'boolean') next.dismissible = changes.dismissible
    if (changes.position !== undefined) next.position = positionOf(changes.position)
    if (changes.toaster !== undefined) next.toaster = stringOrNull(changes.toaster)
    if (changes.politeness !== undefined) next.politeness = changes.politeness
    if (changes.data !== undefined) {
      next.data = isRecord(changes.data) ? changes.data : {}
      entry.hasData = hasDataIn(changes.data)
    }
    if (changes.action !== undefined || changes.actions !== undefined) {
      next.actions = actionsOf(changes, dropped)
    }
    if (changes.onClose !== undefined) entry.onClose = changes.onClose
    if (changes.onRemove !== undefined) entry.onRemove = changes.onRemove
    if ('duration' in changes) entry.requested = requestedOf(changes.duration)
    if (contentChanged) {
      next.duration = resolveDuration(next, entry.requested)
      next.revision++
    }

    const moved = next.toaster !== entry.toast.toaster
    if (moved) noteName(next.toaster)
    set(entry, next)
    // A visible toast that moves to another toaster meets that toaster's
    // limit as a toast added there would; a queued one waits its turn.
    if (moved && next.state === 'visible') set(entry, { ...next, state: initialState(entry) })
    if (contentChanged) restartTimer(entry)
    else if (moved) sync(entry)
    // It leaves room for a queued toast of the toaster it left.
    if (moved) promote()
    emit()
  }

  function setPendingAction(id: string, index: number | null) {
    const entry = entries.get(id)
    if (!entry || entry.toast.state === 'closing' || entry.toast.pendingAction === index) return
    set(entry, { ...entry.toast, pendingAction: index })
    sync(entry)
    emit()
  }

  function runToastAction(id: string, index: number, event?: ActionClick) {
    if (destroyed) return
    const toast = entries.get(id)?.toast
    const action = toast?.actions[index]
    // What the toast's owner (the arrival toasts) adds to this run.
    const hooks = toast && action ? actionHooks.get(api)?.(toast as VisibleToast, index) : undefined
    const locked = hooks?.locked?.() === true
    const busy = (!!toast && toast.pendingAction !== null) || locked
    // As the reference: the browser opens a link its own way (new tab, new
    // window…), and the toast stays as it is.
    const claim = claimActionClick(action, event, busy)
    // The browser opens the link its own way; the toast's owner still hears of it.
    if (claim === 'browser') {
      action?.onFollow?.()
      hooks?.follow?.()
    }
    if (claim !== 'run' || locked) return
    if (!toast || !action || toast.state === 'closing' || toast.pendingAction !== null) return

    const run = {}
    const finish = () => {
      if (action.keepOpen) setPendingAction(id, null)
      else dismiss(id, 'action')
    }
    // A toast that replaced this one by its id, or was added again, starts
    // without a pending action and is not this run's to close, and neither
    // is a toast whose next run started.
    const settle = (succeeded: boolean) => {
      hooks?.settle?.(succeeded)
      if (actionRuns.get(id) !== run) return
      actionRuns.delete(id)
      if (entries.get(id)?.toast.pendingAction === index) {
        if (succeeded) finish()
        else setPendingAction(id, null)
      }
    }
    const saves = [action.save, hooks?.save].filter((fn) => fn !== undefined)
    const save = saves.length === 0 ? undefined : () => Promise.all(saves.map((fn) => fn()))

    hooks?.start?.()
    let outcome: ReturnType<typeof runAction>
    try {
      outcome = runAction(action, bindings, settle, toast, save)
    } catch (error) {
      hooks?.settle?.(false)
      throw error
    }
    if (outcome === 'pending') {
      actionRuns.set(id, run)
      setPendingAction(id, index)
    } else {
      hooks?.settle?.(outcome === 'done')
      if (outcome === 'done') finish()
    }
  }

  const replace = (
    id: string,
    type: ToastType,
    common: ToastOptions,
    input: ToastInput
  ): string => {
    const { title, ...rest } = typeof input === 'string' ? { title: input } : input
    return show(title, { ...common, type, ...rest, id })
  }

  const settleWith = <A>(
    id: string,
    type: ToastType,
    common: ToastOptions,
    input: ToastInput | ((argument: A) => ToastInput) | undefined,
    argument: A
  ) => {
    if (input !== undefined) {
      replace(id, type, common, typeof input === 'function' ? input(argument) : input)
    } else if (entries.get(id)?.toast.type === 'loading') {
      // A toast that already took the place of the loading toast, such as
      // one the server flashed with its id, stays.
      dismiss(id)
    }
  }

  function promise<T>(
    p: Promise<T> | (() => Promise<T>),
    { loading, success, error, ...common }: PromiseMessages<T>
  ): PromiseToast<T> {
    const id = replace(common.id ?? newId(), 'loading', common, loading)
    // A function that throws before returning its promise fails like a
    // rejection: the loading toast turns into the error toast.
    let started: Promise<T>
    try {
      started = Promise.resolve(typeof p === 'function' ? p() : p)
    } catch (reason) {
      started = Promise.reject(reason)
    }
    const result = started.then(
      (value) => {
        // fetch() also resolves with the response of a failed request.
        if (typeof Response !== 'undefined' && value instanceof Response && !value.ok) {
          settleWith(id, 'error', common, error, value)
        } else {
          settleWith(id, 'success', common, success, value)
        }
        return value
      },
      (reason: unknown) => {
        settleWith(id, 'error', common, error, reason)
        throw reason
      }
    )
    result.catch(() => {})
    return { id, unwrap: () => result }
  }

  function track<V extends TrackVisitOptions>(
    { loading, success, error, ...common }: TrackMessages,
    visit?: V
  ): V & VisitCallbacks {
    const own = (visit ?? {}) as Partial<VisitCallbacks>
    const id = common.id ?? newId()
    let settled = false
    return {
      ...(visit as V),
      onStart(event: unknown) {
        settled = false
        if (loading !== undefined) replace(id, 'loading', common, loading)
        own.onStart?.(event)
      },
      onProgress(progress: unknown) {
        // Inertia's `percentage` is 0 while the upload size is unknown, so
        // only `progress` (0..1, or undefined) counts.
        const value = (progress as { progress?: number } | null | undefined)?.progress
        if (loading !== undefined && value !== undefined) update(id, { progress: value })
        own.onProgress?.(progress)
      },
      onSuccess(page: unknown) {
        settled = true
        settleWith(id, 'success', common, success, page)
        own.onSuccess?.(page)
      },
      onError(errors: unknown) {
        settled = true
        settleWith(id, 'error', common, error, errors as Record<string, string>)
        own.onError?.(errors)
      },
      onFinish(event: unknown) {
        // Cancelled and interrupted visits.
        if (!settled) dismiss(id)
        own.onFinish?.(event)
      },
    }
  }

  let warned = false
  const warn = (what: string) => {
    if (warned) return
    warned = true
    console.warn(`[adonis-inertia-notifications] ignoring malformed toast payload (${what})`)
  }

  function fromHeaders(headers: Headers | Record<string, string>) {
    let value: string | null | undefined
    if (typeof Headers !== 'undefined' && headers instanceof Headers) {
      value = headers.get(TOASTS_HEADER)
    } else {
      const wanted = TOASTS_HEADER.toLowerCase()
      const record = headers as Record<string, string>
      const key = Object.keys(record).find((k) => k.toLowerCase() === wanted)
      value = key === undefined ? undefined : record[key]
    }
    if (value) receiveHeader(api, value, warn)
  }

  function pause(id?: string, reason = 'manual') {
    if (destroyed) return
    if (id !== undefined) {
      const target = entries.get(id)
      if (target && !target.holds.has(reason)) {
        target.holds.add(reason)
        sync(target)
        emit()
      }
      return
    }
    const wasRunning = pauses.size === 0
    pauses.add(reason)
    if (wasRunning) {
      entries.forEach(sync)
      emit()
    }
  }

  function resume(id?: string, reason = 'manual') {
    if (destroyed) return
    if (id !== undefined) {
      const target = entries.get(id)
      if (target?.holds.delete(reason)) {
        sync(target)
        emit()
      }
      return
    }
    if (pauses.delete(reason) && pauses.size === 0) {
      entries.forEach(sync)
      emit()
    }
  }

  function timer(id: string) {
    const t = entries.get(id)?.timer
    if (!t) return null
    const running = t.handle !== undefined
    return {
      duration: t.duration,
      remaining: running ? t.remaining - (now() - t.startedAt) : t.remaining,
      paused: !running,
    }
  }

  function configure(changes: Partial<ToastSettings>) {
    const defined = Object.entries(changes).filter(
      ([key, value]) => value !== undefined && key in DEFAULT_SETTINGS
    )
    settings = { ...settings, ...Object.fromEntries(defined) }
    if (changes.limit !== undefined) {
      promote()
      emit()
    }
  }

  function clear() {
    dismiss()
    for (const entry of [...entries.values()]) remove(entry)
    actionRuns.clear()
    if (nameCheck !== undefined) clearTimer(nameCheck)
    nameCheck = undefined
    unmountedNames.clear()
    emit()
  }

  function destroy() {
    clear()
    destroyed = true
    pauses.clear()
    delivered.clear()
  }

  const typed =
    (type: ToastType): Typed =>
    (title, o) =>
      show(title, { ...o, type })

  const api: ToastApi = {
    store: {
      subscribe(fn) {
        listeners.add(fn)
        return () => {
          listeners.delete(fn)
        }
      },
      getSnapshot: () => state,
      getServerSnapshot: () => SERVER_STATE,
    },
    show,
    default: typed('default'),
    info: typed('info'),
    success: typed('success'),
    warning: typed('warning'),
    error: typed('error'),
    loading: typed('loading'),
    update,
    dismiss,
    promise,
    track,
    fromHeaders,
    pause,
    resume,
    timer,
    runAction: runToastAction,
    configure,
    clear,
    destroy,
  }

  attachers.set(api, attach)
  lockers.set(api, (id, locked) => {
    const entry = entries.get(id)
    if (!entry || entry.toast.locked === locked) return
    set(entry, { ...entry.toast, locked })
    emit()
  })
  deliverers.set(api, (toast) => {
    if (!toast.explicit) {
      add(toast.title, { ...toast.options, id: undefined }, toast.options.id)
      return
    }
    add(toast.title, toast.options)
    for (const fn of [...(serverListeners.get(api) ?? [])]) fn(toast.options.id)
  })
  configure({ limit: opts.max, ...opts.settings })
  return api
}

interface ServerToast {
  explicit: boolean
  title: string
  options: ToastOptions & { id: string }
}

/** How each store takes a server toast: kept off `ToastApi`, it is not app-facing. */
const deliverers = new WeakMap<ToastApi, (toast: ServerToast) => void>()

/**
 * What the owner of a toast adds to a run of one of its actions, decided
 * when it is clicked: `locked` blocks it (as a running action does);
 * `start` runs before it, `settle` once it settled (or at once when it ran
 * at once); `save` stores its outcome once it succeeded (`runAction`'s
 * save); `follow` runs when a modified click left its link to the browser.
 */
export interface ToastActionHooks {
  locked?(): boolean
  start?(): void
  settle?(succeeded: boolean): void
  save?(): Promise<unknown>
  follow?(): void
}

type ActionHooksFor = (toast: VisibleToast, index: number) => ToastActionHooks | undefined

const actionHooks = new WeakMap<ToastApi, ActionHooksFor>()
const lockers = new WeakMap<ToastApi, (id: string, locked: boolean) => void>()

/**
 * Shows a toast as locked (or not): its notification runs an action
 * elsewhere. A no-op when nothing changes or no toast has that id. Internal.
 */
export function setToastLocked(api: ToastApi, id: string, locked: boolean): void {
  lockers.get(api)?.(id, locked)
}
const serverListeners = new WeakMap<ToastApi, Set<(id: string) => void>>()

/**
 * Lets one owner (the arrival toasts) add to the runs of toast actions.
 * Internal: not exported from the entries. Returns the disposer.
 */
export function setToastActionHooks(api: ToastApi, hooks: ActionHooksFor): () => void {
  actionHooks.set(api, hooks)
  return () => {
    if (actionHooks.get(api) === hooks) actionHooks.delete(api)
  }
}

/**
 * Calls `listener` with the id of each toast the server sent with an
 * explicit id (flash or header), once it is shown. Internal.
 */
export function onServerToast(api: ToastApi, listener: (id: string) => void): () => void {
  let set = serverListeners.get(api)
  if (!set) serverListeners.set(api, (set = new Set()))
  set.add(listener)
  return () => {
    set.delete(listener)
  }
}

/** Each store's `attach`, kept off `ToastApi` for the same reason. */
const attachers = new WeakMap<ToastApi, (name?: string | null) => () => void>()

/**
 * Records a mounted Toaster (or `useToasts`) showing the toasts of `name`
 * (`null` for the unnamed one) and returns how to record that it left. A
 * toast addressed to a name nothing shows is warned about once per name.
 * Internal: used by the Toaster and `useToasts`, not exported publicly.
 */
export function attachToaster(api: ToastApi, name?: string | null): () => void {
  return attachers.get(api)?.(name) ?? (() => {})
}

/**
 * A toast from the server (flash or header) as `show` arguments. These
 * payloads cross a trust boundary (apps can put anything in them), so each
 * field is coerced. Returns null when there is no usable id and title.
 */
function serverToast(value: unknown): ServerToast | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.title !== 'string') {
    return null
  }
  return {
    // A hand-made payload with an id and no flag means the id on purpose.
    explicit: value.explicitId !== false,
    title: value.title,
    options: {
      id: value.id,
      type: typeOf(value.type),
      description: stringOrNull(value.description),
      // Left out by the server to let the client pick its default; anything
      // unusable gets it too.
      duration: requestedOf(value.duration),
      actions: Array.isArray(value.actions) ? (value.actions as ToastActionInput[]) : [],
      icon: iconOf(value.icon),
      image: imageOf(value.image),
      progress: fraction(value.progress),
      dismissible: typeof value.dismissible === 'boolean' ? value.dismissible : true,
      position: positionOf(value.position),
      toaster: stringOrNull(value.toaster),
      data: isRecord(value.data) ? value.data : undefined,
    },
  }
}

/**
 * Shows each server toast. With an explicit id it replaces the open toast
 * with that id. Otherwise its id is a delivery id: the same delivery
 * arriving twice (flash and header) shows once, and an identical toast from
 * another delivery is counted ("×2").
 */
function receive(api: ToastApi, list: unknown, what: string, warn: (what: string) => void) {
  if (!Array.isArray(list)) return warn(what)
  const deliver = deliverers.get(api)
  for (const item of list) {
    const toast = serverToast(item)
    if (toast) deliver?.(toast)
    else warn(what)
  }
}

/** base64 of UTF-8 JSON; `atob` alone would garble accents. */
function decodeHeader(value: string): unknown {
  const binary = atob(value)
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes))
}

function receiveHeader(api: ToastApi, value: string, warn: (what: string) => void) {
  let decoded: unknown
  try {
    decoded = decodeHeader(value)
  } catch {
    return warn('header')
  }
  receive(api, decoded, 'header', warn)
}

/**
 * Feeds the store from flash data and from the toasts header of Inertia's
 * http responses. Malformed payloads are ignored, warning once.
 */
export function connectToastSources(
  api: ToastApi,
  bindings: InertiaBindings,
  flashKey: string
): () => void {
  let warned = false
  const warn = (what: string) => {
    if (warned) return
    warned = true
    console.warn(`[adonis-inertia-notifications] ignoring malformed toast payload (${what})`)
  }

  const offFlash = bindings.onFlash((flash) => {
    const slot = flash?.[flashKey]
    if (slot === undefined || slot === null) return
    const toasts = (slot as { toasts?: unknown }).toasts
    if (toasts === undefined) return
    receive(api, toasts, 'flash', warn)
  })

  const header = TOASTS_HEADER.toLowerCase()
  const offHttp = bindings.onHttpResponse((res) => {
    const value = res.headers[header]
    if (value) receiveHeader(api, value, warn)
  })

  return () => {
    offFlash()
    offHttp()
  }
}
