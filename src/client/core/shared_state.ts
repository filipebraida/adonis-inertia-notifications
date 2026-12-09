// The shared state as a page's prop describes it, apart from the counts
// store: the provider reads it for the server render without any part.
import type { InboxCategory, InboxSharedProp } from '../../wire.js'
import type { InboxPauseOptions, InboxSharedState } from './inbox_counts.js'

const NO_CHANNELS: string[] = []

/**
 * The prop's announcement channels and spread: none and `0` while the key
 * is absent (announcements off, an older server) or malformed.
 */
export function announcementsOf(prop: InboxSharedProp): { channels: string[]; spread: number } {
  const raw = prop.announcements as unknown
  if (typeof raw !== 'object' || raw === null) return { channels: NO_CHANNELS, spread: 0 }
  const { channels, spread } = raw as { channels?: unknown; spread?: unknown }
  const names = Array.isArray(channels)
    ? channels.filter((c): c is string => typeof c === 'string' && c !== '')
    : []
  return {
    channels: names.length === 0 ? NO_CHANNELS : names,
    spread: typeof spread === 'number' && Number.isFinite(spread) && spread > 0 ? spread : 0,
  }
}

export function initialShared(): InboxSharedState {
  return {
    ready: false,
    url: '',
    channel: null,
    identity: null,
    allowedActions: [],
    counts: { unread: 0, unseen: 0, at: 0 },
    revision: null,
    categories: [],
    tabs: [],
    categoryFilter: false,
    filterCategories: [],
    selectable: true,
    actionError: null,
    pendingActions: {},
    pendingChanges: {},
    inboxAbsent: false,
    signedOut: false,
    pauseOptions: null,
    pausedUntil: null,
    preferences: false,
    announcementChannels: NO_CHANNELS,
    announcementSpread: 0,
    panelOpen: false,
  }
}

/** Stable references: `getServerSnapshot` must not return a new object each call. */
export const SERVER_SHARED: InboxSharedState = Object.freeze(initialShared())

const SERVER_ABSENT: InboxSharedState = Object.freeze({ ...initialShared(), inboxAbsent: true })
const SERVER_SIGNED_OUT: InboxSharedState = Object.freeze({ ...SERVER_ABSENT, signedOut: true })

/**
 * The shared state a store reaches when `hydrate()` takes this prop first: used for
 * the server render and the browser's hydration, so both show the same counts, tabs
 * and chips. A new object per call: memoize it on the prop. Without a prop, the
 * empty state with `inboxAbsent`.
 */
export function serverSharedState(prop: InboxSharedProp | null | undefined): InboxSharedState {
  if (prop === null) return SERVER_SIGNED_OUT
  if (prop === undefined) return SERVER_ABSENT
  return {
    ...initialShared(),
    ready: true,
    url: prop.url,
    channel: prop.channel,
    identity: prop.identity ?? null,
    allowedActions: prop.allowedActions,
    counts: prop.counts,
    revision: prop.revision,
    // Fields a server from before categories and tabs leaves out default.
    categories: prop.categories ?? [],
    tabs: prop.tabs ?? [],
    categoryFilter: chipsOf(prop).length > 0,
    filterCategories: chipsOf(prop),
    selectable: prop.selectable ?? true,
    pauseOptions: pauseOf(prop),
    // By the server's clock, so the server render and hydration agree whatever the
    // browser's clock says.
    pausedUntil: pauseShown(
      pauseOf(prop),
      prop.counts.pausedUntil,
      typeof prop.counts.at === 'number' ? prop.counts.at : -Infinity
    ),
    preferences: prop.preferences === true,
    announcementChannels: announcementsOf(prop).channels,
    announcementSpread: announcementsOf(prop).spread,
  }
}

/**
 * The prop's pause options, `null` while it offers none (absent, `null`,
 * or not an object). Presets that are not a list read as none.
 */
export function pauseOf(prop: InboxSharedProp): InboxPauseOptions | null {
  const pause = prop.pause as unknown
  if (typeof pause !== 'object' || pause === null) return null
  const presets = (pause as { presets?: unknown }).presets
  return Array.isArray(presets) ? (pause as InboxPauseOptions) : { presets: [] }
}

/**
 * The pause to show: `until` while pausing is offered and it is a time
 * after `now`; `null` otherwise (no pause, pausing off, counts that do
 * not say, a time gone by or not a time).
 */
export function pauseShown(
  pause: InboxPauseOptions | null,
  until: string | null | undefined,
  now: number
): string | null {
  if (pause === null || typeof until !== 'string') return null
  const end = parseTime(until)
  return end !== null && end > now ? until : null
}

const NO_CHIPS: InboxCategory[] = []

/**
 * The category chips a prop asks for: its `filterCategories`, or, from a
 * server that predates the list, every category when `categoryFilter` is on.
 */
export function chipsOf(prop: InboxSharedProp): InboxCategory[] {
  if (Array.isArray(prop.filterCategories)) return prop.filterCategories
  return prop.categoryFilter ? (prop.categories ?? NO_CHIPS) : NO_CHIPS
}

/** An ISO time as ms, or `null` (none, or not a date). */
export function parseTime(value: string | null | undefined): number | null {
  if (typeof value !== 'string') return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : time
}
