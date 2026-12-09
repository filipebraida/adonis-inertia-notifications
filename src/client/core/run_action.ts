// Adapted from inertiaui/notifications (js/actions.ts), MIT, © Protone Media B.V.
// Running a clicked action, with no store behind it: the toasts and the inbox both use it.
import type { ActionData } from '../../wire.js'
import { isSafeUrl } from '../../url_rule.js'
import type { InertiaBindings, VisitOptions } from './inertia.js'

/**
 * An action as the client runs it: the wire shape plus an optional callback
 * for browser-created actions, which receives `target` (the toast).
 */
export type RunnableAction = ActionData & { onClick?: (target: never) => unknown }

/** `done` ran at once, `pending` is still running (a visit or a promise), `failed` was refused. */
export type ActionOutcome = 'done' | 'pending' | 'failed'

/** `about:blank` pages (some test and sandbox contexts) have no usable origin. */
function currentUrl(): URL {
  const href = window.location.href
  return new URL(/^https?:/.test(href) ? href : 'http://localhost/')
}

/** Inertia visits are XHRs, so another origin (or mailto:/tel:) needs a plain navigation. */
function isSameOrigin(url: string): boolean {
  if (url.startsWith('/')) return true
  try {
    return new URL(url).origin === currentUrl().origin
  } catch {
    return false
  }
}

/**
 * Whether the page a visit lands on is the one shown now (a redirect back).
 * Ignores the hash and the order of the query keys, which the server may sort.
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

/** How long a link that leaves this tab waits for its result to save. */
const SAVE_BEFORE_LEAVING = 1500

/** Leaves once the save settled, as a request may be lost on unload, or after a timeout. */
function leaveAfterSave(saving: Promise<unknown>, leave: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const go = () => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    leave()
  }
  timer = setTimeout(go, SAVE_BEFORE_LEAVING)
  void saving.then(go, go)
}

/**
 * Runs an action the user clicked: dispatches its event, calls its callback,
 * and visits or loads its url. Touches the DOM only when called, so the
 * module is SSR-safe.
 *
 * Returns `pending` while a callback's promise or an Inertia visit runs
 * (`onSettled` then reports success), `done` when it ran at once, and
 * `failed` when it could not run (an unsafe url, or a non-GET method
 * without Inertia bindings).
 *
 * `save` stores the action's result once it succeeded (see `runItemAction`).
 * A url loading in this tab waits for it, 1.5 s at most; a new tab opens
 * first so it stays within the click.
 */
export function runAction(
  action: RunnableAction,
  bindings: InertiaBindings | null | undefined,
  onSettled?: (succeeded: boolean) => void,
  target?: unknown,
  save?: () => Promise<unknown>
): ActionOutcome {
  if (action.event) {
    window.dispatchEvent(new CustomEvent(action.event, { detail: action.payload }))
  }

  const result = action.onClick?.(target as never)
  if (isThenable(result)) {
    result.then(
      () => {
        void save?.()
        onSettled?.(true)
      },
      () => onSettled?.(false)
    )
    return 'pending'
  }

  if (!action.url) {
    void save?.()
    return 'done'
  }
  // Client-created toasts bypass the server's url vetting.
  if (!isSafeUrl(action.url)) {
    console.warn('[adonis-inertia-notifications] refusing action with an unsafe url')
    return 'failed'
  }

  const method = action.method ?? 'get'
  // The browser loads urls only with GET; other methods need an Inertia visit.
  if (
    method === 'get' &&
    (action.external || action.newTab || !bindings || !isSameOrigin(action.url))
  ) {
    const url = action.url
    if (action.newTab) {
      window.open(url, '_blank', 'noopener')
      void save?.()
      return 'done'
    }
    const leave = () => {
      if (action.external) window.open(url, '_self', 'noopener')
      else window.location.assign(url)
    }
    const saving = save?.()
    if (saving) leaveAfterSave(saving, leave)
    else leave()
    return 'done'
  }
  if (!bindings) return 'failed'

  const options: VisitOptions = { method, data: action.data }
  // Unless the action chose, a change that lands back on the current page
  // (like an Undo) keeps state and scroll; a GET visit starts fresh.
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
  options.onFinish = () => {
    if (succeeded) void save?.()
    onSettled?.(succeeded)
  }
  bindings.visit(action.url, options)
  return 'pending'
}

/** A plain link action, so `open()` follows the url rule and visit logic of every action. */
export function linkTo(url: string): ActionData {
  return {
    label: '',
    url,
    method: 'get',
    data: null,
    external: false,
    newTab: false,
    event: null,
    payload: null,
    preserveScroll: null,
    preserveState: null,
    only: null,
    keepOpen: false,
    altText: null,
    result: null,
  }
}
