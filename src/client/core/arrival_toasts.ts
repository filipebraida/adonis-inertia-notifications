// Adapted from inertiaui/notifications (js/realtime.ts arrivalToast/toastContent, js/toast.ts
// showArrival, syncArrivalToasts, toastCompleter, markToastRead), MIT, © Protone Media B.V.
import type { InboxItem, RealtimeMessage } from '../../wire.js'
import { registerDefaults, trans } from '../ui/translations.js'
import { ITEM_TRANSLATIONS } from '../ui/translations/item.js'
import { onInboxReset, type InboxCountsApi } from './inbox_counts.js'
import {
  fetchInboxItem,
  itemHref,
  listedItem,
  onInboxReplace,
  onInboxSnooze,
  setPendingAction,
  type InboxItemsApi,
} from './inbox_items.js'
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
 * Which real-time arrivals show a toast: those that asked for one with
 * `.toast(type)` (`'requested'`), every unread one (`'all'`), or none.
 */
export type ArrivalToastsOption = 'requested' | 'all' | 'none'

/**
 * The text, image and actions of an item's toast: the item's actions, or a
 * "View" link to its url. Used also to refresh a toast whose notification
 * was edited.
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
 * item's id, so a server toast flashed with that id
 * (`ctx.toast(...).id(notification.id)`) is the same toast. An
 * announcement never has one.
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

/** The panels open over each inbox, by its counts' store, which every api over it shares. */
const openPanels = new WeakMap<object, number>()

/**
 * Tells the arrival toasts that a panel showing the inbox's items is open
 * (`panelOpen`): the toasts on screen close (except one whose action still
 * runs) and no new one shows until every panel released it. Takes the
 * counts, the item or the whole inbox. Returns the release, safe to call more
 * than once.
 */
export function openPanel(inbox: Pick<InboxCountsApi, 'store' | 'setPanelOpen'>): () => void {
  const key = inbox.store
  openPanels.set(key, (openPanels.get(key) ?? 0) + 1)
  inbox.setPanelOpen(true)
  let released = false
  return () => {
    if (released) return
    released = true
    const left = Math.max(0, (openPanels.get(key) ?? 0) - 1)
    openPanels.set(key, left)
    if (left === 0) inbox.setPanelOpen(false)
  }
}

/**
 * Shows a toast for each item `inbox.onArrival` announces, following
 * `mode()` (read at each arrival), and keeps it in step with its
 * notification: closed when it is deleted, retracted or moves under a new
 * id, refreshed when edited, and all closed when the inbox becomes someone
 * else's. Reading or archiving leaves the toast open.
 *
 * A server toast whose id is that of an item the inbox already lists is
 * that notification's toast too.
 *
 * Running an action of such a toast marks the item read and holds its lock
 * (`pendingActions`, shared with the panel's rows) until it settles; an
 * action with a `result` completes the item once it succeeded. Returns the
 * disposer.
 */
export function connectArrivalToasts(
  inbox: InboxCountsApi & InboxItemsApi,
  toast: ToastApi,
  mode: () => ArrivalToastsOption
): () => void {
  registerDefaults(ITEM_TRANSLATIONS)
  const panelOpen = () => inbox.store.getSnapshot().panelOpen
  // A run that settles after another user signed in must not act on their inbox.
  let generation = 0
  // The toasts followed, by id. `view`: the toast has the fallback "View"
  // link, not item actions. `item`: the copy to use if no list shows it at click time.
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
    // The server already flashed this toast during the user's request.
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
    // An open panel already shows the item. Exception: an open toast with
    // other content belongs to a message this one replaced (`key()`).
    if (!open && panelOpen()) return
    shown.set(item.id, entry)
    toast.show(content.title, content.options)
  })

  // A server toast for a listed item is followed like an arrival's, unless a panel is open.
  const stopServer = onServerToast(toast, (id) => {
    const listed = listedItem(inbox, id)
    if (!listed) return
    if (panelOpen()) {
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
    // An adopted server toast may carry other actions; only the item's own completes or locks it.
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
              // The row or another tab may have completed it meanwhile.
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
  const stopReceive = inbox.onReceive(follow)
  const stopChange = inbox.onChange(follow)

  // The old id's toast closes at once; the new id's arrival shows it again.
  const stopReplace = onInboxReplace(inbox, ({ replaces }) => closeAll([replaces]))

  // A snoozed notification left the inbox, even before the server answers.
  const stopSnooze = onInboxSnooze(inbox, closeAll)

  // Another user's toasts must not stay on screen, nor their runs reach the next inbox.
  const stopReset = onInboxReset(inbox, () => {
    generation++
    closeAll([...shown.keys()])
  })

  // Mirrors each item's lock on its toast, and forgets closed toasts so a
  // later toast reusing the id is not taken for a notification's.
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

  // A panel opening closes the toasts it shows; one whose action still runs stays.
  let wasOpen = panelOpen()
  const stopPanel = inbox.store.subscribe(() => {
    const open = panelOpen()
    if (open === wasOpen) return
    wasOpen = open
    if (!open) return
    for (const id of [...shown.keys()]) {
      const shownToast = openToast(id)
      if (shownToast && shownToast.pendingAction !== null) continue
      shown.delete(id)
      if (shownToast) toast.dismiss(id)
    }
  })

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
    stopPanel()
    shown.clear()
  }
}
