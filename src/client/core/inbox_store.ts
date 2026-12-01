import type {
  ChangeResponse,
  InboxCounts,
  InboxItem,
  InboxResult,
  InboxSharedProp,
  RealtimeMessage,
} from '../../wire.js'
import type { InboxHttp, InboxHttpError } from './http.js'
import {
  applyChange,
  belongsTo,
  replaceItem,
  restoreItem,
  type InboxFilter,
} from './inbox_reducers.js'
import { createStore, type ExternalStore } from './store.js'

export interface InboxState {
  /** The shared prop was seen at least once. */
  ready: boolean
  url: string
  channel: string | null
  allowedActions: string[]
  counts: InboxCounts
  revision: string | null
  items: InboxItem[]
  loaded: boolean
  nextCursor: string | null
  filter: InboxFilter
  loading: boolean
  error: InboxHttpError | Error | null
}

export interface InboxApi {
  store: ExternalStore<InboxState>
  /** Feeds the store from the shared prop; `null` clears it (logout). */
  hydrate(prop: InboxSharedProp | null): void
  /** Loads the first page of a filter, replacing the items. */
  load(filter?: InboxFilter): Promise<void>
  loadMore(): Promise<void>
  read(id: string): Promise<void>
  unread(id: string): Promise<void>
  archive(id: string): Promise<void>
  unarchive(id: string): Promise<void>
  remove(id: string): Promise<void>
  complete(id: string, action?: number): Promise<void>
  markAllRead(): Promise<void>
  markAllSeen(): Promise<void>
  /** Applies a change that happened elsewhere (realtime channel or another tab). */
  receive(msg: RealtimeMessage, origin?: 'realtime' | 'tab'): Promise<void>
  /** Local changes that succeeded, for the cross-tab relay. */
  onChange(listener: (msg: RealtimeMessage) => void): () => void
  /**
   * Catches up after messages may have been missed (reconnect, polling):
   * fetches the counts and, unless `list` is false, reloads the loaded page
   * in the background. Does nothing before the shared prop is seen.
   */
  refresh(opts?: { list?: boolean }): Promise<void>
}

function initialState(): InboxState {
  return {
    ready: false,
    url: '',
    channel: null,
    allowedActions: [],
    counts: { unread: 0, unseen: 0 },
    revision: null,
    items: [],
    loaded: false,
    nextCursor: null,
    filter: 'all',
    loading: false,
    error: null,
  }
}

/** Stable reference: `getServerSnapshot` must not return a new object each call. */
const SERVER_STATE: InboxState = Object.freeze(initialState())

/** Past this many messages during one fetch, reloading beats replaying. */
const MAX_BUFFERED = 20

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * The inbox as the browser sees it. Every change produces a new state and
 * a new items array, while untouched items keep their identity.
 *
 * Errors never reject the returned promises: they land in `state.error`,
 * which the UI reads, and the next action or load clears it.
 */
export function createInboxApi(http: InboxHttp): InboxApi {
  const core = createStore<InboxState>(initialState(), SERVER_STATE)
  const listeners = new Set<(msg: RealtimeMessage) => void>()
  const get = core.get
  const patch = (next: Partial<InboxState>) => core.set({ ...get(), ...next })

  // Bumped by every list (re)load and by logout. A response that comes back
  // with an older number belongs to a superseded list and is dropped.
  let seq = 0

  // Realtime messages received while a page fetch is in flight. The page
  // was read before them, so applying them right away would be undone when
  // it lands: they are replayed on top of it instead. `null` when no fetch
  // is pending; past MAX_BUFFERED the replay gives way to one more reload.
  let buffered: RealtimeMessage[] | null = null
  let overflowed = false

  // Ids removed by delete/retract since the last full page. A late item
  // fetch or a failed action's restore must not bring them back.
  const tombstones = new Set<string>()

  // The newest ids of the shared prop, the bound of "mark all" when no list
  // is loaded yet. Not part of the state: nothing renders it.
  let latestIds: string[] = []

  async function settle(filter: InboxFilter) {
    const messages = buffered ?? []
    const reload = overflowed
    buffered = null
    overflowed = false
    // The reload brings fresh counts along with the list.
    if (reload) return fetchPage(filter, true)
    for (const msg of messages) await apply(msg)
  }

  async function fetchPage(filter: InboxFilter, background: boolean) {
    const mine = ++seq
    // A superseded fetch leaves its buffer to the newer one.
    if (buffered === null) buffered = []
    if (!background) {
      // Another filter's rows must not show under this one while it loads.
      const switching = filter !== get().filter
      patch({
        loading: true,
        error: null,
        filter,
        ...(switching ? { items: [], loaded: false, nextCursor: null } : {}),
      })
    }
    try {
      const res = await http.list({ filter: filter === 'all' ? undefined : filter })
      if (mine !== seq) return
      patch({
        items: res.items,
        nextCursor: res.nextCursor,
        counts: res.counts,
        loaded: true,
        loading: false,
        filter,
      })
      tombstones.clear()
    } catch (error) {
      if (mine !== seq) return
      // A failed background refresh keeps the list it had; the next
      // revision change tries again.
      patch(background ? { loading: false } : { loading: false, error: toError(error) })
    }
    await settle(filter)
  }

  async function loadMore() {
    const s = get()
    if (!s.loaded || s.nextCursor === null || s.loading) return
    const mine = seq
    patch({ loading: true, error: null })
    try {
      const res = await http.list({
        filter: s.filter === 'all' ? undefined : s.filter,
        cursor: s.nextCursor,
      })
      // Superseded by a load, which owns the loading flag from then on.
      if (mine !== seq) return
      const current = get().items
      const known = new Set(current.map((i) => i.id))
      patch({
        items: [...current, ...res.items.filter((i) => !known.has(i.id))],
        nextCursor: res.nextCursor,
        counts: res.counts,
        loading: false,
      })
    } catch (error) {
      if (mine !== seq) return
      patch({ loading: false, error: toError(error) })
    }
  }

  function emit(msg: RealtimeMessage) {
    for (const fn of [...listeners]) fn(msg)
  }

  /**
   * Applies a change locally, then asks the server. On success the server
   * counts win. On failure:
   * - when nothing else touched the state meanwhile, the exact previous
   *   items and counts come back;
   * - otherwise (overlapping actions, realtime messages) only the items of
   *   this action are put back, and the counts are fetched again, since
   *   undoing a delta over someone else's change could drift.
   */
  async function optimistic(
    action: ChangeResponse['change']['action'],
    match: (item: InboxItem) => boolean,
    call: () => Promise<ChangeResponse>,
    opts: { result?: InboxResult; counts?: InboxCounts } = {}
  ) {
    const before = get()
    const startSeq = seq
    const originals = before.items.filter(match)
    const after = applyChange(before, action, match, new Date().toISOString(), opts.result)
    core.set({ ...before, ...after, counts: opts.counts ?? after.counts, error: null })
    const applied = get()

    try {
      const res = await call()
      if (action === 'delete') {
        for (const item of originals) tombstones.add(item.id)
        for (const id of res.change.ids) tombstones.add(id)
      }
      // Last writer wins: with overlapping actions, each answer's counts
      // replace the previous ones, and the final answer is the freshest.
      patch({ counts: res.counts })
      emit({ event: 'changed', change: res.change, counts: res.counts })
    } catch (error) {
      const current = get()
      if (current.items === applied.items && current.counts === applied.counts) {
        patch({ items: before.items, counts: before.counts, error: toError(error) })
        return
      }
      // A reload since the action already shows the server's truth.
      let items = current.items
      if (seq === startSeq) {
        for (const original of originals) {
          if (belongsTo(original, current.filter) && !tombstones.has(original.id)) {
            items = restoreItem(items, original)
          }
        }
      }
      patch({ items, error: toError(error) })
      try {
        const fresh = await http.counts()
        patch({ counts: fresh.counts })
      } catch {
        // Counts stay as they are until the next server answer.
      }
    }
  }

  const byId = (id: string) => (item: InboxItem) => item.id === id

  function markAll(kind: 'read' | 'seen') {
    // The newest id the user could see bounds the bulk change, so whatever
    // arrived after that is left alone: the newest loaded item, or the
    // newest id of the shared prop when no list is loaded.
    const s = get()
    const before =
      s.filter !== 'archived' && s.items.length > 0
        ? s.items.reduce((max, i) => (i.id > max ? i.id : max), s.items[0].id)
        : latestIds[0]
    // Without a list there are no items to count down from: assume the
    // bounded change covers every counted item until the server answers.
    const counts = s.loaded
      ? undefined
      : kind === 'read'
        ? { unread: 0, unseen: 0 }
        : { unread: s.counts.unread, unseen: 0 }
    return optimistic(
      kind,
      (i) => i.archivedAt === null && (before === undefined || i.id <= before),
      () => http.bulk(kind, before === undefined ? undefined : { before }),
      { counts }
    )
  }

  /** Fetches items again and swaps them in place, if still listed. */
  async function refetch(ids: string[]) {
    const mine = seq
    await Promise.all(
      ids.map(async (id) => {
        try {
          const { item } = await http.item(id)
          if (mine !== seq) return
          const items = replaceItem(get().items, item)
          if (items !== get().items) patch({ items })
        } catch {
          // Gone or unreachable: the next load settles it.
        }
      })
    )
  }

  async function arrived(id: string, counts: InboxCounts) {
    patch({ counts })
    // Before the list is loaded only the bell matters; the first load
    // brings the full list anyway. New items are never archived.
    const s = get()
    if (!s.loaded || s.filter === 'archived' || tombstones.has(id)) return
    const mine = seq
    let item: InboxItem
    try {
      const res = await http.item(id)
      item = res.item
    } catch {
      return
    }
    if (mine !== seq || tombstones.has(item.id)) return
    const current = get().items
    if (!belongsTo(item, get().filter)) return
    // A `key()` send reuses the id: update the row instead of duplicating it.
    const replaced = replaceItem(current, item)
    patch({ items: replaced !== current ? replaced : [item, ...current] })
  }

  async function changed(change: ChangeResponse['change'], counts: InboxCounts) {
    const ids = new Set(change.ids)
    if (change.action === 'delete' || change.action === 'retract') {
      for (const id of ids) tombstones.add(id)
    }
    const s = get()
    const { items } = applyChange(s, change.action, (i) => ids.has(i.id), new Date().toISOString())
    core.set({ ...s, items, counts })
    // The local guess of a completed or edited item misses its new
    // content (result, title...): ask the server for it.
    if (change.action === 'update' || change.action === 'complete') {
      await refetch(items.filter((i) => ids.has(i.id)).map((i) => i.id))
    }
  }

  function apply(msg: RealtimeMessage) {
    if (msg.event === 'arrived') return arrived(msg.id, msg.counts)
    return changed(msg.change, msg.counts)
  }

  return {
    store: core.store,

    hydrate(prop) {
      if (prop === null) {
        seq++
        buffered = null
        overflowed = false
        tombstones.clear()
        latestIds = []
        core.set(initialState())
        return
      }
      latestIds = prop.latestIds
      const s = get()
      if (s.ready && prop.revision === s.revision) return
      patch({
        ready: true,
        url: prop.url,
        channel: prop.channel,
        allowedActions: prop.allowedActions,
        counts: prop.counts,
        revision: prop.revision,
      })
      // The list is stale: refresh it without clearing what is on screen.
      if (s.ready && s.loaded) void fetchPage(s.filter, true)
    },

    load: (filter) => fetchPage(filter ?? get().filter, false),
    loadMore,

    read: (id) => optimistic('read', byId(id), () => http.act(id, 'read')),
    unread: (id) => optimistic('unread', byId(id), () => http.act(id, 'unread')),
    archive: (id) => optimistic('archive', byId(id), () => http.act(id, 'archive')),
    unarchive: (id) => optimistic('unarchive', byId(id), () => http.act(id, 'unarchive')),
    remove: (id) => optimistic('delete', byId(id), () => http.act(id, 'delete')),
    complete(id, action) {
      const result: InboxResult = {
        action: action ?? null,
        message: null,
        completedAt: new Date().toISOString(),
      }
      return optimistic(
        'complete',
        byId(id),
        () => http.act(id, 'complete', action === undefined ? undefined : { action }),
        { result }
      )
    },
    markAllRead: () => markAll('read'),
    markAllSeen: () => markAll('seen'),

    // Both origins are handled the same way; the parameter lets the
    // caller tell them apart without this store caring.
    async receive(msg) {
      if (buffered !== null) {
        // The bell shows the new counts now; the list waits for the page.
        patch({ counts: msg.counts })
        if (overflowed) return
        buffered.push(msg)
        if (buffered.length > MAX_BUFFERED) {
          overflowed = true
          buffered = []
        }
        return
      }
      return apply(msg)
    },

    async refresh(opts = {}) {
      const s = get()
      if (!s.ready) return
      const reload = opts.list !== false && s.loaded ? fetchPage(s.filter, true) : undefined
      // Taken after the reload starts, so only a later load or a logout
      // makes this answer stale.
      const mine = seq
      try {
        const res = await http.counts()
        // A logout or a newer load since then already decided the counts.
        if (mine === seq) patch({ counts: res.counts })
      } catch {
        // The next poll, reconnect or server answer tries again.
      }
      await reload
    },

    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
