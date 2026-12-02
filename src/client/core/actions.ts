// Adapted from inertiaui/notifications (js/actions.ts), MIT, © Protone Media B.V.
import type { ActionData, InboxItem } from '../../wire.js'
import { isSafeUrl } from '../../url_rule.js'
import { listedItem, setPendingAction, type InboxApi } from './inbox_store.js'
import { claimActionClick, type ActionClick } from './toast_store.js'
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

/** How long a link that leaves this tab waits for its result to save. */
const SAVE_BEFORE_LEAVING = 1500

/**
 * Leaves once the result saved or failed to: a request may be lost when the
 * page unloads. A server that does not answer in time does not keep the
 * user on the page.
 */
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
 * and visits or loads its url. The DOM is only touched here, never at import
 * time, so the module stays SSR-safe.
 *
 * Returns `pending` while a callback's promise or an Inertia visit runs, and
 * `onSettled` then reports whether it succeeded; `done` when it ran at once;
 * `failed` when it could not run (an unsafe url, or another method than GET
 * without Inertia bindings, since the browser loads urls only with GET).
 *
 * `save` stores the action's outcome once it succeeded (see
 * `runItemAction`): before `onSettled` reports the success; at once for an
 * action that ran at once; right after a new tab opened (so the tab still
 * opens within the click); and before a url loads in this tab, which waits
 * for the save (1.5 s at most).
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
    const url = action.url
    if (action.newTab) {
      // `noopener` so the opened page cannot reach back through window.opener.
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
  options.onFinish = () => {
    if (succeeded) void save?.()
    onSettled?.(succeeded)
  }
  bindings.visit(action.url, options)
  return 'pending'
}

/**
 * Runs one of an inbox item's actions, as a click on it: marks the item read
 * and runs the action through `runAction` (url rule, visit defaults, `only`,
 * `newTab`). An action that declares a `result` completes the item once it
 * succeeded (`inbox.complete(id, index)`), so the item shows that text in
 * place of its actions, in this tab at once and everywhere once the server
 * stored it. Success is what the action could confirm:
 * - an Inertia visit: its `onSuccess` (a failed, invalid or cancelled visit
 *   saves nothing);
 * - a url the browser loads in this tab: leaving, which waits for the save;
 * - a new tab: opening it (nothing more can be known from here);
 * - an action with only an event: dispatching it.
 * An action refused by the url rule, or that cannot run, saves nothing.
 *
 * Call it synchronously from the click handler: a new tab opened later is
 * blocked as a popup.
 *
 * From the call until the action and the save of its result settled (a link
 * that leaves: until it left), the item is in the inbox's `pendingActions`
 * and another call for it does nothing; so does a call for an item already
 * completed. The promise settles at that point; a failed save does not
 * reject it (the row rolls back and `actionError` is set, like any action).
 *
 * Pass the click `event` when the action control is a link (a GET action
 * with a safe url renders as `<a href>`), as the reference does:
 * - a modified or middle click is left to the browser, which opens the
 *   link its own way; here the item is only marked read and, when the
 *   action declares a `result`, completed (no lock, no visit);
 * - a click while the item's action runs is swallowed (default prevented);
 * - any other click has its default prevented and runs the action.
 * Without an event (keyboard shortcuts, code), the action runs.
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
  // The copy a list shows may be newer than the caller's (completed since).
  const current = listedItem(inbox, item.id) ?? item
  if (current.result !== null) return Promise.resolve()
  if (claim === 'browser') {
    // The browser follows the link; what can be known here is that the
    // user opened it.
    const saving: Array<Promise<void>> = []
    if (current.readAt === null) saving.push(inbox.read(item.id))
    if (action.result) saving.push(inbox.complete(item.id, index))
    return Promise.all(saving).then(() => {})
  }
  if (busy) return Promise.resolve()
  setPendingAction(inbox, item.id, index)

  if (current.readAt === null) void inbox.read(item.id)
  let saving: Promise<void> | undefined
  // Checked again right before completing: an arrival toast (or another
  // tab) may have completed the item while this action ran.
  const completed = () => (listedItem(inbox, item.id)?.result ?? null) !== null
  const save = action.result
    ? () => (saving ??= completed() ? Promise.resolve() : inbox.complete(item.id, index))
    : undefined
  return new Promise<void>((resolve) => {
    const release = () => {
      setPendingAction(inbox, item.id, null)
      resolve()
    }
    // A link that leaves waits for the same promise and was registered on
    // it first, so the item is released after it left.
    const settle = () => void (saving ?? Promise.resolve()).then(release)
    let outcome: ActionOutcome
    try {
      outcome = runAction(action, bindings, settle, undefined, save)
    } catch (error) {
      // Should running it throw (a browser refusing window.open), the item
      // must not stay locked; the promise rejects with that error.
      setPendingAction(inbox, item.id, null)
      throw error
    }
    if (outcome !== 'pending') settle()
  })
}
