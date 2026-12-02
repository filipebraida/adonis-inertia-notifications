// Adapted from inertiaui/notifications (js/realtime.ts arrivalToast/toastContent, js/toast.ts showArrival), MIT, © Protone Media B.V.
import type { InboxItem } from '../../wire.js'
import { trans } from '../ui/translations.js'
import { itemHref, listedItem, type InboxApi } from './inbox_store.js'
import type { ToastActionInput, ToastApi, ToastOptions } from './toast_store.js'

/**
 * Which notifications that arrive in real time show a toast: those whose
 * message asked for one with `.toast(type)` (`'requested'`), every unread
 * one (`'all'`, as a `default` toast when none was asked for), or none.
 */
export type ArrivalToastsOption = 'requested' | 'all' | 'none'

/**
 * The toast of an arriving item, or `undefined` for none. Its id is the
 * item's id, given explicitly: a toast the server flashed for the same
 * notification with that id (`ctx.toast(...).id(notification.id)`) is the
 * same toast, not a second one.
 */
export function arrivalToast(
  item: InboxItem,
  mode: ArrivalToastsOption,
  inbox: Pick<InboxApi, 'read'>
): { title: string; options: ToastOptions } | undefined {
  const silent = mode === 'none' || item.readAt !== null || item.archivedAt !== null
  const type = silent ? null : (item.toast ?? (mode === 'all' ? 'default' : null))
  if (type === null) return undefined

  // Running an action of the toast marks the item read, as opening it in the
  // panel does. The callback returns nothing, so the action's url still runs.
  const markRead = () => {
    const listed = listedItem(inbox as InboxApi, item.id) ?? item
    if (listed.readAt === null) void inbox.read(item.id)
  }
  const href = itemHref(item)
  const actions: ToastActionInput[] =
    item.actions.length > 0
      ? item.actions.map((action) => ({ ...action, onClick: markRead }))
      : href === undefined
        ? []
        : [
            {
              label: trans('inbox_toast_view'),
              url: href,
              method: 'get',
              altText: trans('inbox_toast_view_alt'),
              onClick: markRead,
            },
          ]

  return {
    title: item.title,
    options: {
      id: item.id,
      type,
      description: item.body,
      icon: item.icon,
      image: item.actor?.avatar ?? null,
      actions,
    },
  }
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
 * `mode()` (read at each arrival, so `configure()` can change it). Returns
 * the disposer.
 */
export function connectArrivalToasts(
  inbox: InboxApi,
  toast: ToastApi,
  mode: () => ArrivalToastsOption
): () => void {
  let panels = 0
  // Toasts this module showed (or found already open for an arrival): the
  // ones a panel closes when it opens.
  const shown = new Set<string>()

  const openToast = (id: string) =>
    toast.store.getSnapshot().toasts.find((t) => t.id === id && t.state !== 'closing')

  const stop = inbox.onArrival((item) => {
    // An open panel already shows the item, and the toast would cover it.
    if (panels > 0) return
    const content = arrivalToast(item, mode(), inbox)
    if (!content) return
    for (const id of shown) if (!openToast(id)) shown.delete(id)
    const open = openToast(item.id)
    shown.add(item.id)
    // The server flashed this notification's toast during the user's own
    // request: it stays as it is. One with other content belongs to an
    // earlier message the new one replaced (`key()`), so it is replaced.
    if (
      open &&
      open.title === content.title &&
      open.description === (content.options.description ?? null) &&
      open.type === content.options.type
    ) {
      return
    }
    toast.show(content.title, content.options)
  })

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
    stop()
    if (trackers.get(inbox) === tracker) trackers.delete(inbox)
    shown.clear()
  }
}
