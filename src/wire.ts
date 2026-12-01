/**
 * The JSON contract between the server and the browser: every shape the
 * routes answer, the shared prop and the toasts carry, plus the two header
 * names both sides use. It is the single source of truth for both sides,
 * which is why this module imports nothing and augments nothing. A browser
 * tsconfig can import it through `adonis-inertia-notifications/wire` without
 * pulling the AdonisJS module augmentations (and their packages) into the
 * client build.
 */

/**
 * Request header carrying the realtime connection id of the tab that made a
 * change. The server leaves that tab out of the broadcast, since it already
 * applied the change from the HTTP response.
 */
export const TRANSMIT_UID_HEADER = 'x-transmit-uid'

/** Response header with the toasts of a JSON response, base64 of a `ToastData[]`. */
export const TOASTS_HEADER = 'X-Notifications-Toasts'

export type ToastType = 'success' | 'info' | 'warning' | 'error'

/**
 * A button or link attached to an item or a toast. `url` is `null` for
 * client-side actions (`event`) and for urls refused as unsafe.
 */
export interface ActionData {
  label: string
  url: string | null
  method: 'get' | 'post' | 'put' | 'patch' | 'delete'
  data: Record<string, unknown> | null
  external: boolean
  newTab: boolean
  event: string | null
  payload: Record<string, unknown> | null
}

/**
 * What is stored in the `data` column. Titles and bodies are kept
 * untranslated, with their placeholder values, and resolved at read time.
 */
export interface InboxData {
  title: string
  titleValues: Record<string, unknown>
  body: string | null
  bodyValues: Record<string, unknown>
  icon: string | null
  image: string | null
  url: string | null
  actions: ActionData[]
  actor: { name: string; avatar: string | null } | null
  toast: ToastType | null
  meta: Record<string, unknown>
}

export interface InboxResult {
  action: number | null
  message: string | null
  completedAt: string
}

/** One item as the client receives it, already translated. */
export interface InboxItem {
  id: string
  type: string
  category: string | null
  group: string | null
  title: string
  body: string | null
  icon: string | null
  image: string | null
  url: string | null
  actions: ActionData[]
  actor: { name: string; avatar: string | null } | null
  toast: ToastType | null
  meta: Record<string, unknown>
  readAt: string | null
  seenAt: string | null
  archivedAt: string | null
  result: InboxResult | null
  createdAt: string
}

/**
 * An alias, not an interface, because it is nested in the shared prop and
 * Inertia only accepts JSON-shaped props (see `InboxSharedProp`).
 */
export type InboxCounts = {
  unread: number
  unseen: number
  /**
   * The server clock (ms) when these counts were read. Counts reach the
   * browser from several places (the page prop, an action's answer, a
   * realtime message, another tab) in no guaranteed order: the client keeps
   * the ones read last and drops anything older.
   */
  at: number
}

/**
 * A state change on one or more items, sent to the other tabs of the same
 * notifiable so they can update without refetching.
 */
export interface InboxChange {
  action:
    | 'read'
    | 'unread'
    | 'seen'
    | 'archive'
    | 'unarchive'
    | 'complete'
    | 'delete'
    | 'update'
    | 'retract'
  ids: string[]
}

/** What the client receives for each toast, from the flash or the header. */
export interface ToastData {
  id: string
  type: ToastType
  title: string
  description: string | null
  duration: number | null
  actions: ActionData[]
}

/**
 * What every page receives about the inbox: enough for the bell (counts,
 * newest ids) and for the client to know where to fetch the rest. The
 * `revision` is opaque; it changes whenever items are added, updated or
 * removed, so the client can tell whether its cached list is stale.
 *
 * A type alias rather than an interface: Inertia only accepts JSON-shaped
 * props, and only aliases get the implicit index signature that proves it.
 */
export type InboxSharedProp = {
  url: string
  channel: string | null
  allowedActions: string[]
  counts: InboxCounts
  latestIds: string[]
  revision: string | null
}

/** `GET /` */
export interface ListResponse {
  items: InboxItem[]
  nextCursor: string | null
  counts: InboxCounts
}

/** `GET /:id` */
export interface ItemResponse {
  item: InboxItem
  counts: InboxCounts
}

/** Every state change route: `POST /:id/<action>`, the bulk routes and `/batch`. */
export interface ChangeResponse {
  change: InboxChange
  counts: InboxCounts
}

/** `GET /counts` */
export interface CountsResponse {
  counts: InboxCounts
}

/**
 * What the server publishes on a notifiable's realtime channel. `arrived`
 * carries only the id: the client fetches the item when it needs it.
 */
export type RealtimeMessage =
  | { event: 'arrived'; id: string; counts: InboxCounts }
  | { event: 'changed'; change: InboxChange; counts: InboxCounts }
