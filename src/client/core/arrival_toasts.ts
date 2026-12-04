// Adapted from inertiaui/notifications (js/realtime.ts arrivalToast/toastContent, js/toast.ts showArrival, syncArrivalToasts, toastCompleter, markToastRead), MIT, © Protone Media B.V.
import type { InboxItem, RealtimeMessage } from '../../wire.js'
import { trans } from '../ui/translations.js'
import {
  fetchInboxItem,
  itemHref,
  listedItem,
  onInboxReplace,
  onInboxSnooze,
  onInboxReset,
  setPendingAction,
  type InboxApi,
} from './inbox_store.js'
import {
  onServerToast,
  setToastActionHooks,
  setToastLocked,
  type ToastActionInput,
  type ToastApi,
  type ToastOptions,
  type ToastUpdate,
} from './toast_store.js'

/**
 * Which notifications that arrive in real time show a toast: those whose
 * message asked for one with `.toast(type)` (`'requested'`), every unread
 * one (`'all'`, as a `default` toast when none was asked for), or none.
 */
export type ArrivalToastsOption = 'requested' | 'all' | 'none'

/**
 * The text, image and actions of an item's toast, also for an open toast
 * whose notification was edited: the item's actions, or a "View" link to
 * its url. What running them does to the item (read, completed, locked) is
 * added when they run (`connectArrivalToasts`).
 */
export function arrivalToastContent(item: InboxItem): ToastUpdate & { title: string } {
  const href = itemHref(item)
  const actions: ToastActionInput[] =
    item.actions.length > 0
      ? item.actions.map((action) => ({ ...action }))
      : href === undefined
        ? []
        : [
            {
              label: trans('inbox_toast_view'),
              url: href,
              method: 'get',
              altText: trans('inbox_toast_view_alt'),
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
 * same toast, not a second one. An announcement never has one, whatever the
 * mode (decision 6 of Stage 7; the reference's `js/realtime.ts`): it is in
 * the center, and its alerts still play.
 */
export function arrivalToast(
  item: InboxItem,
  mode: ArrivalToastsOption
): { title: string; options: ToastOptions } | undefined {
  if (item.announcement === true) return undefined
  const silent = mode === 'none' || item.readAt !== null || item.archivedAt !== null
  const type = silent ? null : (item.toast ?? (mode === 'all' ? 'default' : null))
  if (type === null) return undefined
  const { title, ...content } = arrivalToastContent(item)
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
 * or retracted (here or elsewhere) or moves to the top under a new id (the
 * new id's arrival shows it again), refreshed when it is edited, and every
 * one closed when the inbox becomes someone else's. Reading or archiving
 * the notification leaves its toast open, as in the reference.
 *
 * A toast the server sent with an explicit id that is the id of an item a
 * list shows (`ctx.toast(...).id(notification.id)`) is that notification's
 * toast too: the reference tells them by an id prefix, which our wire does
 * not have, so only ids the inbox already lists count (nothing is fetched
 * for an arbitrary id).
 *
 * Running an action of such a toast marks the item read and holds the
 * item's lock (`pendingActions`, the one the panel's rows use) until it
 * settled, so the row and the toast never run it twice; an action that
 * declares a `result` completes the item once it succeeded. A modified
 * click left to the browser marks it read and completes it. Returns the
 * disposer.
 */
export function connectArrivalToasts(
  inbox: InboxApi,
  toast: ToastApi,
  mode: () => ArrivalToastsOption
): () => void {
  let panels = 0
  // Whose inbox it is: a run that settles after another user signed in (or
  // a logout) must not act on the next one's inbox.
  let generation = 0
  // The notification toasts this module follows, by id: shown for an
  // arrival, found already open for one, or adopted from the server. `view`
  // is the "View" link of an item without actions (not one of its actions);
  // `item` the copy it was made from, when no list shows it at click time.
  const shown = new Map<string, { view: boolean; item: InboxItem }>()

  const openToast = (id: string) =>
    toast.store.getSnapshot().toasts.find((t) => t.id === id && t.state !== 'closing')

  const prune = () => {
    for (const id of shown.keys()) if (!openToast(id)) shown.delete(id)
  }

  const stopArrivals = inbox.onArrival((item) => {
    prune()
    const content = arrivalToast(item, mode())
    if (!content) return
    const open = openToast(item.id)
    const entry = { view: item.actions.length === 0, item }
    // The server flashed this notification's toast during the user's own
    // request: it stays as it is.
    if (
      open &&
      open.title === content.title &&
      open.description === (content.options.description ?? null) &&
      open.type === content.options.type
    ) {
      shown.set(item.id, entry)
      sync()
      return
    }
    // An open panel already shows the item, and a new toast would cover it.
    // An open toast with other content belongs to the message this one
    // replaced (`key()`): it takes the new content even then, as in the
    // reference.
    if (!open && panels > 0) return
    shown.set(item.id, entry)
    toast.show(content.title, content.options)
  })

  // A server toast for an item a list shows is followed like an arrival's;
  // while a panel is open it would cover the panel, which lists the item.
  const stopServer = onServerToast(toast, (id) => {
    const listed = listedItem(inbox, id)
    if (!listed) return
    if (panels > 0) {
      toast.dismiss(id)
      return
    }
    shown.set(id, { view: false, item: listed })
    sync()
  })

  const stopHooks = setToastActionHooks(toast, (open, index) => {
    const entry = shown.get(open.id)
    if (!entry) return undefined
    const id = open.id
    const action = open.actions[index]
    // Only the item's own action at that index completes or locks it: an
    // adopted server toast may carry other actions (marking read is fine).
    const own = (listedItem(inbox, id) ?? entry.item).actions[index]
    const matches =
      !entry.view &&
      action !== undefined &&
      own !== undefined &&
      own.label === action.label &&
      (own.url ?? null) === (action.url ?? null) &&
      own.method === action.method
    const since = generation
    const current = () => (since === generation ? listedItem(inbox, id) : undefined)
    const live = () => since === generation
    const markRead = () => {
      if (!live()) return
      const listed = current()
      if (!listed || listed.readAt === null) void inbox.read(id)
    }
    let saving: Promise<unknown> | undefined
    const save =
      !matches || !own.result
        ? undefined
        : () =>
            (saving ??=
              // Checked right before: the row (or another tab) may have
              // completed it meanwhile.
              live() && (current()?.result ?? null) === null
                ? inbox.complete(id, index)
                : Promise.resolve())
    const locks = matches
    return {
      locked: () => locks && id in inbox.store.getSnapshot().pendingActions,
      start() {
        markRead()
        if (locks) setPendingAction(inbox, id, index)
      },
      settle() {
        if (!locks) return
        // Released once its save settled, as `runItemAction` does.
        void (saving ?? Promise.resolve()).then(
          () => setPendingAction(inbox, id, null),
          () => setPendingAction(inbox, id, null)
        )
      },
      save,
      follow() {
        markRead()
        void save?.()
      },
    }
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
      const since = generation
      void fetchInboxItem(inbox, id).then((item) => {
        if (!item || since !== generation || !shown.has(id) || !openToast(id)) return
        const { title, ...content } = arrivalToastContent(item)
        shown.set(id, { view: item.actions.length === 0, item })
        toast.update(id, { title, ...content })
      })
    }
  }
  // Remote changes (realtime, another tab), and this tab's own.
  const stopReceive = inbox.onReceive(follow)
  const stopChange = inbox.onChange(follow)

  // A notification that moved to the top under a new id: its old toast
  // closes as soon as the message comes, as a retracted one's does, and the
  // new id's arrival shows the toast again. One toast, never two.
  const stopReplace = onInboxReplace(inbox, ({ replaces }) => closeAll([replaces]))

  // A snoozed notification left the inbox: its toast closes at once (an own
  // snooze before the server answers, or one made elsewhere).
  const stopSnooze = onInboxSnooze(inbox, closeAll)

  // Another user's toasts must not stay on screen, nor their runs reach the next inbox.
  const stopReset = onInboxReset(inbox, () => {
    generation++
    closeAll([...shown.keys()])
  })

  // The lock of each followed toast's item, shown on the toast (live), and
  // the ids whose toast closed are forgotten: a later toast reusing the id
  // (an app's own) is not a notification toast.
  let syncing = false
  function sync() {
    if (syncing) return
    syncing = true
    try {
      const { toasts } = toast.store.getSnapshot()
      const running = inbox.store.getSnapshot().pendingActions
      for (const id of [...shown.keys()]) {
        const open = toasts.find((t) => t.id === id && t.state !== 'closing')
        if (!open) {
          shown.delete(id)
          continue
        }
        setToastLocked(toast, id, id in running && open.pendingAction === null)
      }
    } finally {
      syncing = false
    }
  }
  const stopToastSync = toast.store.subscribe(sync)
  const stopInboxSync = inbox.store.subscribe(sync)

  const tracker: PanelTracker = {
    open() {
      panels++
      // A toast whose action still runs stays, and keeps following its item.
      for (const id of [...shown.keys()]) {
        const open = openToast(id)
        if (open && open.pendingAction !== null) continue
        shown.delete(id)
        if (open) toast.dismiss(id)
      }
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
    stopServer()
    stopHooks()
    stopToastSync()
    stopInboxSync()
    stopReceive()
    stopChange()
    stopReplace()
    stopSnooze()
    stopReset()
    if (trackers.get(inbox) === tracker) trackers.delete(inbox)
    shown.clear()
  }
}
