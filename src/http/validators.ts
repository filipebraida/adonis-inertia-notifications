import vine from '@vinejs/vine'

import { MAX_CATEGORY } from '../inbox_scope.js'
import type { ResolvedInboxConfig } from '../types.js'

export const BATCH_ACTIONS = ['read', 'unread', 'archive', 'unarchive', 'delete'] as const
export type BatchAction = (typeof BATCH_ACTIONS)[number]

/**
 * Upper bound of a batch. Large enough for "select all" on a loaded page,
 * small enough to keep a single request cheap.
 */
export const MAX_BATCH = 100

/**
 * A configured category key once any is configured; any stored value
 * otherwise. Trimmed and bounded as `askedScope` reads a url's category, so
 * the page's rows and the list's request name the same one.
 */
function categoryRule(config: Pick<ResolvedInboxConfig, 'categories'>) {
  const categories = Object.keys(config.categories)
  return categories.length > 0
    ? vine.string().trim().in(categories).optional()
    : vine.string().trim().maxLength(MAX_CATEGORY).optional()
}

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
  const tabs = config.tabs.map((tab) => tab.key)
  return vine.compile(
    vine.object({
      filter: vine.enum(['all', 'unread', 'archived'] as const).optional(),
      tab: vine.string().in(tabs).optional(),
      category: categoryRule(config),
      cursor: vine.string().uuid().optional(),
      per_page: vine.number().withoutDecimals().range([1, config.maxPerPage]).optional(),
    })
  )
}

/**
 * `category` and `tab` follow the list route's rules, so "mark all" acts on
 * exactly the list on screen: the whole inbox, one category, one tab, or a
 * category within a tab.
 */
export function bulkValidator(config: Pick<ResolvedInboxConfig, 'categories' | 'tabs'>) {
  const tabs = config.tabs.map((tab) => tab.key)
  return vine.compile(
    vine.object({
      before: vine.string().uuid().optional(),
      category: categoryRule(config),
      tab: vine.string().in(tabs).optional(),
      // Only `/archive` reads it: archive what was read, leave the rest.
      // Strict: a JSON boolean, so a typo is a 422 and not "everything".
      onlyRead: vine.boolean({ strict: true }).optional(),
    })
  )
}

/** Mark these items seen: what a panel showed, whether or not it lets users select. */
export const seenItemsValidator = vine.compile(
  vine.object({
    ids: vine.array(vine.string().uuid()).minLength(1).maxLength(MAX_BATCH),
  })
)

/**
 * The action the user ran, by index. The text shown is that action's
 * `result`, resolved when read: a client cannot send its own (the server
 * API still can, through `manager.complete(..., { message })`).
 */
export const completeValidator = vine.compile(
  vine.object({
    action: vine.number().withoutDecimals().min(0),
  })
)

export const batchValidator = vine.compile(
  vine.object({
    action: vine.enum(BATCH_ACTIONS),
    ids: vine.array(vine.string().uuid()).minLength(1).maxLength(MAX_BATCH),
  })
)
