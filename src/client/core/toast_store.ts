import type { ActionData, ToastData, ToastPosition } from '../../wire.js'
import { isImageUrl } from '../../url_rule.js'
import { TOASTS_HEADER } from '../../wire.js'
import type { InertiaBindings } from './inertia.js'
import { createStore, type ExternalStore } from './store.js'

export interface ToastState {
  toasts: ToastData[]
}

export interface ToastOptions {
  description?: string
  duration?: number | null
}

export interface ToastApi {
  store: ExternalStore<ToastState>
  show(t: Partial<ToastData> & { title: string }): string
  success(title: string, opts?: ToastOptions): string
  info(title: string, opts?: ToastOptions): string
  warning(title: string, opts?: ToastOptions): string
  error(title: string, opts?: ToastOptions): string
  dismiss(id?: string): void
  pause(id: string): void
  resume(id: string): void
}

export interface ToastApiOptions {
  /** Maximum visible toasts; the oldest leaves first. Defaults to 5. */
  max?: number
  /** Clock and timers are injectable so tests do not depend on real time. */
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

const DEFAULT_DURATION = 5000

/** Stable reference: `getServerSnapshot` must not return a new object each call. */
const SERVER_STATE: ToastState = Object.freeze({ toasts: [] }) as ToastState

let counter = 0
function newId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  counter += 1
  return `t-${counter}-${Math.random().toString(36).slice(2, 10)}`
}

export function createToastApi(opts: ToastApiOptions = {}): ToastApi {
  const max = opts.max ?? 5
  const now = opts.now ?? Date.now
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))

  const core = createStore<ToastState>({ toasts: [] }, SERVER_STATE)

  // Timer bookkeeping per toast: the handle while running, the time left
  // while paused, and when the current run started.
  const timers = new Map<string, { handle: unknown; startedAt: number; remaining: number }>()
  const paused = new Map<string, number>()

  function stopTimer(id: string) {
    const t = timers.get(id)
    if (t) clearTimer(t.handle)
    timers.delete(id)
  }

  function forget(id: string) {
    stopTimer(id)
    paused.delete(id)
  }

  function startTimer(id: string, ms: number) {
    stopTimer(id)
    const handle = setTimer(() => {
      timers.delete(id)
      dismiss(id)
    }, ms)
    timers.set(id, { handle, startedAt: now(), remaining: ms })
  }

  function dismiss(id?: string) {
    if (id === undefined) {
      for (const t of core.get().toasts) forget(t.id)
      core.set({ toasts: [] })
      return
    }
    forget(id)
    const toasts = core.get().toasts
    if (toasts.some((t) => t.id === id)) core.set({ toasts: toasts.filter((t) => t.id !== id) })
  }

  function show(input: Partial<ToastData> & { title: string }): string {
    const duration = input.duration === undefined ? DEFAULT_DURATION : input.duration
    const toast: ToastData = {
      id: input.id ?? newId(),
      type: input.type ?? 'info',
      title: input.title,
      description: input.description ?? null,
      duration,
      actions: input.actions ?? [],
      icon: input.icon ?? null,
      image: input.image ?? null,
      progress: input.progress ?? null,
      dismissible: input.dismissible ?? true,
      position: input.position ?? null,
      toaster: input.toaster ?? null,
      data: input.data ?? {},
    }
    forget(toast.id)
    let toasts = [...core.get().toasts.filter((t) => t.id !== toast.id), toast]
    while (toasts.length > max) {
      forget(toasts[0].id)
      toasts = toasts.slice(1)
    }
    core.set({ toasts })
    if (duration !== null) startTimer(toast.id, duration)
    return toast.id
  }

  function pause(id: string) {
    const t = timers.get(id)
    if (!t) return
    paused.set(id, Math.max(0, t.remaining - (now() - t.startedAt)))
    stopTimer(id)
  }

  function resume(id: string) {
    const left = paused.get(id)
    if (left === undefined) return
    paused.delete(id)
    startTimer(id, left)
  }

  const typed =
    (type: ToastData['type']) =>
    (title: string, o: ToastOptions = {}) =>
      show({ title, type, ...o })

  return {
    store: core.store,
    show,
    success: typed('success'),
    info: typed('info'),
    warning: typed('warning'),
    error: typed('error'),
    dismiss,
    pause,
    resume,
  }
}

/** Same rule as the server: built-in or custom, a plain identifier. */
const TYPE_PATTERN = /^[a-z][a-z0-9-]*$/

const POSITIONS: readonly string[] = [
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
]

const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/**
 * Flash and header payloads cross a trust boundary (apps can put anything
 * in them), so each field is coerced to what the UI expects.
 * Returns null when there is no usable id and title.
 */
function normalizeToast(value: unknown): ToastData | null {
  if (typeof value !== 'object' || value === null) return null
  const t = value as Record<string, unknown>
  if (typeof t.id !== 'string' || typeof t.title !== 'string') return null
  // The server leaves the duration out when the toast did not set one, to
  // let the client pick its default; anything unusable gets it too.
  const duration =
    t.duration === null
      ? null
      : typeof t.duration === 'number' && Number.isFinite(t.duration) && t.duration >= 0
        ? t.duration
        : DEFAULT_DURATION
  const progress =
    typeof t.progress === 'number' && Number.isFinite(t.progress)
      ? Math.min(1, Math.max(0, t.progress))
      : null
  const data =
    typeof t.data === 'object' && t.data !== null && !Array.isArray(t.data)
      ? (t.data as Record<string, unknown>)
      : {}
  return {
    id: t.id,
    type: typeof t.type === 'string' && TYPE_PATTERN.test(t.type) ? t.type : 'info',
    title: t.title,
    description: stringOrNull(t.description),
    duration,
    icon: stringOrNull(t.icon),
    // Same rule as the server: rooted paths and http(s) only.
    image: typeof t.image === 'string' && isImageUrl(t.image) ? t.image : null,
    progress,
    dismissible: typeof t.dismissible === 'boolean' ? t.dismissible : true,
    position: POSITIONS.includes(t.position as string) ? (t.position as ToastPosition) : null,
    toaster: stringOrNull(t.toaster),
    data,
    actions: Array.isArray(t.actions)
      ? (t.actions.filter(
          (a) => typeof a === 'object' && a !== null && typeof (a as ActionData).label === 'string'
        ) as ActionData[])
      : [],
  }
}

/** base64 of UTF-8 JSON; `atob` alone would garble accents. */
function decodeHeader(value: string): unknown {
  const binary = atob(value)
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes))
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
    console.warn(`[notifications] ignoring malformed toast payload (${what})`)
  }
  const add = (list: unknown, what: string) => {
    if (!Array.isArray(list)) return warn(what)
    for (const item of list) {
      const toast = normalizeToast(item)
      if (toast) api.show(toast)
      else warn(what)
    }
  }

  const offFlash = bindings.onFlash((flash) => {
    const slot = flash?.[flashKey]
    if (slot === undefined || slot === null) return
    const toasts = (slot as { toasts?: unknown }).toasts
    if (toasts === undefined) return
    add(toasts, 'flash')
  })

  const header = TOASTS_HEADER.toLowerCase()
  const offHttp = bindings.onHttpResponse((res) => {
    const value = res.headers[header]
    if (!value) return
    let decoded: unknown
    try {
      decoded = decodeHeader(value)
    } catch {
      return warn('header')
    }
    add(decoded, 'header')
  })

  return () => {
    offFlash()
    offHttp()
  }
}
