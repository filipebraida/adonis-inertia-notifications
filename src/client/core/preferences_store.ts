// Adapted from inertiaui/notifications (js/preferences.ts: `createPreferencesStore`,
// `parsePreferences`, `receives`, `setFrequency`, `setNotificationHours`, `parseNotificationHours`,
// `browserTimezone`), MIT, © Protone Media B.V.
import type {
  InboxDigestFrequency,
  InboxNotificationHours,
  InboxWeekday,
  PreferencesResponse,
  PreferencesUpdate,
} from '../../wire.js'
import {
  InboxAbortedError,
  InboxHttpError,
  InboxTimeoutError,
  type HttpTimers,
  type InboxHttp,
} from './http.js'
import { SECOND_REREAD_MS } from './inbox_counts.js'

/** The days of the notification hours, Monday first. */
export const INBOX_WEEKDAYS: readonly InboxWeekday[] = Object.freeze([
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
])

/** Every frequency, in the order a menu offers them (`'instant'` first). */
export const INBOX_DIGEST_FREQUENCIES: readonly InboxDigestFrequency[] = Object.freeze([
  'instant',
  'hourly',
  'daily',
  'weekly',
])

/** A range of notification hours, `HH:MM-HH:MM` in 24 h: the server's rule. */
export const HOURS_RANGE_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$/

/** At most this many ranges of notification hours in a day: the server's rule. */
export const MAX_HOURS_RANGES = 4

/** A busy server (503, `E_INBOX_PREFERENCES_BUSY`) is asked again after this long… */
export const BUSY_RETRY_MS = 1_000
/** …this many times, before the change goes back. */
export const BUSY_RETRIES = 2

/**
 * Why the server refused (422) a frequency or the notification hours: a
 * frequency not offered (`frequency`), a malformed range (`range`), more
 * than 4 ranges in a day (`tooMany`), a week without a range while the
 * hours are on (`emptyWeek`), or anything else such as the zone (`invalid`).
 */
export type PreferencesProblem = 'frequency' | 'range' | 'tooMany' | 'emptyWeek' | 'invalid'

/** A refusal of the server, by the control it belongs to; `message` is the server's (English) text. */
export interface PreferencesInvalid {
  problem: PreferencesProblem
  message: string
}

/** A change of the notification hours: whether they are on, and the ranges of the days that change (an empty list is a day off). */
export type NotificationHoursChange = NonNullable<PreferencesUpdate['notificationHours']>

/**
 * The user's preferences as the store holds them: `data` is the saved
 * table with the choices still being saved on top. `idle` before anything
 * loaded (and after the user changed), `loading` during the first load,
 * `error` when the newest load failed. A later load keeps the table on
 * screen (`reloading`); if it fails, `error` comes with `data` kept and
 * saves still work. The error stays until a load succeeds.
 */
export interface PreferencesState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  data: PreferencesResponse | null
  /** A load runs while a table is on screen. */
  reloading: boolean
  /**
   * What the server refused of the last frequency or hours saves, by
   * control: `frequency:<category>`, `hours:<day>`, or `hours` for the
   * editor as a whole. An entry goes when its control changes again or
   * saves, and on a user change.
   */
  invalid?: Readonly<Record<string, PreferencesInvalid>>
}

/**
 * The preferences table of the current user, shared by every component that
 * shows it. Each switch is shown at once and saved on its own. There is no
 * realtime: another tab sees a change on its next `load()` or save.
 */
export interface PreferencesStore {
  /** The same object until something changes. */
  getState(): PreferencesState
  subscribe(listener: () => void): () => void
  /** Reads the table from `GET {inbox url}/preferences`. Never rejects. */
  load(): Promise<void>
  /** `load()`, unless one is already on its way: components mounting together make one request. Never rejects. */
  loadOnce(): Promise<void>
  /**
   * Shows a table the page already has (a prop, for the server render)
   * without a request. Does nothing once the store has a table, as a prop
   * restored from history is stale. A load on its way is not cancelled and
   * its answer replaces the prop; call `load()` after it for the current table.
   */
  hydrate(data: PreferencesResponse): void
  /**
   * Turns a category on or off on a channel. Ignored for a locked category,
   * a channel it does not offer, or a value already shown. Resolves once
   * saved or put back. Never rejects.
   */
  setPreference(category: string, channel: string, enabled: boolean): Promise<void>
  /** Turns a channel with a switch on or off for every category; as `setPreference`. */
  setChannel(channel: string, enabled: boolean): Promise<void>
  /**
   * Sets how often a category's digest channels reach the user, with the
   * browser's zone. Ignored without `frequencies` in the table, for a
   * category without a frequency, a frequency not offered, or the one
   * shown. Saves like `setPreference`.
   */
  setFrequency(category: string, frequency: InboxDigestFrequency): Promise<void>
  /**
   * Turns the notification hours on or off and changes the ranges of the
   * given days (`{ days: { saturday: ['10:00-14:00'] } }`; an empty list
   * turns a day off), with the browser's zone. Only what differs from the
   * table shown is sent. Ignored without `notificationHours` in the table
   * and for what the server would refuse: a range not `HH:MM-HH:MM`, more
   * than 4 ranges in a day, or a week without a range while the hours are
   * on. Unknown days are left out. Saves like `setPreference`.
   */
  setNotificationHours(change: NotificationHoursChange): Promise<void>
  /** Forgets the table and every answer on its way: the user changed. */
  reset(): void
}

export interface PreferencesStoreOptions {
  /** The inbox routes' url; empty while there is no inbox. */
  url: () => string
  /** A switch could not be saved and went back. */
  onFailure?: (error: unknown) => void
  /** Timers of the second re-read after a timeout; tests pass their own. */
  timers?: HttpTimers
  /** The browser's zone, read only when a frequency or hours save is sent. Defaults to `Intl`'s. */
  timeZone?: () => string | undefined
}

const realTimers: HttpTimers = {
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** The zone of the browser, or `undefined` where `Intl` has none. */
function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

type Channel = PreferencesResponse['channels'][number]
type Category = PreferencesResponse['categories'][number]

/** What a save changes: a switch (a channel's own when the category is null), a frequency, or the hours. */
type Cell =
  | { kind: 'switch'; category: string | null; channel: string }
  | { kind: 'frequency'; category: string }
  | { kind: 'hours' }

/** The value of a cell; for the hours, the change still to save. */
type CellValue = boolean | InboxDigestFrequency | NotificationHoursChange

const IDLE: PreferencesState = Object.freeze({ status: 'idle', data: null, reloading: false })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const textOr = (value: unknown, fallback: string): string =>
  typeof value === 'string' ? value : fallback

const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)

const isFrequency = (value: unknown): value is InboxDigestFrequency =>
  INBOX_DIGEST_FREQUENCIES.includes(value as InboxDigestFrequency)

const isWeekday = (value: unknown): value is InboxWeekday =>
  INBOX_WEEKDAYS.includes(value as InboxWeekday)

/** Whether a value is a range of notification hours, `HH:MM-HH:MM`. */
export const isHoursRange = (value: unknown): value is string =>
  typeof value === 'string' && HOURS_RANGE_PATTERN.test(value)

/** Ranges compare as their sorted text: they hold no commas. */
const sameRanges = (a: readonly string[], b: readonly string[]): boolean => a.join() === b.join()

/** The hours of an answer: every day, its valid ranges sorted by start; `undefined` for anything else. */
function readHours(value: unknown): InboxNotificationHours | undefined {
  if (!isRecord(value) || !isRecord(value.days)) return undefined
  const days = value.days
  return {
    enabled: value.enabled === true,
    days: Object.fromEntries(
      INBOX_WEEKDAYS.map((day) => [
        day,
        (Array.isArray(days[day]) ? days[day].filter(isHoursRange) : []).sort(),
      ])
    ) as InboxNotificationHours['days'],
  }
}

/**
 * The table an answer holds, or null. Entries without a key are dropped and
 * fields an older server leaves out take defaults. The optional keys
 * (`frequencies`, `notificationHours`, `timezone`) are kept only when
 * present: absent means the feature is off and nothing of it is sent.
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
            digest: channel.digest === true,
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
            frequency: isFrequency(category.frequency) ? category.frequency : null,
          },
        ]
      : []
  )
  const table: PreferencesResponse = { channels, groups, categories }
  const offered = value.frequencies
  if (Array.isArray(offered)) {
    table.frequencies = INBOX_DIGEST_FREQUENCIES.filter((frequency) => offered.includes(frequency))
  }
  const hours = readHours(value.notificationHours)
  if (hours !== undefined) table.notificationHours = hours
  if (typeof value.timezone === 'string' || value.timezone === null) {
    table.timezone = value.timezone
  }
  return table
}

/** A preferences table from a page prop, read as the store reads an answer. Internal: used on the server render. */
export function readPreferences(value: unknown): PreferencesResponse | null {
  return normalize(value)
}

/**
 * Whether the user receives the category on the channel, as the server
 * decides: always for a locked category and for what the table does not
 * cover; otherwise while the choice and the channel are on. Push also needs
 * the category on in the app, see `needsInbox`.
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
 * the push one, the category offers an `inbox` channel, and the user does
 * not receive it there. A locked category never waits.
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

/** Whether a category's frequency changes anything: it has one and the user receives it on a digest channel. */
export function frequencyApplies(data: PreferencesResponse, category: string): boolean {
  const entry = data.categories.find(({ key }) => key === category)
  if (!entry || entry.frequency === null) return false
  return data.channels.some(
    (channel) =>
      channel.digest &&
      Object.hasOwn(entry.channels, channel.key) &&
      receives(data, category, channel.key)
  )
}

/** The week has a range on some day. */
export const weekHasHours = (days: Readonly<Record<InboxWeekday, readonly string[]>>): boolean =>
  INBOX_WEEKDAYS.some((day) => (days[day]?.length ?? 0) > 0)

const keyOf = (cell: Cell): string =>
  cell.kind === 'switch'
    ? JSON.stringify([cell.category, cell.channel])
    : cell.kind === 'frequency'
      ? JSON.stringify(['frequency', cell.category])
      : '"hours"'

/** The server's value of a cell in a table; `undefined` when the table does not have it. */
function valueIn(
  data: PreferencesResponse,
  cell: Cell
): boolean | InboxDigestFrequency | InboxNotificationHours | undefined {
  if (cell.kind === 'hours') return data.notificationHours
  if (cell.kind === 'frequency') {
    return data.categories.find(({ key }) => key === cell.category)?.frequency ?? undefined
  }
  if (cell.category === null) return data.channels.find(({ key }) => key === cell.channel)?.enabled
  return data.categories.find(({ key }) => key === cell.category)?.channels[cell.channel]
}

/** The hours with a change on top. */
const withHours = (
  hours: InboxNotificationHours,
  change: NotificationHoursChange
): InboxNotificationHours => ({
  enabled: change.enabled ?? hours.enabled,
  days: change.days ? { ...hours.days, ...change.days } : hours.days,
})

/** What of a change of the hours a table does not have yet; null when it has it all. */
function hoursLeft(
  hours: InboxNotificationHours | undefined,
  change: NotificationHoursChange
): NotificationHoursChange | null {
  if (hours === undefined) return change
  const left: NotificationHoursChange = {}
  if (change.enabled !== undefined && change.enabled !== hours.enabled)
    left.enabled = change.enabled
  for (const [day, ranges] of Object.entries(change.days ?? {}) as Array<
    [InboxWeekday, string[]]
  >) {
    if (!sameRanges(hours.days[day], ranges)) left.days = { ...left.days, [day]: ranges }
  }
  return left.enabled === undefined && left.days === undefined ? null : left
}

/** Whether a table has the value of a cell (for the hours, every part of the change). */
function applied(data: PreferencesResponse, cell: Cell, value: CellValue): boolean {
  if (cell.kind === 'hours') {
    return (
      data.notificationHours !== undefined &&
      hoursLeft(data.notificationHours, value as NotificationHoursChange) === null
    )
  }
  return valueIn(data, cell) === value
}

/** The table with the value in the cell; a cell the server stopped offering stays out. */
function withValue(
  data: PreferencesResponse,
  cell: Cell,
  value: CellValue | undefined
): PreferencesResponse {
  if (cell.kind === 'hours') {
    return data.notificationHours !== undefined && isRecord(value)
      ? { ...data, notificationHours: withHours(data.notificationHours, value) }
      : data
  }
  if (cell.kind === 'frequency') {
    if (!isFrequency(value)) return data
    return {
      ...data,
      categories: data.categories.map((entry) =>
        entry.key === cell.category && entry.frequency !== null
          ? { ...entry, frequency: value }
          : entry
      ),
    }
  }
  const { category, channel } = cell
  if (typeof value !== 'boolean' || valueIn(data, cell) === undefined) return data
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

/**
 * The table with one cell's value taken from another table, as the other
 * may be older than another cell's save. A frequency or hours save also
 * takes the zone saved with it.
 */
function withCellOf(
  to: PreferencesResponse,
  cell: Cell,
  from: PreferencesResponse
): PreferencesResponse {
  if (cell.kind === 'switch' || cell.kind === 'frequency') {
    const next = withValue(to, cell, valueIn(from, cell) as CellValue | undefined)
    return cell.kind === 'frequency' ? withZoneOf(next, from) : next
  }
  return from.notificationHours !== undefined && to.notificationHours !== undefined
    ? withZoneOf({ ...to, notificationHours: from.notificationHours }, from)
    : to
}

const withZoneOf = (to: PreferencesResponse, from: PreferencesResponse): PreferencesResponse =>
  to.timezone !== undefined && from.timezone !== undefined ? { ...to, timezone: from.timezone } : to

/** What a cell's control is called in `invalid`. */
const controlsOf = (cell: Cell, value: CellValue): string[] =>
  cell.kind === 'frequency'
    ? [`frequency:${cell.category}`]
    : cell.kind === 'hours'
      ? [
          'hours',
          ...Object.keys((value as NotificationHoursChange).days ?? {}).map(
            (day) => `hours:${day}`
          ),
        ]
      : []

/** Where the server's 422 errors belong, by the request field they name. */
function placesOf(error: unknown, cell: Cell): Array<[string, PreferencesInvalid]> {
  if (!(error instanceof InboxHttpError) || error.status !== 422) return []
  const body = error.body
  const errors = isRecord(body) && Array.isArray(body.errors) ? body.errors.filter(isRecord) : []
  return errors.flatMap((entry): Array<[string, PreferencesInvalid]> => {
    const field = entry.field
    const message = textOr(entry.message, '')
    if (typeof field !== 'string') return []
    if (field.startsWith('frequencies.')) {
      return [
        [`frequency:${field.slice('frequencies.'.length)}`, { problem: 'frequency', message }],
      ]
    }
    const day = /^notificationHours\.days\.([a-z]+)(\.\d+)?$/.exec(field)
    if (day) {
      return [[`hours:${day[1]}`, { problem: day[2] ? 'range' : 'tooMany', message }]]
    }
    if (field === 'notificationHours.days') return [['hours', { problem: 'emptyWeek', message }]]
    if (field.startsWith('notificationHours') || field === 'timezone') {
      const control = cell.kind === 'frequency' ? `frequency:${cell.category}` : 'hours'
      return [[control, { problem: 'invalid', message }]]
    }
    return []
  })
}

/** The server's text of a refused zone. */
function zoneMessage(error: unknown): string {
  const body = error instanceof InboxHttpError ? error.body : undefined
  const [first] = isRecord(body) && Array.isArray(body.errors) ? body.errors : []
  return isRecord(first) ? textOr(first.message, '') : ''
}

/** A queued change of the hours without the parts the server just refused; parts changed since stay. */
function withoutRefused(
  newest: NotificationHoursChange,
  refused: NotificationHoursChange
): { kept: NotificationHoursChange; dropped: boolean } {
  const kept: NotificationHoursChange = {}
  let dropped = false
  if (newest.enabled !== undefined) {
    if (newest.enabled === refused.enabled) dropped = true
    else kept.enabled = newest.enabled
  }
  for (const [day, ranges] of Object.entries(newest.days ?? {}) as Array<
    [InboxWeekday, string[]]
  >) {
    const sent = refused.days?.[day]
    if (sent !== undefined && sameRanges(sent, ranges)) dropped = true
    else kept.days = { ...kept.days, [day]: ranges }
  }
  return { kept, dropped }
}

/** Every error of a 422 names the zone alone. */
function onlyZoneRefused(error: unknown): boolean {
  if (!(error instanceof InboxHttpError) || error.status !== 422) return false
  const body = error.body
  const errors = isRecord(body) && Array.isArray(body.errors) ? body.errors : []
  return errors.length > 0 && errors.every((entry) => isRecord(entry) && entry.field === 'timezone')
}

export function createPreferencesStore(
  http: Pick<InboxHttp, 'preferences' | 'savePreferences'>,
  opts: PreferencesStoreOptions
): PreferencesStore {
  // Moves when the user changes, so answers for the previous user are ignored.
  let generation = 0
  // Moves with each load: only the newest one's answer counts.
  let request = 0
  let tick = 0
  // Loads and hydrates that went through, so a re-read knows it did.
  let reads = 0
  let loading: Promise<void> | null = null
  // Whether the newest load is still waiting for its answer.
  let pending = false
  // The table as the server saved it.
  let saved: PreferencesResponse | null = null
  // The newest choice of each cell being saved, the saves in flight (one per
  // cell), and when each cell was last saved.
  const wanted = new Map<string, { cell: Cell; value: CellValue }>()
  const sending = new Map<string, Promise<void>>()
  const acknowledged = new Map<string, { cell: Cell; at: number }>()
  let invalid: Record<string, PreferencesInvalid> = {}
  let state: PreferencesState = IDLE
  const listeners = new Set<() => void>()
  const timers = opts.timers ?? realTimers
  const timeZone = opts.timeZone ?? browserTimeZone
  // Waits a reset ends at once.
  const waits = new Set<{ handle: unknown; done: () => void }>()
  let rereading: Promise<boolean> | null = null
  let queued: Promise<boolean> | null = null

  const update = ({ status, data }: Omit<PreferencesState, 'reloading' | 'invalid'>) => {
    state = { status, data, reloading: pending && data !== null }
    if (Object.keys(invalid).length > 0) state.invalid = invalid
    for (const listener of [...listeners]) listener()
  }

  const show = (status: PreferencesState['status'] = state.status) =>
    update({
      status,
      data:
        saved &&
        [...wanted.values()].reduce((data, { cell, value }) => withValue(data, cell, value), saved),
    })

  const clearInvalid = (controls: string[]) => {
    if (!controls.some((control) => Object.hasOwn(invalid, control))) return
    invalid = Object.fromEntries(
      Object.entries(invalid).filter(([control]) => !controls.includes(control))
    )
  }

  async function load(): Promise<void> {
    const current = generation
    const id = ++request
    const startedAt = tick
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
        // A read may predate a save made while it ran: keep the save's answer.
        const before = saved
        saved = [...acknowledged.values()]
          .filter(({ at }) => at > startedAt)
          .reduce((data, { cell }) => (before ? withCellOf(data, cell, before) : data), answer)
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
   * it, as it may predate the save's request giving up.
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

  /** The body of a save: only its cell. Frequency and hours go with the browser's zone if the table has `timezone`. */
  function bodyOf(cell: Cell, value: CellValue): PreferencesUpdate {
    if (cell.kind === 'switch') {
      return cell.category === null
        ? { channels: { [cell.channel]: value as boolean } }
        : { preferences: { [cell.category]: { [cell.channel]: value as boolean } } }
    }
    const zone = saved?.timezone !== undefined ? timeZone() : undefined
    const body: PreferencesUpdate =
      cell.kind === 'frequency'
        ? { frequencies: { [cell.category]: value as InboxDigestFrequency } }
        : { notificationHours: value as NotificationHoursChange }
    if (typeof zone === 'string' && zone !== '') body.timezone = zone
    return body
  }

  /**
   * Posts a save. A busy server (503, nothing written) is retried a few
   * times; a refused zone alone is dropped and the rest resent.
   */
  async function post(cell: Cell, value: CellValue, current: number): Promise<unknown> {
    let body = bodyOf(cell, value)
    let busyRetries = 0
    for (;;) {
      try {
        return await http.savePreferences(body)
      } catch (error) {
        if (current !== generation) throw error
        if (error instanceof InboxHttpError && error.status === 503 && busyRetries < BUSY_RETRIES) {
          busyRetries++
          await wait(BUSY_RETRY_MS)
          if (current !== generation) throw new InboxAbortedError()
          continue
        }
        if (body.timezone !== undefined && onlyZoneRefused(error)) {
          body = { ...body }
          delete body.timezone
          // Hours and digests keep the zone saved before; the editor shows this.
          invalid = { ...invalid, timezone: { problem: 'invalid', message: zoneMessage(error) } }
          continue
        }
        throw error
      }
    }
  }

  async function send(cell: Cell, key: string): Promise<void> {
    const current = generation
    const value = wanted.get(key)!.value
    let failure: unknown = null
    // A 422 on the hours: the week shown may be stale, so reload the table.
    let refusedHours = false
    try {
      const answer = normalize(await post(cell, value, current))
      if (current !== generation) return
      if (answer === null || valueIn(answer, cell) === undefined) {
        // The server ignored the cell: nothing says it was saved.
        failure = new Error('The preferences answer left the switch out')
      } else {
        // Only this cell; the answer may predate another cell's save.
        saved = withCellOf(saved!, cell, answer)
        acknowledged.set(key, { cell, at: ++tick })
        // E.g. a category locked meanwhile.
        if (!applied(answer, cell, value)) {
          failure = new Error('The preferences answer kept another value')
        } else {
          clearInvalid(controlsOf(cell, value))
        }
      }
    } catch (error) {
      if (current !== generation) return
      if (error instanceof InboxTimeoutError) {
        // No answer in time, but the server may have saved it: keep the
        // cell while the table is read again. A read saying "not applied" is
        // followed by a second one, as the slow request may still commit.
        let read = await reread()
        if (current !== generation) return
        if (read && !applied(saved!, cell, value)) {
          await wait(SECOND_REREAD_MS)
          if (current !== generation) return
          read = await reread()
          if (current !== generation) return
        }
        if (!read || !applied(saved!, cell, value)) failure = error
      } else if (!(error instanceof InboxAbortedError)) {
        failure = error
        const places = placesOf(error, cell)
        if (places.length > 0) invalid = { ...invalid, ...Object.fromEntries(places) }
        refusedHours =
          cell.kind === 'hours' && error instanceof InboxHttpError && error.status === 422
      }
    }
    let newest = wanted.get(key)?.value
    // Refused parts of the hours leave the queued change.
    let refusedDropped = false
    if (refusedHours && newest !== undefined && newest !== value) {
      const { kept, dropped } = withoutRefused(
        newest as NotificationHoursChange,
        value as NotificationHoursChange
      )
      newest = kept
      refusedDropped = dropped
    }
    // Only the newest choice's failure is reported.
    if (failure !== null && (newest === value || refusedDropped)) opts.onFailure?.(failure)
    if (newest === value || newest === undefined) {
      wanted.delete(key)
    } else {
      // Changed again meanwhile: save what the server does not have yet.
      const left =
        cell.kind === 'hours'
          ? hoursLeft(saved!.notificationHours, newest as NotificationHoursChange)
          : applied(saved!, cell, newest)
            ? null
            : newest
      if (left === null) wanted.delete(key)
      else wanted.set(key, { cell, value: left })
    }
    show()
    if (refusedHours) void load()
    if (wanted.has(key)) await send(cell, key)
  }

  // Shows the change at once and saves it after any save of the same cell in flight.
  function change(cell: Cell, value: CellValue): Promise<void> {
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

  /** The part of a change of the hours that differs from those shown; null when invalid or nothing. */
  function hoursChange(
    hours: InboxNotificationHours,
    given: NotificationHoursChange
  ): NotificationHoursChange | null {
    if (!isRecord(given)) return null
    const asked: NotificationHoursChange = {}
    if (given.enabled !== undefined) {
      if (typeof given.enabled !== 'boolean') return null
      asked.enabled = given.enabled
    }
    if (given.days !== undefined) {
      if (!isRecord(given.days)) return null
      for (const [day, ranges] of Object.entries(given.days)) {
        if (!isWeekday(day)) continue
        if (
          !Array.isArray(ranges) ||
          ranges.length > MAX_HOURS_RANGES ||
          !ranges.every(isHoursRange)
        ) {
          return null
        }
        asked.days = { ...asked.days, [day]: [...ranges].sort() }
      }
    }
    const next = withHours(hours, asked)
    if (next.enabled && !weekHasHours(next.days)) return null
    return hoursLeft(hours, asked)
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
    loadOnce: () => loading ?? load(),
    hydrate(data) {
      // Only the first table: a load that answered is newer.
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
      return shown === enabled
        ? Promise.resolve()
        : change({ kind: 'switch', category, channel }, enabled)
    },
    setChannel(channel, enabled) {
      const entry = state.data?.channels.find(({ key }) => key === channel)
      if (!entry?.globalSwitch || typeof enabled !== 'boolean' || entry.enabled === enabled) {
        return Promise.resolve()
      }
      return change({ kind: 'switch', category: null, channel }, enabled)
    },
    setFrequency(category, frequency) {
      const data = state.data
      const entry = data?.categories.find(({ key }) => key === category)
      if (
        !entry ||
        entry.frequency === null ||
        !isFrequency(frequency) ||
        !data!.frequencies?.includes(frequency) ||
        entry.frequency === frequency
      ) {
        return Promise.resolve()
      }
      clearInvalid([`frequency:${category}`, 'timezone'])
      return change({ kind: 'frequency', category }, frequency)
    },
    setNotificationHours(given) {
      const hours = state.data?.notificationHours
      if (hours === undefined) return Promise.resolve()
      const asked = hoursChange(hours, given)
      if (asked === null) return Promise.resolve()
      const cell: Cell = { kind: 'hours' }
      clearInvalid([...controlsOf(cell, asked), 'timezone'])
      const before = wanted.get(keyOf(cell))?.value as NotificationHoursChange | undefined
      const value: NotificationHoursChange = { ...before, ...asked }
      if (before?.days || asked.days) value.days = { ...before?.days, ...asked.days }
      return change(cell, value)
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
      invalid = {}
      update(IDLE)
      // A table on screen reloads for the new user, once the inbox has their url.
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
