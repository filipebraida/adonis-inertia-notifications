// Adapted from inertiaui/notifications (js/toast.ts, error toasts), MIT, © Protone Media B.V.
import { TOASTS_HEADER } from '../../wire.js'
import { trans, type TranslationKey } from '../ui/translations.js'
import type { HttpResponseLike, InertiaBindings } from './inertia.js'
import type { ToastApi } from './toast_store.js'

/**
 * A key of the `errorToasts` option: any HTTP status (403, 419 and 429 have
 * a built-in text; any other, such as `404`, is covered once given an
 * entry), `default` (every server error without an entry of its own, 500
 * and 503 included) or `network` (no answer).
 */
export type ErrorToastKey = 403 | 419 | 429 | 'network' | 'default' | (number & {})

/** A title, with an optional description, for one status. */
export interface ErrorToastContent {
  title: string
  description?: string | null
}

/**
 * Toasts for failed requests, in place of Inertia's error dialog. Off by
 * default (`false` or unset); `true` turns them on with the `error_toast_`
 * translations, and an object turns them on with changes: a string (the
 * title) or `{ title, description }` replaces the text of a status or adds
 * one, `false` leaves that status to Inertia.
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

/** The translations behind each built-in key; `default` is every server error's (500 and 503 too). */
const TEXTS: Record<BuiltInKey, { title: TranslationKey; description?: TranslationKey }> = {
  403: { title: 'error_toast_403' },
  419: { title: 'error_toast_419', description: 'error_toast_419_description' },
  429: { title: 'error_toast_429', description: 'error_toast_429_description' },
  default: { title: 'error_toast_5xx', description: 'error_toast_5xx_description' },
  network: { title: 'error_toast_network', description: 'error_toast_network_description' },
}

interface ShownContent {
  /**
   * The toast's stable id, one per text: the translation key for the
   * built-in texts (500, 503 and other 5xx share one toast), the title
   * itself for a custom one.
   */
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
 * The toast for a status, or null for a status left to Inertia. As in the
 * reference: the status's own entry wins (`false` included, even where
 * `default` would cover it); otherwise 403, 419 and 429 have their
 * built-in text, and every server error (500 and 503 included) has
 * `default`'s.
 * Anything else (a 404, a bare 409, a 422 the form shows next to its
 * fields) is left to Inertia unless the option names it.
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
 * Shows an error toast when a request through Inertia's http client fails:
 * visits, `useHttp` and the `http` helpers. The inbox's own requests are
 * left out by the bindings; the store exposes their failures in `error`.
 *
 * As in the reference, showing and cancelling are split: the toast comes
 * from the http client's failure (once per request, visits included), and
 * Inertia's `httpException` router event, fired for visits only, just
 * decides whether the dialog stays away. A visit therefore never toasts twice.
 *
 * Each text has a stable id, so a failure repeated while its toast is open
 * updates that toast instead of stacking another.
 */
export function connectErrorToasts(
  toast: ToastApi,
  bindings: InertiaBindings,
  option: ErrorToastsOption | undefined
): () => void {
  if (option === undefined || option === false) return () => {}
  const overrides = option === true ? {} : option
  const header = TOASTS_HEADER.toLowerCase()

  /** The toast a response stands for, or null when it is left alone. */
  const forResponse = (res: HttpResponseLike) => {
    // An Inertia page with an error status is the app's own error page:
    // Inertia renders it, and cancelling would stop that.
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
    // Toasts the server sent with the failure (shown from the response
    // header) take the place of the error toast.
    if (content && !(failure.type === 'response' && failure.response.headers[header])) {
      show(content)
    }
  })

  // The dialog stays away for every status the error toasts cover, also
  // when the server's own toasts took the error toast's place.
  const offException = bindings.onHttpException((res) => (forResponse(res) ? false : undefined))

  return () => {
    offFailure()
    offException()
  }
}
