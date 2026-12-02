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

export interface InboxConfig {
  table?: string
  notifiableType?: string
  routePrefix?: string
  sharedProp?: string
  flashKey?: string
  perPage?: number
  maxPerPage?: number
  pruneAfterDays?: number
  actions?: { unread?: boolean; archive?: boolean; delete?: boolean; complete?: boolean }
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
}

export type ResolvedInboxConfig = Required<Omit<InboxConfig, 'actions'>> & {
  actions: Required<NonNullable<InboxConfig['actions']>>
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
   * A new item, or a `key()` send that replaced an existing one: then `id`
   * is an id the client may already hold, and it updates that item in place.
   */
  arrived(target: NotifiableRef, payload: { id: string; counts: InboxCounts }): void | Promise<void>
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
