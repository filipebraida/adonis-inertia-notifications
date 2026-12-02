import vine from '@vinejs/vine'

import type { ResolvedInboxConfig } from '../types.js'

export const BATCH_ACTIONS = ['read', 'unread', 'archive', 'unarchive', 'delete'] as const
export type BatchAction = (typeof BATCH_ACTIONS)[number]

/**
 * Upper bound of a batch. Large enough for "select all" on a loaded page,
 * small enough to keep a single request cheap.
 */
export const MAX_BATCH = 100

/**
 * The list validator depends on the app's config (`maxPerPage`, the
 * categories and the tabs), so it is built per manager instead of at
 * import time. A tab must be a configured key: with none configured, every
 * `tab` is rejected. A category must be a configured key once any is
 * configured; without them it filters by whatever was stored.
 */
export function listValidator(
  config: Pick<ResolvedInboxConfig, 'maxPerPage' | 'categories' | 'tabs'>
) {
  const categories = Object.keys(config.categories)
  const tabs = config.tabs.map((tab) => tab.key)
  return vine.compile(
    vine.object({
      filter: vine.enum(['all', 'unread', 'archived'] as const).optional(),
      tab: vine.string().in(tabs).optional(),
      category:
        categories.length > 0
          ? vine.string().in(categories).optional()
          : vine.string().trim().maxLength(255).optional(),
      cursor: vine.string().uuid().optional(),
      per_page: vine.number().withoutDecimals().range([1, config.maxPerPage]).optional(),
    })
  )
}

export const bulkValidator = vine.compile(
  vine.object({
    before: vine.string().uuid().optional(),
    category: vine.string().trim().maxLength(255).optional(),
  })
)

export const completeValidator = vine.compile(
  vine.object({
    action: vine.number().withoutDecimals().min(0).nullable().optional(),
    message: vine.string().trim().maxLength(1000).nullable().optional(),
  })
)

export const batchValidator = vine.compile(
  vine.object({
    action: vine.enum(BATCH_ACTIONS),
    ids: vine.array(vine.string().uuid()).minLength(1).maxLength(MAX_BATCH),
  })
)
