import { E_INBOX_INVALID_CONFIG } from './errors.js'
import type { InboxConfig, ResolvedInboxConfig } from './types.js'

/**
 * Fills in the defaults and rejects combinations that can never work, so a
 * bad `config/inbox.ts` fails at boot instead of on the first request.
 */
export function defineConfig(config: InboxConfig = {}): ResolvedInboxConfig {
  const resolved: ResolvedInboxConfig = {
    table: config.table ?? 'inbox_notifications',
    notifiableType: config.notifiableType ?? 'users',
    routePrefix: config.routePrefix ?? '/_notifications',
    sharedProp: config.sharedProp ?? 'inbox',
    flashKey: config.flashKey ?? 'notifications',
    perPage: config.perPage ?? 20,
    maxPerPage: config.maxPerPage ?? 100,
    pruneAfterDays: config.pruneAfterDays ?? 90,
    actions: {
      unread: config.actions?.unread ?? true,
      archive: config.actions?.archive ?? true,
      delete: config.actions?.delete ?? true,
      complete: config.actions?.complete ?? true,
    },
    realtime: config.realtime ?? 'auto',
    translate: config.translate ?? true,
  }

  if (resolved.perPage > resolved.maxPerPage) {
    throw new E_INBOX_INVALID_CONFIG([
      `"perPage" (${resolved.perPage}) cannot be greater than "maxPerPage" (${resolved.maxPerPage})`,
    ])
  }

  return resolved
}
