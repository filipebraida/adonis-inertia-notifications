import type { RouteGroup } from '@adonisjs/core/http'

import type { InboxRoutesOptions } from './http/routes.js'
import type { InboxManager } from './inbox/inbox_manager.js'
import type { ToastQueue } from './toast/toast_queue.js'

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
}

export type ResolvedInboxConfig = Required<Omit<InboxConfig, 'actions'>> & {
  actions: Required<NonNullable<InboxConfig['actions']>>
}

export type ToastType = 'success' | 'info' | 'warning' | 'error'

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
     * Registers the inbox routes (`notifications.*`) under the configured
     * prefix. Pass the app's auth middleware so the user is loaded.
     */
    notifications(opts?: InboxRoutesOptions): RouteGroup
  }

  export interface HttpContext {
    /** Toasts queued during this request, delivered by the toast middleware. */
    toast: ToastQueue
  }
}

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

export interface InboxCounts {
  unread: number
  unseen: number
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

/**
 * Pushes inbox events to the browser. The manager only knows this interface,
 * so the transport (Transmit, in the next plan) is plugged in from outside.
 */
export interface InboxBroadcaster {
  arrived(target: NotifiableRef, payload: { id: string; counts: InboxCounts }): void
  changed(
    target: NotifiableRef,
    payload: { change: InboxChange; counts: InboxCounts },
    exceptUid?: string
  ): void
}
