// Adapted from inertiaui/notifications (js/realtime.ts arrivalToast/toastContent, js/toast.ts showArrival, syncArrivalToasts, toastCompleter, markToastRead), MIT, © Protone Media B.V.
import type { InboxItem, RealtimeMessage } from '../../wire.js'
import { trans } from '../ui/translations.js'
import { fetchInboxItem, itemHref, listedItem, onInboxReset, type InboxApi } from './inbox_store.js'
import type { ToastActionInput, ToastApi, ToastOptions, ToastUpdate } from './toast_store.js'

/**
 * Which notifications that arrive in real time show a toast: those whose
 * message asked for one with `.toast(type)` (`'requested'`), every unread
 * one (`'all'`, as a `default` toast when none was asked for), or none.
 */
export type ArrivalToastsOption = 'requested' | 'all' | 'none'

/**
 * The text, image and actions of an item's toast, also for an open toast
 * whose notification was edited. Each action marks the item read when it
 * runs, or when a modified click leaves its link to the browser; an action
 * that declares a `result` completes the item once it succeeded, as in the
 * panel.
 */
export function arrivalToastContent(
  item: InboxItem,
  inbox: InboxApi
): ToastUpdate & { title: string } {
  // The copy a list shows now: an item already read or completed elsewhere
  // is not read or completed again.
  const current = () => listedItem(inbox, item.id) ?? item
  const markRead = () => {
    if (current().readAt === null) void inbox.read(item.id)
  }
  const href = itemHref(item)
  const actions: ToastActionInput[] =
    item.actions.length > 0
      ? item.actions.map((action, index) => {
          const save =
            action.result === null
              ? undefined
              : () =>
                  current().result === null ? inbox.complete(item.id, index) : Promise.resolve()
          return {
            ...action,
            // Returns nothing: the action's url still runs.
            onClick: markRead,
            save,
            onFollow: () => {
              markRead()
              void save?.()
            },
          }
        })
      : href === undefined
        ? []
        : [
            {
              label: trans('inbox_toast_view'),
              url: href,
              method: 'get',
              altText: trans('inbox_toast_view_alt'),
              onClick: markRead,
              onFollow: markRead,
            },
          ]
  return {
    title: item.title,
    description: item.body,
    icon: item.icon,
    image: item.actor?.avatar ?? null,
    actions,
  }
}

/**
 * The toast of an arriving item, or `undefined` for none. Its id is the
 * item's id, given explicitly: a toast the server flashed for the same
 * notification with that id (`ctx.toast(...).id(notification.id)`) is the
 * same toast, not a second one.
 */
export function arrivalToast(
  item: InboxItem,
  mode: ArrivalToastsOption,
  inbox: InboxApi
): { title: string; options: ToastOptions } | undefined {
  const silent = mode === 'none' || item.readAt !== null || item.archivedAt !== null
  const type = silent ? null : (item.toast ?? (mode === 'all' ? 'default' : null))
  if (type === null) return undefined
  const { title, ...content } = arrivalToastContent(item, inbox)
  return { title, options: { id: item.id, type, ...content } }
}

interface PanelTracker {
  open(): () => void
}

/** The open-panel count of each connected inbox (the notification center's panels). */
const trackers = new WeakMap<InboxApi, PanelTracker>()

/**
 * Tells the arrival toasts of this inbox that a panel showing its items is
 * open: the arrival toasts on screen close (except one whose action still
 * runs), and no new one shows until every panel that called it released it.
 * Returns the release, safe to call more than once. Does nothing for an
 * inbox without arrival toasts (no client, or one destroyed).
 */
export function openPanel(inbox: InboxApi): () => void {
  return trackers.get(inbox)?.open() ?? (() => {})
}

/**
 * Shows a toast for each item `inbox.onArrival` announces, following
 * `mode()` (read at each arrival, so `configure()` can change it), and keeps
 * it in step with its notification: closed when the notification is deleted
 * or retracted (here or elsewhere), refreshed when it is edited, and every
 * one closed when the inbox becomes someone else's. Reading or archiving
 * the notification leaves its toast open, as in the reference. Returns the
 * disposer.
 */
export function connectArrivalToasts(
  inbox: InboxApi,
  toast: ToastApi,
  mode: () => ArrivalToastsOption
): () => void {
  let panels = 0
  // Toasts this module showed (or found already open for an arrival): the
  // ones a panel closes when it opens, and the ones that follow their item.
  const shown = new Set<string>()

  const openToast = (id: string) =>
    toast.store.getSnapshot().toasts.find((t) => t.id === id && t.state !== 'closing')

  const prune = () => {
    for (const id of shown) if (!openToast(id)) shown.delete(id)
  }

  const stopArrivals = inbox.onArrival((item) => {
    prune()
    const content = arrivalToast(item, mode(), inbox)
    if (!content) return
    const open = openToast(item.id)
    // The server flashed this notification's toast during the user's own
    // request: it stays as it is.
    if (
      open &&
      open.title === content.title &&
      open.description === (content.options.description ?? null) &&
      open.type === content.options.type
    ) {
      shown.add(item.id)
      return
    }
    // An open panel already shows the item, and a new toast would cover it.
    // An open toast with other content belongs to the message this one
    // replaced (`key()`): it takes the new content even then, as in the
    // reference.
    if (!open && panels > 0) return
    shown.add(item.id)
    toast.show(content.title, content.options)
  })

  const closeAll = (ids: readonly string[]) => {
    for (const id of ids) {
      if (!shown.has(id)) continue
      shown.delete(id)
      if (openToast(id)) toast.dismiss(id)
    }
  }

  const follow = (msg: RealtimeMessage) => {
    if (msg.event !== 'changed') return
    const { action, ids } = msg.change
    if (action === 'delete' || action === 'retract') return closeAll(ids)
    if (action !== 'update') return
    for (const id of ids) {
      if (!shown.has(id) || !openToast(id)) continue
      void fetchInboxItem(inbox, id).then((item) => {
        if (!item || !shown.has(id) || !openToast(id)) return
        const { title, ...content } = arrivalToastContent(item, inbox)
        toast.update(id, { title, ...content })
      })
    }
  }
  // Remote changes (realtime, another tab), and this tab's own.
  const stopReceive = inbox.onReceive(follow)
  const stopChange = inbox.onChange(follow)

  // Another user's toasts must not stay on screen.
  const stopReset = onInboxReset(inbox, () => closeAll([...shown]))

  const tracker: PanelTracker = {
    open() {
      panels++
      for (const id of shown) {
        const open = openToast(id)
        if (open && open.pendingAction === null) toast.dismiss(id)
      }
      shown.clear()
      let released = false
      return () => {
        if (released) return
        released = true
        panels = Math.max(0, panels - 1)
      }
    },
  }
  trackers.set(inbox, tracker)

  return () => {
    stopArrivals()
    stopReceive()
    stopChange()
    stopReset()
    if (trackers.get(inbox) === tracker) trackers.delete(inbox)
    shown.clear()
  }
}
