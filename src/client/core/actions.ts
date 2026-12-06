// Adapted from inertiaui/notifications (js/actions.ts), MIT, © Protone Media B.V.
import type { ActionData, InboxItem } from '../../wire.js'
import { isSafeUrl } from '../../url_rule.js'
import { listedItem, setPendingAction, type InboxApi } from './inbox_store.js'
import { claimActionClick, type ActionClick } from './toast_store.js'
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

/**
 * Runs one of an inbox item's actions as a click: marks the item read and
 * runs the action through `runAction`. An action that declares a `result`
 * completes the item once it succeeded (`inbox.complete(id, index)`), so
 * the item shows that text in place of its actions. Success means:
 * - an Inertia visit: its `onSuccess`;
 * - a url loaded in this tab: leaving, which waits for the save;
 * - a new tab: opening it;
 * - an event-only action: dispatching it.
 * A refused or failed action saves nothing.
 *
 * Call it synchronously from the click handler, or a new tab is blocked as
 * a popup.
 *
 * Until the action and the save settle, the item is in `pendingActions` and
 * another call for it does nothing, as for an already completed item. A
 * failed save does not reject the promise (the row rolls back and
 * `actionError` is set).
 *
 * Pass the click `event` when the control is a link: a modified or middle
 * click is left to the browser (the item is only marked read and, with a
 * `result`, completed), a click while the action runs is swallowed, and any
 * other click is prevented and runs the action. Without an event, the
 * action runs.
 */
export function runItemAction(
  inbox: InboxApi,
  item: InboxItem,
  index: number,
  bindings: InertiaBindings | null | undefined,
  event?: ActionClick
): Promise<void> {
  const action = item.actions[index]
  if (!action) return Promise.resolve()
  const busy = item.id in inbox.store.getSnapshot().pendingActions
  const claim = claimActionClick(action, event, busy)
  if (claim === 'blocked') return Promise.resolve()
  // The listed copy may be newer than the caller's.
  const current = listedItem(inbox, item.id) ?? item
  if (current.result !== null) return Promise.resolve()
  if (claim === 'browser') {
    const saving: Array<Promise<void>> = []
    if (current.readAt === null) saving.push(inbox.read(item.id))
    if (action.result) saving.push(inbox.complete(item.id, index))
    return Promise.all(saving).then(() => {})
  }
  if (busy) return Promise.resolve()
  setPendingAction(inbox, item.id, index)

  if (current.readAt === null) void inbox.read(item.id)
  let saving: Promise<void> | undefined
  // Checked again: an arrival toast or another tab may have completed it meanwhile.
  const completed = () => (listedItem(inbox, item.id)?.result ?? null) !== null
  const save = action.result
    ? () => (saving ??= completed() ? Promise.resolve() : inbox.complete(item.id, index))
    : undefined
  return new Promise<void>((resolve) => {
    const release = () => {
      setPendingAction(inbox, item.id, null)
      resolve()
    }
    // A leaving link registered on `saving` first, so release follows the leave.
    const settle = () => void (saving ?? Promise.resolve()).then(release)
    let outcome: ActionOutcome
    try {
      outcome = runAction(action, bindings, settle, undefined, save)
    } catch (error) {
      // E.g. a browser refusing window.open: do not leave the item locked.
      setPendingAction(inbox, item.id, null)
      throw error
    }
    if (outcome !== 'pending') settle()
  })
}
