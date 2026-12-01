// Adapted from inertiaui/notifications (js/actions.ts), MIT, © Protone Media B.V.
import type { ActionData } from '../../wire.js'
import { isSafeUrl } from '../../url_rule.js'
import type { InertiaBindings, VisitOptions } from './inertia.js'

/**
 * An action as the client runs it: the wire shape, plus an optional callback
 * for actions created in the browser. `target` is what the callback gets
 * (the toast, for a toast action).
 */
export type RunnableAction = ActionData & { onClick?: (target: never) => unknown }

/** What running an action did: finished at once, still running (a visit or a promise), or refused. */
export type ActionOutcome = 'done' | 'pending' | 'failed'

/** `about:blank` pages (some test and sandbox contexts) have no usable origin. */
function currentUrl(): URL {
  const href = window.location.href
  return new URL(/^https?:/.test(href) ? href : 'http://localhost/')
}

/**
 * Whether an Inertia visit can reach the url. Inertia visits are XHRs, so
 * another origin (or a mailto:/tel: link) has to be a plain navigation.
 */
function isSameOrigin(url: string): boolean {
  if (url.startsWith('/')) return true
  try {
    return new URL(url).origin === currentUrl().origin
  } catch {
    return false
  }
}

/**
 * Whether the page a visit lands on is the one the browser shows now, such
 * as after a redirect back. Compares origin, path and query, ignoring the
 * hash and the order of the query's keys (the server may sort them, while
 * Inertia's infinite scroll appends its page key last).
 */
export function landsOnCurrentPage(page: { url: string }): boolean {
  const current = currentUrl()
  const destination = new URL(page.url, current)
  for (const url of [current, destination]) {
    url.hash = ''
    url.searchParams.sort()
  }
  return destination.href === current.href
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof (value as PromiseLike<unknown> | null)?.then === 'function'

/**
 * Runs an action the user clicked: dispatches its event, calls its callback,
 * and visits or loads its url. The DOM is only touched here, never at import
 * time, so the module stays SSR-safe.
 *
 * Returns `pending` while a callback's promise or an Inertia visit runs, and
 * `onSettled` then reports whether it succeeded; `done` when it ran at once;
 * `failed` when it could not run (an unsafe url, or another method than GET
 * without Inertia bindings, since the browser loads urls only with GET).
 */
export function runAction(
  action: RunnableAction,
  bindings: InertiaBindings | null | undefined,
  onSettled?: (succeeded: boolean) => void,
  target?: unknown
): ActionOutcome {
  if (action.event) {
    window.dispatchEvent(new CustomEvent(action.event, { detail: action.payload }))
  }

  const result = action.onClick?.(target as never)
  if (isThenable(result)) {
    result.then(
      () => onSettled?.(true),
      () => onSettled?.(false)
    )
    return 'pending'
  }

  if (!action.url) return 'done'
  // Client-created toasts bypass the server's url vetting, so the same rule
  // runs again here: `javascript:` and `data:` urls must never run.
  if (!isSafeUrl(action.url)) {
    console.warn('[adonis-inertia-notifications] refusing action with an unsafe url')
    return 'failed'
  }

  const method = action.method ?? 'get'
  // The browser loads a url only with GET, so another method (and its data)
  // always needs an Inertia visit, even with `external` or `newTab`.
  if (
    method === 'get' &&
    (action.external || action.newTab || !bindings || !isSameOrigin(action.url))
  ) {
    if (action.external || action.newTab) {
      // `noopener` so the opened page cannot reach back through window.opener.
      window.open(action.url, action.newTab ? '_blank' : '_self', 'noopener')
    } else {
      window.location.assign(action.url)
    }
    return 'done'
  }
  if (!bindings) return 'failed'

  const options: VisitOptions = { method, data: action.data }
  // `null` means the action did not choose. Like an Undo that redirects
  // back, a change that lands on the page the user is on keeps its state and
  // scroll position; a GET visit starts fresh, like following a link. An
  // explicit boolean always wins.
  const preserve = method === 'get' ? undefined : landsOnCurrentPage
  const preserveScroll = action.preserveScroll ?? preserve
  const preserveState = action.preserveState ?? preserve
  if (preserveScroll !== undefined) options.preserveScroll = preserveScroll
  if (preserveState !== undefined) options.preserveState = preserveState
  if (action.only) options.only = action.only

  let succeeded = false
  options.onSuccess = () => {
    succeeded = true
  }
  // Inertia calls onFinish for every visit, cancelled and failed ones included.
  options.onFinish = () => onSettled?.(succeeded)
  bindings.visit(action.url, options)
  return 'pending'
}
