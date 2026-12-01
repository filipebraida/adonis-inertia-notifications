// Adapted from inertiaui/notifications (js/toast.ts, error toasts), MIT, © Protone Media B.V.
import { TOASTS_HEADER } from '../../wire.js'
import { trans, type TranslationKey } from '../ui/translations.js'
import type { HttpResponseLike, InertiaBindings } from './inertia.js'
import type { ToastApi } from './toast_store.js'

/** The statuses with a text of their own; `default` covers the other 5xx. */
export type ErrorToastKey = 403 | 419 | 429 | 500 | 503 | 'network' | 'default'

/**
 * Toasts for failed requests, in place of Inertia's error dialog. Off by
 * default (`false` or unset); `true` turns them on with the `error_toast_`
 * translations, and an object turns them on with changes: a string replaces
 * the text of a status (title only), `false` leaves that status to Inertia.
 */
export type ErrorToastsOption = boolean | Partial<Record<ErrorToastKey, string | false>>

/** The translations behind each key; 500, 503 and `default` share the server error text. */
const TEXTS: Record<ErrorToastKey, { title: TranslationKey; description?: TranslationKey }> = {
  403: { title: 'error_toast_403' },
  419: { title: 'error_toast_419', description: 'error_toast_419_description' },
  429: { title: 'error_toast_429', description: 'error_toast_429_description' },
  500: { title: 'error_toast_5xx', description: 'error_toast_5xx_description' },
  503: { title: 'error_toast_5xx', description: 'error_toast_5xx_description' },
  default: { title: 'error_toast_5xx', description: 'error_toast_5xx_description' },
  network: { title: 'error_toast_network', description: 'error_toast_network_description' },
}

/**
 * The key that covers a status, or null for a status left to Inertia. As
 * in the reference, only 403, 419, 429 and the server errors are covered:
 * a 404 or a bare 409 keeps Inertia's behaviour, and a 422 is a validation
 * answer the form shows next to its fields.
 */
function keyOf(status: number): ErrorToastKey | null {
  if (status === 403 || status === 419 || status === 429 || status === 500 || status === 503) {
    return status
  }
  return status >= 500 && status <= 599 ? 'default' : null
}

interface ErrorToastContent {
  /**
   * The toast's stable id, one per text: the translation key for the
   * built-in texts (500, 503 and other 5xx share one toast), the string
   * itself for a custom one.
   */
  id: string
  title: string
  description: string | null
}

/**
 * The toast for a key, or null when the option leaves it to Inertia. 500 and
 * 503 fall back to `default` when not set, so `default: false` turns off
 * every server error that was not given a string of its own. Translations are read at the time of
 * the failure, so `setTranslations()` called after init still applies.
 */
function contentOf(
  key: ErrorToastKey,
  overrides: Exclude<ErrorToastsOption, boolean>
): ErrorToastContent | null {
  let override = overrides[key]
  if (override === undefined && (key === 500 || key === 503)) override = overrides.default
  if (override === false) return null
  if (typeof override === 'string') {
    return { id: `custom:${override}`, title: override, description: null }
  }
  const texts = TEXTS[key]
  const description = texts.description ? trans(texts.description) : ''
  return {
    id: texts.title,
    title: trans(texts.title),
    description: description === '' ? null : description,
  }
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
    const key = keyOf(res.status)
    return key === null ? null : contentOf(key, overrides)
  }

  const show = (content: ErrorToastContent) =>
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
