// Adapted from inertiaui/notifications (js/toast.ts, error toasts), MIT, © Protone Media B.V.
import { TOASTS_HEADER } from '../../wire.js'
import { registerDefaults, trans, type TranslationKey } from '../ui/translations.js'
import { TOASTS_TRANSLATIONS } from '../ui/translations/toasts.js'
import type { HttpResponseLike, InertiaBindings } from './inertia.js'
import type { ToastApi } from './toast_store.js'

/**
 * A key of the `errorToasts` option: an HTTP status (403, 419 and 429 have
 * built-in texts), `default` (server errors without an entry) or `network`
 * (no answer).
 */
export type ErrorToastKey = 403 | 419 | 429 | 'network' | 'default' | (number & {})

/** A title, with an optional description, for one status. */
export interface ErrorToastContent {
  title: string
  description?: string | null
}

/**
 * Toasts for failed requests, in place of Inertia's error dialog. Off by
 * default; `true` uses the `error_toast_` translations, and an object
 * overrides per status (a title or `{ title, description }`; `false` leaves
 * that status to Inertia).
 */
export type ErrorToastsOption = boolean | ErrorToastMessages

/** One status's entry: a title, a title with a description, or `false` (left to Inertia). */
export type ErrorToastEntry = string | ErrorToastContent | false

/** The `errorToasts` object: entries by HTTP status, plus `network` and `default`. */
export type ErrorToastMessages = { [status: number]: ErrorToastEntry | undefined } & {
  network?: ErrorToastEntry
  default?: ErrorToastEntry
}

type Overrides = Exclude<ErrorToastsOption, boolean>
type BuiltInKey = 403 | 419 | 429 | 'network' | 'default'

/** The translations behind each built-in key. */
const TEXTS: Record<BuiltInKey, { title: TranslationKey; description?: TranslationKey }> = {
  403: { title: 'error_toast_403' },
  419: { title: 'error_toast_419', description: 'error_toast_419_description' },
  429: { title: 'error_toast_429', description: 'error_toast_429_description' },
  default: { title: 'error_toast_5xx', description: 'error_toast_5xx_description' },
  network: { title: 'error_toast_network', description: 'error_toast_network_description' },
}

interface ShownContent {
  /** Stable id, one per text: the translation key, or the title for a custom one. */
  id: string
  title: string
  description: string | null
}

/** A key's own entry, read without the prototype (`constructor` is no status). */
const entryOf = (overrides: Overrides, key: ErrorToastKey) =>
  Object.hasOwn(overrides, key) ? overrides[key] : undefined

/** The built-in text of a key, read from the translations at the time of the failure. */
function builtIn(key: BuiltInKey): ShownContent {
  const texts = TEXTS[key]
  const description = texts.description ? trans(texts.description) : ''
  return {
    id: texts.title,
    title: trans(texts.title),
    description: description === '' ? null : description,
  }
}

/** The text an entry of the option asks for, or null for `false` (or nothing usable). */
function custom(entry: ErrorToastEntry): ShownContent | null {
  if (entry === false) return null
  if (typeof entry === 'string') return { id: `custom:${entry}`, title: entry, description: null }
  if (typeof entry?.title !== 'string') return null
  return {
    id: `custom:${entry.title}`,
    title: entry.title,
    description: typeof entry.description === 'string' ? entry.description : null,
  }
}

/**
 * The toast for a status, or null for one left to Inertia. The status's own
 * entry wins (even `false`); otherwise 403, 419 and 429 use their built-in
 * text and other 5xx use `default`. Anything else (a 404, a 422 shown by
 * the form) is left to Inertia.
 */
function contentOf(status: number | 'network', overrides: Overrides): ShownContent | null {
  const own = entryOf(overrides, status)
  if (own !== undefined) return custom(own)
  if (status === 'network') return builtIn('network')
  if (status === 403 || status === 419 || status === 429) return builtIn(status)
  if (status < 500 || status > 599) return null
  const fallback = entryOf(overrides, 'default')
  return fallback === undefined ? builtIn('default') : custom(fallback)
}

/**
 * Shows an error toast when a request through Inertia's http client fails
 * (visits, `useHttp`, the `http` helpers). The inbox's own requests are
 * left out; the store exposes their failures in `error`.
 *
 * The toast comes from the http client's failure, once per request;
 * Inertia's `httpException` event (visits only) just decides whether the
 * dialog stays away. Each text has a stable id, so a repeat updates the
 * open toast.
 */
export function connectErrorToasts(
  toast: ToastApi,
  bindings: InertiaBindings,
  option: ErrorToastsOption | undefined
): () => void {
  registerDefaults(TOASTS_TRANSLATIONS)
  if (option === undefined || option === false) return () => {}
  const overrides = option === true ? {} : option
  const header = TOASTS_HEADER.toLowerCase()

  /** The toast a response stands for, or null when it is left alone. */
  const forResponse = (res: HttpResponseLike) => {
    // An Inertia page with an error status is the app's own error page.
    if (res.headers['x-inertia']) return null
    return contentOf(res.status, overrides)
  }

  const show = (content: ShownContent) =>
    toast.error(content.title, {
      id: `error-toast:${content.id}`,
      description: content.description,
    })

  const offFailure = bindings.onRequestFailure((failure) => {
    const content =
      failure.type === 'network' ? contentOf('network', overrides) : forResponse(failure.response)
    // Toasts the server sent with the failure replace the error toast.
    if (content && !(failure.type === 'response' && failure.response.headers[header])) {
      show(content)
    }
  })

  // The dialog stays away for every status covered, even when server toasts replaced ours.
  const offException = bindings.onHttpException((res) => (forResponse(res) ? false : undefined))

  return () => {
    offFailure()
    offException()
  }
}
