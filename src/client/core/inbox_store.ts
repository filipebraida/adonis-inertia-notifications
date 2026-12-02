import type {
  ChangeResponse,
  InboxCounts,
  InboxItem,
  InboxResult,
  InboxSharedProp,
  RealtimeMessage,
} from '../../wire.js'
import type { InboxHttp, InboxHttpError } from './http.js'
import type { PageSource } from './inertia.js'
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
  /**
   * Feeds the store from the shared prop; `null` clears it (logout). Only a
   * page that came from the server (the default) carries fresh counts: from
   * any other source the prop may be older than what the store already
   * knows, so it only counts for a first page or another inbox, and a
   * `history` or `cached` page asks the server for the counts instead.
   * `undefined` is a page that says nothing about the inbox (its props lack
   * the key): the store is left alone, but a `load()` waiting for the prop
   * ends there, since nothing says one will ever come.
   */
  hydrate(prop: InboxSharedProp | null | undefined, opts?: { source?: PageSource }): void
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
    counts: { unread: 0, unseen: 0, at: 0 },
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

/** Two optional per-key count maps (`categories`, `tabs`) hold the same numbers. */
function sameMap(a?: Record<string, number>, b?: Record<string, number>) {
  if (a === b) return true
  if (!a || !b) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

function sameCounts(a: InboxCounts, b: InboxCounts) {
  return (
    a.unread === b.unread &&
    a.unseen === b.unseen &&
    a.at === b.at &&
    sameMap(a.categories, b.categories) &&
    sameMap(a.tabs, b.tabs)
  )
}

/**
 * The counts to keep when new ones arrive: the ones the server read last.
 * A page rendered before a change was stored, a prefetched page, a message
 * delayed on the wire all carry an older stamp and lose to what is on
 * screen. The same stamp is taken, so a re-read of the same instant wins.
 */
function latest(current: InboxCounts, next: InboxCounts): InboxCounts {
  // Counts without a stamp (a hand-written payload) are taken as they come.
  if (typeof next.at === 'number' && next.at < current.at) return current
  return sameCounts(current, next) ? current : next
}

function sameList(a: string[], b: string[]) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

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

  // Bumped when the inbox starts belonging to someone else (logout, another
  // user or tenant, another endpoint). An action answer from before that
  // describes the previous inbox and must not touch the new one.
  let epoch = 0

  // Realtime messages (and this tab's own confirmed changes) received while
  // a page fetch is in flight. The page was read before them, so applying
  // them right away would be undone when it lands: they are replayed on top
  // of it instead. `null` when no fetch is pending; past MAX_BUFFERED the
  // replay gives way to one more reload.
  let buffered: RealtimeMessage[] | null = null
  let overflowed = false

  // The fetches the buffer waits for (a full page and/or a loadMore). The
  // replay runs once the last one lands. A full page supersedes every
  // fetch before it, so it takes the buffer over alone.
  const owners = new Set<number>()
  let nextOwner = 0

  // Ids removed by delete/retract since the last full page. A late item
  // fetch or a failed action's restore must not bring them back.
  const tombstones = new Set<string>()

  // The newest ids of the shared prop, the bound of "mark all" when no list
  // is loaded yet. Not part of the state: nothing renders it.
  let latestIds: string[] = []

  function openBuffer(supersedes: boolean): number {
    const owner = ++nextOwner
    if (supersedes) owners.clear()
    owners.add(owner)
    if (buffered === null) buffered = []
    return owner
  }

  /** Replays the buffer once no fetch it waits for is left. */
  async function closeBuffer(owner: number) {
    // A superseded fetch (or one from before a reset) leaves the buffer to
    // whoever owns it now.
    if (!owners.delete(owner) || owners.size > 0) return
    const messages = buffered ?? []
    const reload = overflowed
    buffered = null
    overflowed = false
    // The reload brings fresh counts along with the list.
    if (reload) return fetchPage(get().filter, true)
    // `hold` already took their counts: taking them again here would undo
    // an optimistic guess made since.
    for (const msg of messages) await apply(msg, false)
  }

  /** Holds a message for the replay; the bell shows its counts right away. */
  function hold(msg: RealtimeMessage) {
    patch({ counts: latest(get().counts, msg.counts) })
    if (overflowed || buffered === null) return
    buffered.push(msg)
    if (buffered.length > MAX_BUFFERED) {
      overflowed = true
      buffered = []
    }
  }

  async function fetchPage(filter: InboxFilter, background: boolean) {
    const mine = ++seq
    const owner = openBuffer(true)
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
      if (mine === seq) {
        patch({
          items: res.items,
          nextCursor: res.nextCursor,
          counts: latest(get().counts, res.counts),
          loaded: true,
          loading: false,
          filter,
        })
        tombstones.clear()
      }
    } catch (error) {
      // A failed background refresh keeps the list it had; the next
      // revision change tries again.
      if (mine === seq) {
        patch(background ? { loading: false } : { loading: false, error: toError(error) })
      }
    }
    await closeBuffer(owner)
  }

  // A load asked for before the shared prop names the url: a page's mount
  // effect can run before Inertia reports the first page. It runs once the
  // prop arrives (the last filter asked wins), or ends with a logout prop.
  let waiting: { filter: InboxFilter; done: Array<() => void> } | null = null

  function load(filter: InboxFilter = get().filter): Promise<void> {
    if (get().ready) return fetchPage(filter, false)
    const switching = filter !== get().filter
    patch({
      loading: true,
      error: null,
      filter,
      ...(switching ? { items: [], loaded: false, nextCursor: null } : {}),
    })
    return new Promise((resolve) => {
      waiting = { filter, done: [...(waiting?.done ?? []), resolve] }
    })
  }

  function releaseWaiting(run: boolean) {
    if (!waiting) return
    const { filter, done } = waiting
    waiting = null
    const settle = () => done.forEach((resolve) => resolve())
    if (run) void fetchPage(filter, false).then(settle)
    else settle()
  }

  async function loadMore() {
    const s = get()
    if (!s.loaded || s.nextCursor === null || s.loading) return
    const mine = seq
    // The next page is read before whatever arrives meanwhile, exactly
    // like a full page: messages wait for it and are replayed on top.
    const owner = openBuffer(false)
    patch({ loading: true, error: null })
    try {
      const res = await http.list({
        filter: s.filter === 'all' ? undefined : s.filter,
        cursor: s.nextCursor,
      })
      // Superseded by a load, which owns the loading flag from then on.
      if (mine === seq) {
        const current = get().items
        const known = new Set(current.map((i) => i.id))
        // A page read before a delete reached the server may still hold it.
        const fresh = res.items.filter((i) => !known.has(i.id) && !tombstones.has(i.id))
        patch({
          items: [...current, ...fresh],
          nextCursor: res.nextCursor,
          counts: latest(get().counts, res.counts),
          loading: false,
        })
      }
    } catch (error) {
      if (mine === seq) patch({ loading: false, error: toError(error) })
    }
    await closeBuffer(owner)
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
    const startEpoch = epoch
    const originals = before.items.filter(match)
    const after = applyChange(before, action, match, new Date().toISOString(), opts.result)
    core.set({ ...before, ...after, counts: opts.counts ?? after.counts, error: null })
    const applied = get()

    try {
      const res = await call()
      if (epoch !== startEpoch) return
      if (action === 'delete') {
        for (const item of originals) tombstones.add(item.id)
        for (const id of res.change.ids) tombstones.add(id)
      }
      const msg: RealtimeMessage = { event: 'changed', change: res.change, counts: res.counts }
      if (buffered !== null) {
        // A page is in flight and may have been read before this change:
        // replay it on top of the page, like a message from elsewhere.
        hold(msg)
      } else if (seq !== startSeq) {
        // A page landed since the optimistic step and may have been read
        // before the server applied the change: apply it again.
        const s = get()
        const ids = new Set(res.change.ids)
        const now = new Date().toISOString()
        const { items } = applyChange(s, action, (i) => ids.has(i.id), now, opts.result)
        core.set({ ...s, items, counts: latest(s.counts, res.counts) })
      } else {
        // Last writer wins: with overlapping actions, each answer's counts
        // replace the previous ones, and the final answer is the freshest.
        patch({ counts: latest(get().counts, res.counts) })
      }
      emit(msg)
    } catch (error) {
      if (epoch !== startEpoch) return
      const current = get()
      // An item deleted elsewhere meanwhile is gone for good, even when
      // that left the list and the counts looking untouched.
      const deleted = originals.some((item) => tombstones.has(item.id))
      if (!deleted && current.items === applied.items && current.counts === applied.counts) {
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
        if (epoch === startEpoch) patch({ counts: latest(get().counts, fresh.counts) })
      } catch {
        // Counts stay as they are until the next server answer.
      }
    }
  }

  const byId = (id: string) => (item: InboxItem) => item.id === id

  /** Forgets everything tied to the current inbox (logout or another one). */
  function reset() {
    seq++
    epoch++
    buffered = null
    overflowed = false
    owners.clear()
    tombstones.clear()
  }

  function markAll(kind: 'read' | 'seen') {
    // The newest id the user could see bounds the bulk change, so whatever
    // arrived after that is left alone: the newest loaded item, or the
    // newest id of the shared prop when no list is loaded.
    const s = get()
    const before =
      s.filter !== 'archived' && s.items.length > 0
        ? s.items.reduce((max, i) => (i.id > max ? i.id : max), s.items[0].id)
        : latestIds[0]
    // The bound covers every counted item (they all sort at or below the
    // newest one the user could see), including those on pages not loaded
    // yet: counting down only the loaded rows would leave the bell showing
    // the rest until the server answers. In the archived filter the loaded
    // rows are not counted and the bound is a guess, so the counts wait.
    const counts =
      s.loaded && s.filter === 'archived'
        ? undefined
        : kind === 'read'
          ? { ...s.counts, unread: 0, unseen: 0 }
          : { ...s.counts, unseen: 0 }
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

  async function arrived(id: string, counts: InboxCounts | null) {
    if (counts) patch({ counts: latest(get().counts, counts) })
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

  async function changed(change: ChangeResponse['change'], counts: InboxCounts | null) {
    const ids = new Set(change.ids)
    if (change.action === 'delete' || change.action === 'retract') {
      for (const id of ids) tombstones.add(id)
    }
    const s = get()
    const { items } = applyChange(s, change.action, (i) => ids.has(i.id), new Date().toISOString())
    core.set({ ...s, items, counts: counts ? latest(s.counts, counts) : s.counts })
    // The local guess of a completed or edited item misses its new
    // content (result, title...): ask the server for it.
    if (change.action === 'update' || change.action === 'complete') {
      await refetch(items.filter((i) => ids.has(i.id)).map((i) => i.id))
    }
  }

  function apply(msg: RealtimeMessage, withCounts = true) {
    const counts = withCounts ? msg.counts : null
    if (msg.event === 'arrived') return arrived(msg.id, counts)
    return changed(msg.change, counts)
  }

  async function refresh(opts: { list?: boolean } = {}) {
    const s = get()
    if (!s.ready) return
    const reload = opts.list !== false && s.loaded ? fetchPage(s.filter, true) : undefined
    // Taken after the reload starts, so only a later load or a logout
    // makes this answer stale.
    const mine = seq
    try {
      const res = await http.counts()
      // A logout or a newer load since then already decided the counts.
      if (mine === seq) patch({ counts: latest(get().counts, res.counts) })
    } catch {
      // The next poll, reconnect or server answer tries again.
    }
    await reload
  }

  return {
    store: core.store,

    hydrate(prop, opts = {}) {
      if (prop === undefined) {
        if (waiting) patch({ loading: false })
        return releaseWaiting(false)
      }
      if (prop === null) {
        reset()
        latestIds = []
        core.set(initialState())
        releaseWaiting(false)
        return
      }
      const s = get()
      const source = opts.source ?? 'server'
      const old = source === 'history' || source === 'cached'
      // Props that did not just come from the server (a client-side visit,
      // a history entry, a prefetched page) may predate a change this store
      // already confirmed: taking their counts would undo it on screen.
      // They still count when they are all there is (the first page) or
      // when they name another inbox.
      const same = s.ready && prop.channel === s.channel && prop.url === s.url
      if (source !== 'server' && same) {
        releaseWaiting(true)
        if (old) void refresh({ list: false })
        return
      }
      latestIds = prop.latestIds
      // The channel names the notifiable (user, tenant) and the url the
      // endpoint: when either changes, this is someone else's inbox, even if
      // both revisions happen to match (two users without notifications
      // both have none). Nothing of the previous one may survive.
      const switched = s.ready && (prop.channel !== s.channel || prop.url !== s.url)
      if (switched) reset()
      const stale = s.ready && !switched && prop.revision !== s.revision

      // The revision only says whether the list is stale; the rest of the
      // prop is always the server's latest word. Equal values keep their
      // references, so a page visit that changes nothing re-renders nothing.
      const next: Partial<InboxState> = {}
      if (!s.ready) next.ready = true
      if (prop.url !== s.url) next.url = prop.url
      if (prop.channel !== s.channel) next.channel = prop.channel
      if (prop.revision !== s.revision) next.revision = prop.revision
      if (!sameList(prop.allowedActions, s.allowedActions)) {
        next.allowedActions = prop.allowedActions
      }
      // Another inbox starts from its own counts; the same one only moves
      // forward in time.
      const counts = switched || !s.ready ? prop.counts : latest(s.counts, prop.counts)
      if (!sameCounts(counts, s.counts)) next.counts = counts
      if (switched) {
        Object.assign(next, {
          items: [],
          loaded: false,
          nextCursor: null,
          loading: false,
          error: null,
        })
      }
      if (Object.keys(next).length > 0) patch(next)

      // The list is stale: refresh it without clearing what is on screen.
      if (stale && s.loaded) void fetchPage(s.filter, true)
      releaseWaiting(true)
      // Adopted for lack of anything better, but old: ask for the counts.
      if (old) void refresh({ list: false })
    },

    load,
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
      // The bell shows the new counts now; the list waits for the page.
      if (buffered !== null) return hold(msg)
      return apply(msg)
    },

    refresh,

    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
