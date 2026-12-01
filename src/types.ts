import type { InboxManager } from './inbox/inbox_manager.js'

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
