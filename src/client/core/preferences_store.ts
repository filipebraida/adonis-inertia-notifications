// Adapted from inertiaui/notifications (js/preferences.ts: `createPreferencesStore`, `parsePreferences`, `receives`), MIT, © Protone Media B.V.
import type { PreferencesResponse, PreferencesUpdate } from '../../wire.js'
import { InboxAbortedError, InboxTimeoutError, type HttpTimers, type InboxHttp } from './http.js'
import { SECOND_REREAD_MS } from './inbox_store.js'

/**
 * The user's preferences as the store holds them: `data` is the table the
 * server saved, with the choices still being saved shown on top. `idle`
 * before anything loaded (and after the user changed), `loading` during
 * the first load, `error` when the newest load failed. A later load runs
 * with the table still on screen (`reloading`); when it fails, `error`
 * comes with the table kept (`data` not null), and the switches still
 * save. The error stays until a load succeeds: a save does not clear it.
 */
export interface PreferencesState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  data: PreferencesResponse | null
  /** A load runs while a table is on screen (a retry after an error, among others). */
  reloading: boolean
}

/**
 * The preferences table of the current user, shared by every component
 * that shows it. Each switch is saved on its own and shown at once; there
 * is no realtime for preferences (another tab sees a change on its next
 * `load()`).
 */
export interface PreferencesStore {
  /** The same object until something changes. */
  getState(): PreferencesState
  subscribe(listener: () => void): () => void
  /** Reads the table from `GET {inbox url}/preferences`. Never rejects. */
  load(): Promise<void>
  /**
   * Shows a table the page already has (a page prop, for the server
   * render), without a request. Only while the store has no table (`idle`,
   * the first load still on its way, or a failed first load): once it has
   * one, it does nothing, as a page prop restored from history is stale by
   * nature. A load on its way is not cancelled, and its answer replaces the
   * prop. The component still calls `load()` after it, to read the current
   * table.
   */
  hydrate(data: PreferencesResponse): void
  /**
   * Turns a category on or off on a channel. Ignored for a locked
   * category, a channel the category does not offer, or a value it already
   * shows. Resolves once the switch is saved (or put back). Never rejects.
   */
  setPreference(category: string, channel: string, enabled: boolean): Promise<void>
  /** Turns a channel with a switch on or off for every category; as `setPreference`. */
  setChannel(channel: string, enabled: boolean): Promise<void>
  /** Forgets the table and every answer on its way: the user changed. */
  reset(): void
}

export interface PreferencesStoreOptions {
  /** The inbox routes' url; empty while there is no inbox. */
  url: () => string
  /** A switch could not be saved, and went back: the error toast. */
  onFailure?: (error: unknown) => void
  /** The timer of the second re-read after a timeout; tests pass their own. */
  timers?: HttpTimers
}

const realTimers: HttpTimers = {
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

type Channel = PreferencesResponse['channels'][number]
type Category = PreferencesResponse['categories'][number]

/** A switch: a channel of a category, or a channel's own switch when the category is null. */
interface Cell {
  category: string | null
  channel: string
}

const IDLE: PreferencesState = Object.freeze({ status: 'idle', data: null, reloading: false })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const textOr = (value: unknown, fallback: string): string =>
  typeof value === 'string' ? value : fallback

const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/**
 * The table an answer holds, or null for anything else. Entries without a
 * key are left out, and fields an older server leaves out take their
 * default (no `groups` is no groups).
 */
function normalize(value: unknown): PreferencesResponse | null {
  if (!isRecord(value) || !Array.isArray(value.channels) || !Array.isArray(value.categories)) {
    return null
  }
  const channels = value.channels.filter(isRecord).flatMap((channel): Channel[] =>
    typeof channel.key === 'string'
      ? [
          {
            key: channel.key,
            label: textOr(channel.label, channel.key),
            globalSwitch: channel.globalSwitch === true,
            enabled: channel.enabled !== false,
            digest: false,
            inbox: channel.inbox === true,
            push: channel.push === true,
          },
        ]
      : []
  )
  const groups = (Array.isArray(value.groups) ? value.groups : [])
    .filter(isRecord)
    .flatMap((group) =>
      typeof group.key === 'string'
        ? [
            {
              key: group.key,
              label: textOr(group.label, group.key),
              description: textOrNull(group.description),
            },
          ]
        : []
    )
  const categories = value.categories.filter(isRecord).flatMap((category): Category[] =>
    typeof category.key === 'string'
      ? [
          {
            key: category.key,
            label: textOr(category.label, category.key),
            description: textOrNull(category.description),
            group: textOrNull(category.group),
            locked: category.locked === true,
            channels: Object.fromEntries(
              Object.entries(isRecord(category.channels) ? category.channels : {}).filter(
                (entry): entry is [string, boolean] => typeof entry[1] === 'boolean'
              )
            ),
            frequency: null,
          },
        ]
      : []
  )
  return { channels, groups, categories }
}

/**
 * A preferences table handed in by the page (a page prop), read as the
 * store reads an answer; `null` when it is not one. Internal: the React
 * component shows it on the server render, before the store has it.
 */
export function readPreferences(value: unknown): PreferencesResponse | null {
  return normalize(value)
}

/**
 * Whether the user receives the category on the channel, as the server
 * decides it: always for a locked category, and for what the preferences
 * do not cover (a category outside the table, a channel the category does
 * not offer); otherwise while both the choice and the channel are on. The
 * push channel also needs the category on in the app (decision 15 of
 * Stage 5: push only sends what the inbox stores), see `needsInbox`.
 */
export function receives(data: PreferencesResponse, category: string, channel: string): boolean {
  const entry = data.categories.find(({ key }) => key === category)
  if (!entry || entry.locked) return true
  const choice = entry.channels[channel]
  const own = data.channels.find(({ key }) => key === channel)
  if (choice === undefined || !own) return true
  return own.enabled && choice && !needsInbox(data, category, channel)
}

/**
 * Whether the category's push waits for its in-app channel: the channel is
 * the push one (`push` mark), the table has another channel marked `inbox`
 * that the category offers, and the user does not receive the category
 * there (that choice off, or the in-app channel off at its own switch). A
 * locked category never waits. Internal: `receives` and the table use it.
 */
export function needsInbox(data: PreferencesResponse, category: string, channel: string): boolean {
  const own = data.channels.find(({ key }) => key === channel)
  if (!own?.push || own.inbox) return false
  const entry = data.categories.find(({ key }) => key === category)
  const inbox = data.channels.find((candidate) => candidate.inbox)
  if (!entry || entry.locked || !inbox) return false
  const choice = entry.channels[inbox.key]
  if (choice === undefined) return false
  return !(inbox.enabled && choice)
}

/** Whether the category is locked: always sent, its switches shown on and fixed. */
export function isLocked(data: PreferencesResponse, category: string): boolean {
  return data.categories.some(({ key, locked }) => key === category && locked)
}

const keyOf = ({ category, channel }: Cell): string => JSON.stringify([category, channel])

function valueIn(data: PreferencesResponse, { category, channel }: Cell): boolean | undefined {
  if (category === null) return data.channels.find(({ key }) => key === channel)?.enabled
  return data.categories.find(({ key }) => key === category)?.channels[channel]
}

/**
 * The table with the value in the switch. Only a switch the table has
 * takes it, so one the server stopped offering stays out; the rest keeps
 * its references.
 */
function withValue(
  data: PreferencesResponse,
  { category, channel }: Cell,
  value: boolean | undefined
): PreferencesResponse {
  if (typeof value !== 'boolean' || valueIn(data, { category, channel }) === undefined) return data
  if (category === null) {
    return {
      ...data,
      channels: data.channels.map((entry) =>
        entry.key === channel ? { ...entry, enabled: value } : entry
      ),
    }
  }
  return {
    ...data,
    categories: data.categories.map((entry) =>
      entry.key === category
        ? { ...entry, channels: { ...entry.channels, [channel]: value } }
        : entry
    ),
  }
}

/** Each save carries only its switch. */
const bodyOf = ({ category, channel }: Cell, value: boolean): PreferencesUpdate =>
  category === null
    ? { channels: { [channel]: value } }
    : { preferences: { [category]: { [channel]: value } } }

export function createPreferencesStore(
  http: Pick<InboxHttp, 'preferences' | 'savePreferences'>,
  opts: PreferencesStoreOptions
): PreferencesStore {
  // Moves when the user changes, so that answers for the previous user are ignored.
  let generation = 0
  // Moves with each load: only the newest one's answer counts.
  let request = 0
  let tick = 0
  // The loads (and hydrates) that went through, so a re-read knows it did.
  let reads = 0
  // The newest load on its way.
  let loading: Promise<void> | null = null
  // Whether the newest load is still waiting for its answer.
  let pending = false
  // The table as the server saved it.
  let saved: PreferencesResponse | null = null
  // The user's newest choice of each switch being saved, the saves on their
  // way (at most one per switch), and when each switch was last saved.
  const wanted = new Map<string, { cell: Cell; value: boolean }>()
  const sending = new Map<string, Promise<void>>()
  const acknowledged = new Map<string, { cell: Cell; at: number }>()
  let state: PreferencesState = IDLE
  const listeners = new Set<() => void>()
  const timers = opts.timers ?? realTimers
  // The waits before a second re-read, which a reset ends at once.
  const waits = new Set<{ handle: unknown; done: () => void }>()
  // The re-read on its way, and the one more asked for while it runs.
  let rereading: Promise<boolean> | null = null
  let queued: Promise<boolean> | null = null

  const update = (next: Omit<PreferencesState, 'reloading'>) => {
    state = { ...next, reloading: pending && next.data !== null }
    for (const listener of [...listeners]) listener()
  }

  // Shows what the server saved, with the choices still being saved.
  const show = (status: PreferencesState['status'] = state.status) =>
    update({
      status,
      data:
        saved &&
        [...wanted.values()].reduce((data, { cell, value }) => withValue(data, cell, value), saved),
    })

  async function load(): Promise<void> {
    const current = generation
    const id = ++request
    const startedAt = tick
    // A failed load says so; a table already on screen stays.
    const fail = () => {
      pending = false
      update({ status: 'error', data: state.data })
    }
    if (opts.url() === '') return fail()
    pending = true
    update(saved === null ? { status: 'loading', data: null } : state)
    const running = (async () => {
      try {
        const answer = normalize(await http.preferences())
        if (current !== generation || id !== request) return
        if (answer === null) return fail()
        pending = false
        // A switch saved after the request started keeps what the server
        // answered to the save: this read may predate it.
        const before = saved
        saved = [...acknowledged.values()]
          .filter(({ at }) => at > startedAt)
          .reduce(
            (data, { cell }) => (before ? withValue(data, cell, valueIn(before, cell)) : data),
            answer
          )
        reads++
        show('ready')
      } catch {
        if (current === generation && id === request) fail()
      }
    })()
    loading = running
    await running
    if (loading === running) loading = null
  }

  /** Reads the table again, through any newer load; whether a read went through. */
  async function readOnce(): Promise<boolean> {
    const before = reads
    await load()
    while (loading) await loading
    return reads > before
  }

  /**
   * A re-read after a save without an answer. Saves that time out together
   * share them: one asked while another runs waits for one more read after
   * it (it may have been sent before the save's own request gave up), and
   * every save asking meanwhile shares that one.
   */
  function reread(): Promise<boolean> {
    if (rereading === null) {
      const running: Promise<boolean> = readOnce().finally(() => {
        if (rereading === running) rereading = null
      })
      rereading = running
      return running
    }
    if (queued === null) {
      const current = generation
      const next: Promise<boolean> = rereading.then(() => {
        if (queued === next) queued = null
        return current === generation ? reread() : false
      })
      queued = next
    }
    return queued
  }

  /** Resolves after `ms`, or at once on a reset (the caller checks `generation`). */
  function wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const entry = { handle: null as unknown, done: resolve }
      entry.handle = timers.setTimer(() => {
        waits.delete(entry)
        resolve()
      }, ms)
      waits.add(entry)
    })
  }

  async function send(cell: Cell, key: string): Promise<void> {
    const current = generation
    const enabled = wanted.get(key)!.value
    let failure: unknown = null
    try {
      const answer = normalize(await http.savePreferences(bodyOf(cell, enabled)))
      if (current !== generation) return
      const value = answer === null ? undefined : valueIn(answer, cell)
      if (value === undefined) {
        // The server ignored the switch (no longer offered, or not a table):
        // nothing says it was saved.
        failure = new Error('The preferences answer left the switch out')
      } else {
        // Only this switch: the answer may be older than another switch's save.
        saved = withValue(saved!, cell, value)
        acknowledged.set(key, { cell, at: ++tick })
        // It kept another value (a category locked meanwhile).
        if (value !== enabled) failure = new Error('The preferences answer kept another value')
      }
    } catch (error) {
      if (current !== generation) return
      if (error instanceof InboxTimeoutError) {
        // No answer in time: the server may have saved it all the same. The
        // switch stays as the user left it (and its queue waits) while the
        // table is read again. A read that says "not applied" is followed
        // by a second one a little later, as the slow request may still be
        // committed (the inbox's rule); only then, or with no read at all,
        // the switch goes back.
        let read = await reread()
        if (current !== generation) return
        if (read && valueIn(saved!, cell) !== enabled) {
          await wait(SECOND_REREAD_MS)
          if (current !== generation) return
          read = await reread()
          if (current !== generation) return
        }
        if (!read || valueIn(saved!, cell) !== enabled) failure = error
      } else if (!(error instanceof InboxAbortedError)) {
        failure = error
      }
    }
    const newest = wanted.get(key)?.value
    // A newer choice of the switch reports for itself, or is what the
    // server has: only the newest choice's failure is told.
    if (failure !== null && newest === enabled) opts.onFailure?.(failure)
    // The user changed the switch again meanwhile, unless back to what the server has.
    if (newest === enabled || newest === valueIn(saved!, cell)) wanted.delete(key)
    show()
    if (wanted.has(key)) await send(cell, key)
  }

  // Shows the change at once and saves it, after the save of the same switch on its way.
  function change(cell: Cell, value: boolean): Promise<void> {
    const key = keyOf(cell)
    wanted.set(key, { cell, value })
    show()
    const running = sending.get(key)
    if (running) return running
    const current = generation
    const saving = send(cell, key).finally(() => {
      if (current === generation) sending.delete(key)
    })
    sending.set(key, saving)
    return saving
  }

  const store: PreferencesStore = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    load,
    hydrate(data) {
      // Only the first table: a load that answered is newer. A load on its
      // way answers over it.
      if (saved !== null) return
      const answer = normalize(data)
      if (answer === null) return
      saved = answer
      reads++
      show('ready')
    },
    setPreference(category, channel, enabled) {
      const entry = state.data?.categories.find(({ key }) => key === category)
      const shown = entry?.channels[channel]
      if (!entry || entry.locked || typeof enabled !== 'boolean' || shown === undefined) {
        return Promise.resolve()
      }
      return shown === enabled ? Promise.resolve() : change({ category, channel }, enabled)
    },
    setChannel(channel, enabled) {
      const entry = state.data?.channels.find(({ key }) => key === channel)
      if (!entry?.globalSwitch || typeof enabled !== 'boolean' || entry.enabled === enabled) {
        return Promise.resolve()
      }
      return change({ category: null, channel }, enabled)
    },
    reset() {
      generation++
      request++
      pending = false
      saved = null
      loading = null
      rereading = null
      queued = null
      for (const entry of waits) {
        timers.clearTimer(entry.handle)
        entry.done()
      }
      waits.clear()
      wanted.clear()
      sending.clear()
      acknowledged.clear()
      update(IDLE)
      // A table on screen shows the new user's preferences. Later, so the
      // inbox has taken the new user's url by then.
      if (listeners.size > 0) {
        const current = generation
        queueMicrotask(() => {
          if (current === generation && state.status === 'idle' && opts.url() !== '') void load()
        })
      }
    },
  }
  return store
}
