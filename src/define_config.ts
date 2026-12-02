import { E_INBOX_INVALID_CONFIG } from './errors.js'
import type { InboxCategoryFilterEntry, InboxConfig, ResolvedInboxConfig } from './types.js'

/**
 * Category and tab keys: a letter first, so a key never looks like an
 * array index (JS orders such object keys numerically, which would break
 * the configured order), then letters, digits, dashes and underscores.
 */
const KEY = /^[A-Za-z][\w-]*$/

/**
 * Meta keys end up inside a JSON path (`$.meta.<key>`), so they are held to
 * plain word characters: no dot, quote or bracket can reach the path.
 */
const META_KEY = /^\w+$/

/** Names of the built-in filters (and `snoozed`, kept for snoozing). */
const RESERVED_TABS = new Set(['all', 'unread', 'archived', 'snoozed'])

const isLabel = (value: unknown) => typeof value === 'string' && value.trim() !== ''

/**
 * The chips of the category filter, each with its label, and what is wrong
 * with the option: `true` is every configured category; a list is a chosen
 * subset in its own order, whose entries without a label take the
 * configured category's.
 */
function categoryChips(
  filter: InboxConfig['categoryFilter'],
  categories: ResolvedInboxConfig['categories']
): { chips: Array<Required<InboxCategoryFilterEntry>>; problems: string[] } {
  const keys = Object.keys(categories)
  if (filter === undefined || filter === false) return { chips: [], problems: [] }
  if (filter === true) {
    return { chips: keys.map((key) => ({ key, label: categories[key].label })), problems: [] }
  }
  if (!Array.isArray(filter)) {
    return { chips: [], problems: ['"categoryFilter" must be true, false or a list of categories'] }
  }
  const chips: Array<Required<InboxCategoryFilterEntry>> = []
  const problems: string[] = []
  const seen = new Set<string>()
  for (const [index, entry] of filter.entries()) {
    const given = typeof entry === 'string' ? { key: entry } : entry
    if (typeof given !== 'object' || given === null || typeof given.key !== 'string') {
      problems.push(`"categoryFilter" entry #${index + 1} must be a category key or { key, label }`)
      continue
    }
    const { key } = given
    if (!KEY.test(key)) {
      problems.push(
        `"categoryFilter" key "${key}" must start with a letter and only use letters, digits, "-" and "_"`
      )
    }
    if (seen.has(key)) problems.push(`"categoryFilter" lists "${key}" more than once`)
    seen.add(key)
    // Once categories are configured, `?category=` only takes those.
    if (keys.length > 0 && !keys.includes(key)) {
      problems.push(`"categoryFilter" uses the category "${key}", which is not configured`)
    }
    const label = given.label === undefined ? categories[key]?.label : given.label
    if (!isLabel(label)) problems.push(`"categoryFilter" entry "${key}" needs a label`)
    chips.push({ key, label: String(label) })
  }
  return { chips, problems }
}

/**
 * Every problem of the categories and tabs at once, so one boot shows all
 * of them. The keys checked here are the only ones that ever reach SQL.
 */
function centerProblems(config: ResolvedInboxConfig): string[] {
  const problems: string[] = []
  const categories = Object.keys(config.categories)

  for (const key of categories) {
    if (!KEY.test(key)) {
      problems.push(
        `category "${key}" must start with a letter and only use letters, digits, "-" and "_"`
      )
    }
    if (!isLabel(config.categories[key]?.label)) {
      problems.push(`category "${key}" needs a label`)
    }
  }

  const seen = new Set<string>()
  for (const [index, tab] of config.tabs.entries()) {
    if (typeof tab !== 'object' || tab === null || Array.isArray(tab)) {
      problems.push(`tab #${index + 1} must be an object with a key and a label`)
      continue
    }
    const key = String(tab.key)
    if (!KEY.test(key)) {
      problems.push(
        `tab "${key}" must start with a letter and only use letters, digits, "-" and "_"`
      )
    }
    if (RESERVED_TABS.has(key)) problems.push(`tab "${key}" uses the name of a built-in filter`)
    if (seen.has(key)) problems.push(`tab "${key}" is defined more than once (duplicate key)`)
    seen.add(key)
    if (!isLabel(tab.label)) problems.push(`tab "${key}" needs a label`)
    if (tab.category === undefined && Object.keys(tab.meta ?? {}).length === 0) {
      problems.push(
        `tab "${key}" has neither a category nor meta, so it matches everything; use the built-in "all"`
      )
    }

    if (tab.category !== undefined) {
      const wanted = Array.isArray(tab.category) ? tab.category : [tab.category]
      if (wanted.length === 0 || wanted.some((c) => typeof c !== 'string' || c === '')) {
        problems.push(`tab "${key}" has an empty category`)
      }
      // Without configured categories a tab may name any stored category,
      // as `?category=` accepts any value then.
      if (categories.length > 0) {
        for (const category of wanted) {
          if (!categories.includes(category)) {
            problems.push(`tab "${key}" uses the category "${category}", which is not configured`)
          }
        }
      }
    }

    for (const [field, value] of Object.entries(tab.meta ?? {})) {
      if (!META_KEY.test(field)) {
        problems.push(`tab "${key}": meta key "${field}" may only use letters, digits and "_"`)
      }
      const scalar =
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value))
      if (!scalar) {
        problems.push(
          `tab "${key}": meta "${field}" must be a string, a finite number or a boolean`
        )
      }
    }
  }
  return problems
}

/**
 * The throttle of each category: a category the inbox can store (a
 * configured one, once any is configured) and a window that can count.
 * Whether `@adonisjs/limiter` is installed is checked at boot, where the
 * container is known.
 */
function throttleProblems(config: ResolvedInboxConfig): string[] {
  const problems: string[] = []
  const categories = Object.keys(config.categories)
  const positive = (value: unknown) => Number.isInteger(value) && (value as number) > 0
  for (const [key, rule] of Object.entries(config.throttle)) {
    if (!KEY.test(key)) {
      problems.push(
        `throttle "${key}" must start with a letter and only use letters, digits, "-" and "_"`
      )
    }
    // Without configured categories any stored category may be throttled,
    // as tabs may name any.
    if (categories.length > 0 && !categories.includes(key)) {
      problems.push(`throttle uses the category "${key}", which is not configured`)
    }
    if (typeof rule !== 'object' || rule === null) {
      problems.push(`throttle "${key}" must be { limit, seconds }`)
      continue
    }
    if (!positive(rule.limit)) problems.push(`throttle "${key}": limit must be a positive integer`)
    if (!positive(rule.seconds)) {
      problems.push(`throttle "${key}": seconds must be a positive integer`)
    }
  }
  return problems
}

/**
 * Fills in the defaults and rejects combinations that can never work, so a
 * bad `config/inbox.ts` fails at boot instead of on the first request.
 */
export function defineConfig(config: InboxConfig = {}): ResolvedInboxConfig {
  const { chips, problems: chipProblems } = categoryChips(config.categoryFilter, {
    ...config.categories,
  })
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
      snooze: config.actions?.snooze ?? true,
      mute: config.actions?.mute ?? true,
    },
    realtime: config.realtime ?? 'auto',
    translate: config.translate ?? true,
    categories: { ...config.categories },
    categoryFilter: chips,
    tabs: [...(config.tabs ?? [])],
    selectable: config.selectable ?? true,
    mutesTable: config.mutesTable ?? 'inbox_mutes',
    throttle: { ...config.throttle },
    throttleStore: config.throttleStore ?? null,
  }

  if (resolved.perPage > resolved.maxPerPage) {
    throw new E_INBOX_INVALID_CONFIG([
      `"perPage" (${resolved.perPage}) cannot be greater than "maxPerPage" (${resolved.maxPerPage})`,
    ])
  }

  const problems = [...centerProblems(resolved), ...chipProblems, ...throttleProblems(resolved)]
  if (problems.length > 0) throw new E_INBOX_INVALID_CONFIG([problems.join('; ')])

  return resolved
}
