import type { ActionData } from '../../wire.js'
import type { InertiaBindings } from './inertia.js'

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
  if (action.external || action.newTab) {
    // `noopener` so the opened page cannot reach back through window.opener.
    window.open(action.url, action.newTab ? '_blank' : '_self', 'noopener')
    return
  }
  bindings.visit(action.url, { method: action.method, data: action.data })
}
