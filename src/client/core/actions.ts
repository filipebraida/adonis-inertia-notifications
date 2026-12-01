import type { ActionData } from '../../wire.js'
import { isSafeUrl } from '../../url_rule.js'
import type { InertiaBindings } from './inertia.js'

/** `about:blank` pages (some test and sandbox contexts) have no usable origin. */
function currentOrigin(): string {
  const href = window.location.href
  return new URL(/^https?:/.test(href) ? href : 'http://localhost/').origin
}

/**
 * Whether an Inertia visit can reach the url. Inertia visits are XHRs, so
 * another origin (or a mailto:/tel: link) has to be a plain navigation.
 */
function isSameOrigin(url: string): boolean {
  if (url.startsWith('/')) return true
  try {
    return new URL(url).origin === currentOrigin()
  } catch {
    return false
  }
}

/**
 * Runs an action the user clicked. The DOM is only touched here, never at
 * import time, so the module stays SSR-safe.
 */
export function runAction(action: ActionData, bindings: InertiaBindings): void {
  if (action.event) {
    window.dispatchEvent(new CustomEvent(action.event, { detail: action.payload }))
    return
  }
  if (!action.url) return
  // Client-created toasts bypass the server's url vetting, so the same rule
  // runs again here: `javascript:` and `data:` urls must never run.
  if (!isSafeUrl(action.url)) {
    console.warn('[adonis-inertia-notifications] refusing action with an unsafe url')
    return
  }
  if (action.external || action.newTab) {
    // `noopener` so the opened page cannot reach back through window.opener.
    window.open(action.url, action.newTab ? '_blank' : '_self', 'noopener')
    return
  }
  if (!isSameOrigin(action.url)) {
    // A GET navigation: method and data only make sense for a visit.
    window.location.assign(action.url)
    return
  }
  bindings.visit(action.url, { method: action.method, data: action.data })
}
