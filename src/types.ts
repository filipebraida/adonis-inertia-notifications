import type { RouteGroup } from '@adonisjs/core/http'

import type { InboxRoutesOptions } from './http/routes.js'
import type { InboxManager } from './inbox/inbox_manager.js'
import type { ToastQueue } from './toast/toast_queue.js'
import type { InboxChange, InboxCounts } from './wire.js'

/**
 * The wire types live in their own augmentation-free module so the browser
 * can import them alone; they are re-exported here for server code.
 */
export type * from './wire.js'

/** A scalar a tab compares a `meta` value with, by type and value. */
export type InboxMetaValue = string | number | boolean

export interface InboxCategoryConfig {
  /** Shown on the chip and in the panel; a translation key or a literal. */
  label: string
}

/**
 * A chip of the category filter: a category by its key, optionally with a
 * label of its own (a translation key or a literal) in place of the
 * configured category's.
 */
export interface InboxCategoryFilterEntry {
  key: string
  label?: string
}

export interface InboxTabConfig {
  /** Sent back as `?tab=<key>`; letters first, then letters, digits, `-` and `_`. */
  key: string
  /** A translation key or a literal. */
  label: string
  /** Items of this category, or of any of these. */
  category?: string | string[]
  /**
   * Items whose `.with()` meta has each of these values. Keys are letters,
   * digits and `_`; values must match in type too (`3` is not `'3'`).
   */
  meta?: Record<string, InboxMetaValue>
}

export interface InboxConfig {
  /**
   * The table of notifications. Defaults to `inbox_notifications`. The
   * published migrations create that name: for another one, edit them
   * (the create and the lifecycle one) before running them.
   */
  table?: string
  notifiableType?: string
  routePrefix?: string
  sharedProp?: string
  flashKey?: string
  perPage?: number
  maxPerPage?: number
  pruneAfterDays?: number
  actions?: {
    unread?: boolean
    archive?: boolean
    delete?: boolean
    complete?: boolean
    /**
     * Snoozing and the Snoozed tab. Turned off, snoozes already made still
     * end on time. Defaults to true.
     */
    snooze?: boolean
    /**
     * Muting a group (a thread). Turned off, the stored mutes stay but are
     * neither applied nor shown. Defaults to true.
     */
    mute?: boolean
  }
  /**
   * `'auto'` plugs in the Transmit broadcaster when @adonisjs/transmit is
   * installed and registered; `false` keeps the inbox offline even then.
   */
  realtime?: 'auto' | false
  /**
   * Toast titles, descriptions and action texts (and the inbox's) go through
   * `ctx.i18n` when the app has it, so a translation key can stand for the
   * text. `false` sends them as written, only filling the `{placeholders}`:
   * for apps whose literal texts could clash with a key. Defaults to true.
   */
  translate?: boolean
  /**
   * The categories the inbox knows, by the key given to `.category()`, in
   * display order. Each gets an unread count in the counts and the shared
   * prop, and `?category=` only accepts these keys once any is set.
   */
  categories?: Record<string, InboxCategoryConfig>
  /**
   * The category chips of the panel and the list page: `true` for every
   * configured category, or a chosen subset in display order, each a key
   * or `{ key, label? }` (without a label, the configured category's; a key
   * that is not a configured category needs one, and is only allowed while
   * no categories are configured). Defaults to false: no chips.
   */
  categoryFilter?: boolean | Array<string | InboxCategoryFilterEntry>
  /**
   * Extra tabs after the built-in filters: the items of a category, with
   * given meta values, or both. Archived items are left out, like "all".
   */
  tabs?: InboxTabConfig[]
  /** Let users select items to change them together (`/batch`). Defaults to true. */
  selectable?: boolean
  /**
   * The table of muted groups. Defaults to `inbox_mutes`. The published
   * migrations create that name: for another one, edit them before
   * running them.
   */
  mutesTable?: string
  /**
   * At most `limit` notifications of a category reach a notifiable every
   * `seconds`; the rest are stored as throttled and arrive quietly (counted
   * and listed, no toast). Keys are category keys (configured ones, once
   * any is configured). Needs `@adonisjs/limiter`.
   */
  throttle?: Record<string, InboxThrottleConfig>
  /**
   * The `@adonisjs/limiter` store the throttle counts in; its default store
   * when left out or `null`.
   */
  throttleStore?: string | null
}

/** The throttle of one category: at most `limit` notifications every `seconds`. */
export interface InboxThrottleConfig {
  /** A positive integer. */
  limit: number
  /** The window, a positive integer of seconds. */
  seconds: number
}

export type ResolvedInboxConfig = Required<Omit<InboxConfig, 'actions' | 'categoryFilter'>> & {
  actions: Required<NonNullable<InboxConfig['actions']>>
  /** The chips, in order, each with its label; empty when there are none. */
  categoryFilter: Array<Required<InboxCategoryFilterEntry>>
}

export interface NotifiableRef {
  type: string
  id: string
  tenantId: string | null
}

declare module '@adonisjs/core/types' {
  export interface ContainerBindings {
    'inbox.manager': InboxManager
  }
}

declare module '@adonisjs/core/http' {
  export interface Router {
    /**
     * Registers the inbox routes (`inbox.*`, or `opts.as`) under the configured
     * prefix. Pass the app's auth middleware so the user is loaded.
     */
    notifications(opts?: InboxRoutesOptions): RouteGroup
  }

  export interface HttpContext {
    /** Toasts queued during this request, delivered by the toast middleware. */
    toast: ToastQueue
  }
}

/**
 * Pushes inbox events to the browser. The manager only knows this interface,
 * so the transport (Transmit, in the next plan) is plugged in from outside.
 * Methods may be async: the manager awaits them, and a rejection is logged,
 * never thrown at the caller.
 */
export interface InboxBroadcaster {
  /**
   * A new item, or one that moved to the top under a new `id` (a `key()`
   * replacement, a collapsed send, a snooze that ended): then `replaces`
   * names the id it had before, which the client drops as it puts `id` on
   * top. `quiet` marks an arrival that counts without a toast (a throttled
   * or `quiet()` delivery). Both are left out when they do not apply.
   */
  arrived(
    target: NotifiableRef,
    payload: { id: string; counts: InboxCounts; replaces?: string; quiet?: true }
  ): void | Promise<void>
  changed(
    target: NotifiableRef,
    payload: { change: InboxChange; counts: InboxCounts },
    exceptUid?: string
  ): void | Promise<void>
  /**
   * The channel a notifiable's browser subscribes to. When present, the
   * shared prop's `channel` carries it; without it (or when it returns
   * `null`, for a notifiable it cannot name safely) the prop says `null`.
   */
  channelFor?(target: NotifiableRef): string | null
}
