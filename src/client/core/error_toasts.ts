// Adapted from inertiaui/notifications (js/toast.ts, error toasts), MIT, © Protone Media B.V.
import { TOASTS_HEADER } from '../../wire.js'
import { trans, type TranslationKey } from '../ui/translations.js'
import type { HttpResponseLike, InertiaBindings } from './inertia.js'
import type { ToastApi } from './toast_store.js'

/** The statuses with a text of their own; `default` covers the other 5xx. */
export type ErrorToastKey = 403 | 419 | 429 | 500 | 503 | 'network' | 'default'

/**
 * Toasts for failed Inertia visits, in place of Inertia's error dialog.
 * On by default with the `error_toast_` translations. A string replaces the
 * text of a status (title only); `false` leaves that status to Inertia, and
 * `false` for the whole option turns error toasts off.
 */
export type ErrorToastsOption = false | Partial<Record<ErrorToastKey, string | false>>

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
  key: ErrorToastKey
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
  overrides: Exclude<ErrorToastsOption, false>
): ErrorToastContent | null {
  let override = overrides[key]
  if (override === undefined && (key === 500 || key === 503)) override = overrides.default
  if (override === false) return null
  if (typeof override === 'string') return { key, title: override, description: null }
  const texts = TEXTS[key]
  const description = texts.description ? trans(texts.description) : ''
  return {
    key,
    title: trans(texts.title),
    description: description === '' ? null : description,
  }
}

/**
 * Shows an error toast when an Inertia visit fails. Only visits: the inbox
 * goes through Inertia's http client directly and exposes its failures in
 * the store's `error`, and `httpException`/`networkError` are router
 * events that such requests never fire.
 *
 * Each kind has a stable id, so a failure repeated while its toast is open
 * updates that toast instead of stacking another.
 */
export function connectErrorToasts(
  toast: ToastApi,
  bindings: InertiaBindings,
  option: ErrorToastsOption | undefined
): () => void {
  if (option === false) return () => {}
  const overrides = option ?? {}
  const header = TOASTS_HEADER.toLowerCase()

  const show = (content: ErrorToastContent) =>
    toast.error(content.title, {
      id: `error-toast:${content.key}`,
      description: content.description,
    })

  const offHttp = bindings.onHttpException((res: HttpResponseLike) => {
    // An Inertia page with an error status is the app's own error page:
    // cancelling would stop Inertia from rendering it.
    if (res.headers['x-inertia']) return
    const key = keyOf(res.status)
    const content = key === null ? null : contentOf(key, overrides)
    if (!content) return
    // Toasts the server sent with the failure (already shown from the
    // response header) take the place of the error toast; the dialog still
    // stays away.
    if (!res.headers[header]) show(content)
    return false
  })

  const offNetwork = bindings.onNetworkError(() => {
    const content = contentOf('network', overrides)
    if (content) show(content)
    // Not cancelled: there is no dialog to replace, and cancelling would also
    // skip Inertia's handling of a failed prefetch.
  })

  return () => {
    offHttp()
    offNetwork()
  }
}
