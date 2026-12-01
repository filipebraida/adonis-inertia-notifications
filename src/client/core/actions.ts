import type { ActionData } from '../../wire.js'
import type { InertiaBindings } from './inertia.js'

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:'])

/** `about:blank` pages (some test and sandbox contexts) cannot resolve relative urls. */
function baseHref(): string {
  const href = window.location.href
  return /^https?:/.test(href) ? href : 'http://localhost/'
}

/**
 * Client-created toasts bypass the server's url vetting, so the scheme is
 * checked again here: `javascript:` and `data:` urls must never run.
 */
function isSafeActionUrl(url: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(url)) return false
  try {
    return ALLOWED_PROTOCOLS.has(new URL(url, baseHref()).protocol)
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
  if (!isSafeActionUrl(action.url)) {
    console.warn('[notifications] refusing action with an unsafe url')
    return
  }
  if (action.external || action.newTab) {
    // `noopener` so the opened page cannot reach back through window.opener.
    window.open(action.url, action.newTab ? '_blank' : '_self', 'noopener')
    return
  }
  bindings.visit(action.url, { method: action.method, data: action.data })
}
