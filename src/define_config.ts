import { E_INBOX_INVALID_CONFIG } from './errors.js'
import { decodeBase64Url } from './push/keys.js'
import { DEFAULT_AUDIENCE_TIMEOUT } from './announcements/audiences.js'
import { isPruneDays, MAX_PRUNE_DAYS } from './prune_days.js'
import type {
  InboxCategoryFilterEntry,
  InboxConfig,
  InboxDigestFrequency,
  InboxPausePreset,
  InboxPushConfig,
  ResolvedInboxAnnouncements,
  ResolvedInboxConfig,
  ResolvedInboxDigests,
  ResolvedInboxNotificationHours,
  ResolvedInboxPause,
  ResolvedInboxPush,
  ResolvedInboxPreferences,
  ResolvedPreferenceCategory,
  InboxWeekday,
} from './types.js'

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
 * Category and channel keys are stored in the preferences table, whose
 * columns hold 100 characters; `*` stands there for "every category" and
 * "every channel".
 */
const MAX_PREFERENCE_KEY = 100
/**
 * The key `*` stands for every category (a channel's switch) or every
 * channel; `('*','*')` is the owner's settings row. The one definition:
 * the config refuses it as a key and the preferences store it.
 */
export const ANY = '*'

/** A pause lasts at most 366 days, like a snooze: in minutes. */
const MAX_PAUSE_MINUTES = 366 * 24 * 60
const DEFAULT_PAUSE_PRESETS: InboxPausePreset[] = [30, 60, 120, 'tomorrow']

/** The name `via` gives web push (decision 14 of Stage 5): not a Facteur channel. */
export const PUSH_CHANNEL = 'push'

/** The push services of Chrome, Firefox, Safari and Edge. */
const DEFAULT_PUSH_HOSTS = [
  'fcm.googleapis.com',
  '*.push.services.mozilla.com',
  '*.push.apple.com',
  '*.notify.windows.com',
]

const PUSH_URGENCIES = ['very-low', 'low', 'normal', 'high'] as const

/**
 * An entry of `push.hosts`: a host of letters, digits, dashes and dots
 * (no scheme, port, path or user), or `*.` and a domain of at least two
 * labels, which stands for any subdomain of it.
 */
const PUSH_HOST = /^(?:\*\.[a-z0-9-]+(?:\.[a-z0-9-]+)+|[a-z0-9-]+(?:\.[a-z0-9-]+)*)$/

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string' && entry !== '')

/** What is wrong with a key of a preference channel or group. */
function preferenceKeyProblem(kind: string, key: string): string | null {
  if (key === ANY) return `${kind} "${key}" is reserved: "*" stands for every ${kind}`
  if (key.length > MAX_PREFERENCE_KEY) {
    return `${kind} "${key}" is longer than ${MAX_PREFERENCE_KEY} characters`
  }
  if (!KEY.test(key)) {
    return `${kind} "${key}" must start with a letter and only use letters, digits, "-" and "_"`
  }
  return null
}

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
    if (key === ANY) {
      problems.push(`category "${key}" is reserved: "*" stands for every category`)
    } else if (!KEY.test(key)) {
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
 * Marks a config `defineConfig` returned. The provider and the model mixin
 * pass the config of `config/inbox.ts` through `defineConfig` again, and a
 * resolved config is not valid input (its preferences are lists, its
 * "off" is `null`), so it is told by this mark, never by its shape.
 * Non-enumerable, so it is not one of the config's keys; registered, so a
 * second copy of the package still recognises it.
 */
const RESOLVED = Symbol.for('adonis-inertia-notifications.resolvedConfig')

function isResolved(value: unknown): value is ResolvedInboxConfig {
  return isPlainObject(value) && (value as Record<symbol, unknown>)[RESOLVED] === true
}

/**
 * The preferences table: its channels, groups and the categories that offer
 * a channel, with every default filled in, and what is wrong with the
 * config. `null` when there is nothing to choose: no channel, or no
 * category offering one. The preference fields of a category are checked
 * even then, so a category naming a channel nobody configured fails at
 * boot instead of being ignored.
 */
function resolvePreferences(config: InboxConfig): {
  preferences: ResolvedInboxPreferences | null
  problems: string[]
} {
  const problems: string[] = []
  const given = config.preferences ?? undefined
  if (given !== undefined && !isPlainObject(given)) {
    return { preferences: null, problems: ['"preferences" must be { channels, groups? }'] }
  }
  if (given !== undefined && given.channels !== undefined && !isPlainObject(given.channels)) {
    problems.push('"preferences.channels" must be an object of channels by key')
  }
  if (given !== undefined && given.groups !== undefined && !isPlainObject(given.groups)) {
    problems.push('"preferences.groups" must be an object of groups by key')
  }
  const channelEntries = isPlainObject(given?.channels) ? Object.entries(given.channels) : []
  const groupEntries = isPlainObject(given?.groups) ? Object.entries(given.groups) : []

  const channels: ResolvedInboxPreferences['channels'] = []
  for (const [key, channel] of channelEntries) {
    const keyProblem = preferenceKeyProblem('channel', key)
    if (keyProblem) problems.push(keyProblem)
    if (!isPlainObject(channel)) {
      problems.push(`channel "${key}" must be { label?, via?, globalSwitch? }`)
      continue
    }
    if (channel.label !== undefined && !isLabel(channel.label)) {
      problems.push(`channel "${key}": label must be a non-empty string`)
    }
    if (channel.via !== undefined && (!isStringList(channel.via) || channel.via.length === 0)) {
      problems.push(`channel "${key}": via must list at least one Facteur channel name`)
    }
    if (channel.globalSwitch !== undefined && typeof channel.globalSwitch !== 'boolean') {
      problems.push(`channel "${key}": globalSwitch must be a boolean`)
    }
    channels.push({
      key,
      label: typeof channel.label === 'string' ? channel.label : key,
      via: isStringList(channel.via) && channel.via.length > 0 ? [...channel.via] : [key],
      globalSwitch: typeof channel.globalSwitch === 'boolean' ? channel.globalSwitch : true,
    })
  }

  // A Facteur channel takes its choice from one column only: a second one
  // covering it would show switches that never decide anything.
  const coveredBy = new Map<string, string>()
  for (const channel of channels) {
    for (const name of new Set(channel.via)) {
      const first = coveredBy.get(name)
      if (first === undefined) coveredBy.set(name, channel.key)
      else {
        problems.push(
          `channels "${first}" and "${channel.key}" both cover the Facteur channel "${name}": give it to one of them`
        )
      }
    }
  }

  const groups: ResolvedInboxPreferences['groups'] = []
  for (const [key, group] of groupEntries) {
    const keyProblem = preferenceKeyProblem('group', key)
    if (keyProblem) problems.push(keyProblem)
    if (!isPlainObject(group) || !isLabel(group.label)) {
      problems.push(`group "${key}" needs a label`)
      continue
    }
    if (group.description !== undefined && typeof group.description !== 'string') {
      problems.push(`group "${key}": description must be a string`)
    }
    groups.push({
      key,
      label: String(group.label),
      description: typeof group.description === 'string' ? group.description : null,
    })
  }

  const channelKeys = channels.map((c) => c.key)
  const groupKeys = new Set(groups.map((g) => g.key))
  const categories: ResolvedPreferenceCategory[] = []
  for (const [key, category] of Object.entries(config.categories ?? {})) {
    if (!isPlainObject(category)) continue
    if (given !== undefined && key.length > MAX_PREFERENCE_KEY) {
      problems.push(`category "${key}" is longer than ${MAX_PREFERENCE_KEY} characters`)
    }
    if (category.description !== undefined && typeof category.description !== 'string') {
      problems.push(`category "${key}": description must be a string`)
    }
    for (const flag of ['locked', 'optIn', 'digest'] as const) {
      if (category[flag] !== undefined && typeof category[flag] !== 'boolean') {
        problems.push(`category "${key}": ${flag} must be a boolean`)
      }
    }
    let offered = channelKeys
    if (category.channels !== undefined) {
      if (!isStringList(category.channels)) {
        problems.push(`category "${key}": channels must be a list of preference channel keys`)
      } else {
        const seen = new Set<string>()
        for (const channel of category.channels) {
          if (!channelKeys.includes(channel)) {
            problems.push(
              `category "${key}" offers the channel "${channel}", which is not in "preferences.channels"`
            )
          }
          if (seen.has(channel))
            problems.push(`category "${key}" lists "${channel}" more than once`)
          seen.add(channel)
        }
        // In the order of the columns, whatever the order given.
        offered = channelKeys.filter((channel) => seen.has(channel))
      }
    }
    if (category.group !== undefined) {
      if (typeof category.group !== 'string' || !groupKeys.has(category.group)) {
        problems.push(
          `category "${key}" is in the group "${String(category.group)}", which is not in "preferences.groups"`
        )
      }
    }
    if (offered.length === 0) continue
    const locked = category.locked === true
    categories.push({
      key,
      label: category.label,
      description: category.description ?? null,
      group: category.group ?? null,
      channels: [...offered],
      locked,
      // A locked category is always sent: it cannot start off.
      optIn: !locked && category.optIn === true,
      // Set by `resolveDigests`, once the digest channels are known.
      digest: false,
    })
  }

  const on = channels.length > 0 && categories.length > 0
  return { preferences: on ? { channels, groups, categories } : null, problems }
}

/**
 * The pause menu: `null` while pausing is off, otherwise its presets in
 * order, each once, whole minutes within the cap or `'tomorrow'`.
 */
function resolvePause(pause: InboxConfig['pause'] | null): {
  pause: ResolvedInboxPause | null
  problems: string[]
} {
  // `null` is "off", as a resolved config holds it.
  if (pause === undefined || pause === false || pause === null) {
    return { pause: null, problems: [] }
  }
  if (!isPlainObject(pause)) {
    return { pause: null, problems: ['"pause" must be false or { presets? }'] }
  }
  if (pause.presets === undefined)
    return { pause: { presets: [...DEFAULT_PAUSE_PRESETS] }, problems: [] }
  if (!Array.isArray(pause.presets) || pause.presets.length === 0) {
    return { pause: null, problems: ['"pause.presets" must list at least one preset'] }
  }
  const problems: string[] = []
  const presets: InboxPausePreset[] = []
  for (const preset of pause.presets as unknown[]) {
    const valid =
      preset === 'tomorrow' ||
      (Number.isInteger(preset) &&
        (preset as number) > 0 &&
        (preset as number) <= MAX_PAUSE_MINUTES)
    if (!valid) {
      problems.push(
        `"pause.presets" entry ${JSON.stringify(preset) ?? String(preset)} must be 'tomorrow' or whole minutes from 1 to ${MAX_PAUSE_MINUTES}`
      )
      continue
    }
    if (!presets.includes(preset as InboxPausePreset)) presets.push(preset as InboxPausePreset)
  }
  return { pause: { presets }, problems }
}

/**
 * The push block with its defaults, and what is wrong with it. Only the
 * shape is checked here; whether the keys are one P-256 pair is checked by
 * the provider at boot (decision 18), and no message ever quotes a key.
 */
function resolvePush(push: InboxConfig['push'] | null): {
  push: ResolvedInboxPush | null
  problems: string[]
  withoutKeys: boolean
} {
  // `null` is "off", as a resolved config holds it.
  if (push === undefined || push === null) return { push: null, problems: [], withoutKeys: false }
  if (!isPlainObject(push)) {
    return {
      push: null,
      problems: ['"push" must be { publicKey, privateKey, subject, ... }'],
      withoutKeys: false,
    }
  }
  // A block whose keys and subject are all missing is off: the environment
  // of a machine that has none (a developer's), which boots normally and
  // says so once (the provider). Some of them only is a mistake.
  const missing = (['publicKey', 'privateKey', 'subject'] as const).filter(
    (key) => push[key] === undefined || push[key] === null || push[key] === ''
  )
  if (missing.length === 3) return { push: null, problems: [], withoutKeys: true }
  const problems: string[] = []
  for (const key of ['publicKey', 'privateKey'] as const) {
    if (typeof push[key] !== 'string' || push[key] === '') {
      problems.push(
        `"push.${key}" must be set (generate a pair with "node ace inbox:push:vapid"), or leave publicKey, privateKey and subject all unset to turn push off`
      )
    }
  }
  const subject = push.subject as unknown
  const subjectOk =
    typeof subject === 'string' &&
    ((subject.startsWith('mailto:') && subject.length > 'mailto:'.length) ||
      (subject.startsWith('https://') && URL.canParse(subject)))
  if (!subjectOk) {
    problems.push('"push.subject" must be a mailto: address or an https:// URL')
  }
  const ttl = push.ttl ?? 86400
  if (!Number.isInteger(ttl) || ttl <= 0) problems.push('"push.ttl" must be a positive integer')
  const urgency = push.urgency ?? 'normal'
  if (!PUSH_URGENCIES.includes(urgency)) {
    problems.push(`"push.urgency" must be one of ${PUSH_URGENCIES.join(', ')}`)
  }
  const preview = push.preview ?? 'full'
  if (preview !== 'full' && preview !== 'generic') {
    problems.push("\"push.preview\" must be 'full' or 'generic'")
  }
  const icon = push.icon ?? null
  if (icon !== null && !isSecureUrl(icon)) {
    problems.push('"push.icon" must be an absolute https:// URL without a user name or password')
  }
  const url = push.url ?? null
  if (url !== null && !(typeof url === 'string' && /^https?:\/\//.test(url) && URL.canParse(url))) {
    problems.push('"push.url" must be an absolute http(s) URL')
  }
  const dispatch = push.dispatch ?? null
  if (dispatch !== null && typeof dispatch !== 'function') {
    problems.push('"push.dispatch" must be a function')
  }
  const ownerOf = push.ownerOf ?? null
  if (ownerOf !== null && typeof ownerOf !== 'function') {
    problems.push('"push.ownerOf" must be a function of the user signing in')
  }
  const concurrency = push.concurrency ?? 50
  if (!Number.isInteger(concurrency) || concurrency <= 0) {
    problems.push('"push.concurrency" must be a positive integer')
  }
  const given = push.hosts ?? DEFAULT_PUSH_HOSTS
  const hosts: string[] = []
  if (!Array.isArray(given) || given.length === 0) {
    problems.push('"push.hosts" must list at least one host')
  } else {
    for (const host of given as unknown[]) {
      const lower = typeof host === 'string' ? host.toLowerCase() : ''
      if (!PUSH_HOST.test(lower)) {
        problems.push(
          `"push.hosts" entry ${JSON.stringify(host) ?? String(host)} must be a host such as "fcm.googleapis.com" or "*.push.apple.com"`
        )
        continue
      }
      if (!hosts.includes(lower)) hosts.push(lower)
    }
  }
  const resolved = {
    publicKey: canonicalKey(push.publicKey, 65),
    subject: String(subject ?? ''),
    ttl,
    urgency,
    icon,
    url,
    hosts,
    preview,
    dispatch,
    concurrency,
    ownerOf,
  } as ResolvedInboxPush
  // Not enumerable: a config that is logged or serialized leaves it out.
  Object.defineProperty(resolved, 'privateKey', {
    value: canonicalKey(push.privateKey, 32),
    enumerable: false,
  })
  return { push: resolved, problems, withoutKeys: false }
}

/**
 * A VAPID key as URL-safe base64 without padding, the form browsers give
 * back and the devices store: a key written padded or in the standard
 * alphabet would otherwise never equal a device's. Anything that does not
 * decode to a key's length is kept as written, for the boot check to name.
 */
function canonicalKey(value: unknown, bytes: number): string {
  const text = String(value ?? '')
  const decoded = decodeBase64Url(text)
  return decoded !== null && decoded.length === bytes ? decoded.toString('base64url') : text
}

/** An absolute `https` url without a user name or password (the icon of a push). */
function isSecureUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || !URL.canParse(value)) return false
  const url = new URL(value)
  return url.username === '' && url.password === ''
}

/**
 * Marks a resolved config whose `push` block had no keys and no subject
 * (push off), holding that block as given.
 */
const PUSH_WITHOUT_KEYS = Symbol('adonis-inertia-notifications.pushWithoutKeys')

/**
 * Whether the config gave a `push` block whose keys and subject were all
 * unset, which turns push off: the provider logs it once at boot.
 *
 * @internal
 */
export function pushWithoutKeys(config: ResolvedInboxConfig): boolean {
  return isPlainObject((config as unknown as Record<symbol, unknown>)[PUSH_WITHOUT_KEYS])
}

/**
 * The `push` block of a config without keys, resolved with these keys and
 * subject (its other options as given); `null` when the config gave no
 * such block. For `fakePush()` of `./testing`, which turns the sending on
 * in a test process whose environment has no keys.
 *
 * @internal
 */
export function pushWithKeys(
  config: ResolvedInboxConfig,
  keys: { publicKey: string; privateKey: string; subject: string }
): ResolvedInboxPush | null {
  const block = (config as unknown as Record<symbol, unknown>)[PUSH_WITHOUT_KEYS]
  if (!isPlainObject(block)) return null
  const { push, problems } = resolvePush({ ...(block as unknown as InboxPushConfig), ...keys })
  if (problems.length > 0) throw new E_INBOX_INVALID_CONFIG([problems.join('; ')])
  return push
}

/**
 * The `push` block without its `localeOf`, which the config resolves at
 * its top (`push.localeOf` is an alias).
 */
function withoutLocaleOf(push: InboxConfig['push'] | null): InboxConfig['push'] | null {
  if (!isPlainObject(push) || !('localeOf' in push)) return push
  const rest = { ...push }
  delete rest.localeOf
  return rest
}

/**
 * The person's language hook: the top-level `localeOf`, else its alias
 * `push.localeOf` (with or without the push keys). Both at once is refused,
 * so an app never wonders which one wins.
 */
function resolveLocaleOf(config: InboxConfig): {
  localeOf: ResolvedInboxConfig['localeOf']
  problems: string[]
} {
  const top = config.localeOf ?? null
  const alias = isPlainObject(config.push) ? (config.push.localeOf ?? null) : null
  const problems: string[] = []
  if (top !== null && typeof top !== 'function') {
    problems.push('"localeOf" must be a function of the owner')
  }
  if (alias !== null && typeof alias !== 'function') {
    problems.push('"push.localeOf" must be a function of the owner')
  }
  if (top !== null && alias !== null) {
    problems.push('"localeOf" and "push.localeOf" are both set: use only the top-level `localeOf`')
  }
  return { localeOf: problems.length > 0 ? null : (top ?? alias), problems }
}

/** The days of the week, Monday first. */
export const WEEKDAYS: readonly InboxWeekday[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]

/** The digest frequencies, `'instant'` first. */
export const DIGEST_FREQUENCIES: readonly InboxDigestFrequency[] = [
  'instant',
  'hourly',
  'daily',
  'weekly',
]

/** A time of day, `HH:MM` in 24 h. */
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

/** A range of notification hours, `HH:MM-HH:MM` in 24 h (decision 18). */
export const HOURS_RANGE = /^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$/

/** At most this many ranges of notification hours in a day. */
export const MAX_HOURS_RANGES = 4

/** The starting ranges of a day the config leaves out. */
export const DEFAULT_HOURS_RANGES: readonly string[] = ['07:00-22:00']

/** The shortest claim of a digest sender, in seconds. */
const MIN_DIGEST_LEASE = 60

/** The zones `Intl` lists and the names it accepts besides, by their lowercase spelling. */
let zoneSpellings: Map<string, string> | null = null

function knownSpelling(value: string): string | undefined {
  if (zoneSpellings === null) {
    zoneSpellings = new Map()
    const listed =
      typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
    for (const zone of [...listed, 'UTC', 'GMT', 'UCT', 'Etc/UTC', 'Etc/GMT', 'Etc/UCT']) {
      zoneSpellings.set(zone.toLowerCase(), zone)
    }
  }
  return zoneSpellings.get(value.toLowerCase())
}

/** Words that IANA writes in lowercase inside a name (`Port-au-Prince`, `Dar_es_Salaam`). */
const LOWERCASE_WORDS = new Set(['au', 'es', 'of'])

/**
 * The IANA case of a name `Intl` accepts but neither lists nor spells
 * back (an alias it maps to another name): `Etc` and each word
 * capitalised, a segment of up to 3 letters (`US`, `GMT`) in capitals, the
 * `GMT±N` of `Etc` in capitals. Only for an input in one case; one in
 * mixed case is kept as written.
 */
function aliasCase(value: string): string {
  if (value !== value.toLowerCase() && value !== value.toUpperCase()) return value
  return value
    .split('/')
    .map((segment) => {
      const lower = segment.toLowerCase()
      if (lower === 'etc') return 'Etc'
      if (/^(gmt|utc)([+-]\d+)?$/.test(lower) || /^[a-z]{1,3}$/.test(lower)) {
        return lower.toUpperCase()
      }
      return lower.replace(/[a-z]+/g, (word, index: number) =>
        index > 0 && LOWERCASE_WORDS.has(word) ? word : word[0].toUpperCase() + word.slice(1)
      )
    })
    .join('/')
}

/**
 * A time zone in its IANA spelling (`utc` → `UTC`, `america/sao_paulo` →
 * `America/Sao_Paulo`, `asia/kolkata` → `Asia/Kolkata`; a name `Intl` maps
 * to another one, such as `Asia/Kolkata`, is kept as that name), or `null`
 * unless it is one a person can live in: an IANA name the runtime knows,
 * `UTC` included, never a fixed offset such as `+03:00` (decision 5). The
 * `Etc/GMT±N` names are valid IANA names and stay accepted, though they
 * have no daylight saving (and their sign is inverted: `Etc/GMT+3` is
 * UTC−3). Two spellings of one zone through an alias (`Asia/Kolkata`,
 * `Asia/Calcutta`) stay two strings: compare zones by what `Intl`
 * resolves them to.
 */
export function canonicalTimeZone(value: unknown): string | null {
  if (typeof value !== 'string' || value === '' || /^[+\-−\d]/.test(value)) return null
  let resolved: string
  try {
    resolved = new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone
  } catch {
    return null
  }
  // Node's ICU resolves some current names to older ones (`Asia/Kolkata`
  // → `Asia/Calcutta`): the name given stays, only its case is fixed.
  if (resolved.toLowerCase() === value.toLowerCase()) return resolved
  return knownSpelling(value) ?? aliasCase(value)
}

/** Whether a value is a time zone a person can live in (see `canonicalTimeZone`). */
export function isTimeZone(value: unknown): value is string {
  return canonicalTimeZone(value) !== null
}

/**
 * What is wrong with a day of notification hours, under its key
 * (`notificationHours.days.monday`): a list of up to 4 `HH:MM-HH:MM`.
 */
export function hoursDayProblem(key: string, ranges: unknown): string | null {
  if (!Array.isArray(ranges) || !ranges.every((range) => typeof range === 'string')) {
    return `"${key}" must be a list of "HH:MM-HH:MM" ranges`
  }
  const bad = ranges.find((range) => !HOURS_RANGE.test(range))
  if (bad !== undefined) {
    return `"${key}" has the range ${JSON.stringify(bad)}: write it "HH:MM-HH:MM" in 24 h`
  }
  if (ranges.length > MAX_HOURS_RANGES) {
    return `"${key}" lists ${ranges.length} ranges: at most ${MAX_HOURS_RANGES} a day`
  }
  return null
}

/**
 * The notification hours with every day filled in (`07:00-22:00` for a
 * day left out), or `null` while they are off (decision 18). They need the
 * preferences table, as digests do: a person turns their hours on there
 * (its routes and editor), so without it nobody ever could.
 */
function resolveNotificationHours(
  hours: InboxConfig['notificationHours'] | null,
  preferences: ResolvedInboxPreferences | null,
  preferencesInvalid = false
): {
  notificationHours: ResolvedInboxNotificationHours | null
  problems: string[]
} {
  // `null` is "off", as a resolved config holds it.
  if (hours === undefined || hours === false || hours === null) {
    return { notificationHours: null, problems: [] }
  }
  if (!isPlainObject(hours)) {
    return { notificationHours: null, problems: ['"notificationHours" must be false or { days? }'] }
  }
  if (preferences === null) {
    // A wrong preferences block is said once, by its own problems.
    if (preferencesInvalid) return { notificationHours: null, problems: [] }
    return {
      notificationHours: null,
      problems: [
        '"notificationHours" needs "preferences": a person turns their hours on in the preferences table (its routes and editor), so without one nobody ever could; configure "preferences" with a category that offers one of its channels, or set "notificationHours" to false',
      ],
    }
  }
  const { days, problems } = hoursWeekProblems(hours.days ?? {}, DEFAULT_HOURS_RANGES)
  return { notificationHours: days === null ? null : { days }, problems }
}

/**
 * What is wrong with a week of notification hours (`days` by weekday), in
 * order, and the week with every day filled in: a day left out gets
 * `missing`. A day with a problem is empty. `days` is `null` only when the
 * week is not an object. Shared by the config and the preferences update.
 */
export function hoursWeekProblems(
  given: unknown,
  missing: readonly string[]
): { days: Record<InboxWeekday, string[]> | null; problems: string[] } {
  if (!isPlainObject(given)) {
    return { days: null, problems: ['"notificationHours.days" must be an object of ranges by day'] }
  }
  const problems: string[] = []
  for (const day of Object.keys(given)) {
    if (!WEEKDAYS.includes(day as InboxWeekday)) {
      problems.push(
        `"notificationHours.days" has the day "${day}": use ${WEEKDAYS.map((d) => `"${d}"`).join(', ')}`
      )
    }
  }
  const days = {} as Record<InboxWeekday, string[]>
  for (const day of WEEKDAYS) {
    const ranges = given[day] === undefined ? missing : given[day]
    const problem = hoursDayProblem(`notificationHours.days.${day}`, ranges)
    if (problem !== null) problems.push(problem)
    days[day] = problem === null ? [...(ranges as string[])] : []
  }
  if (problems.length === 0 && WEEKDAYS.every((day) => days[day].length === 0)) {
    problems.push('"notificationHours.days" must have at least one range in the week')
  }
  return { days, problems }
}

/**
 * The digests block with its defaults (decision 17), and what is wrong
 * with it. Marks the preference categories that offer a frequency. Needs
 * the preferences table (decision 3): the frequency is chosen there, and a
 * digest channel is one of its columns, never one covering the inbox or
 * web push.
 */
function resolveDigests(
  config: InboxConfig,
  preferences: ResolvedInboxPreferences | null
): { digests: ResolvedInboxDigests | null; problems: string[] } {
  const given = config.digests ?? null
  // `false` is "off", as for `notificationHours` and `push`.
  if (given === null || given === false) return { digests: null, problems: [] }
  if (!isPlainObject(given)) {
    return { digests: null, problems: ['"digests" must be { url, notifiableOf, ... }'] }
  }
  if (preferences === null) {
    return {
      digests: null,
      problems: [
        '"digests" needs "preferences": a frequency is chosen in the preferences table, and a digest channel is one of its channels',
      ],
    }
  }
  const problems: string[] = []

  // The default names a column the app may not have: say it is the default.
  const defaulted = given.channels === undefined
  const channels = given.channels ?? ['mail']
  if (!isStringList(channels) || channels.length === 0) {
    problems.push('"digests.channels" must list at least one preference channel')
  } else {
    for (const key of channels) {
      const channel = preferences.channels.find((c) => c.key === key)
      if (channel === undefined) {
        problems.push(
          defaulted
            ? `"digests.channels" defaults to ['mail'], which is not in "preferences.channels": set it to your e-mail column's key`
            : `"digests.channels" names "${key}", which is not in "preferences.channels"`
        )
      } else if (channel.via.includes('inbox') || channel.via.includes(PUSH_CHANNEL)) {
        problems.push(
          `"digests.channels" names "${key}", which covers the inbox or web push: only a channel such as mail can wait for a digest`
        )
      }
    }
  }

  const known = DIGEST_FREQUENCIES.filter((f) => f !== 'instant')
  const frequencies = given.frequencies ?? known
  if (
    !Array.isArray(frequencies) ||
    frequencies.length === 0 ||
    !frequencies.every((f) => known.includes(f))
  ) {
    problems.push(
      `"digests.frequencies" must list some of ${known.map((f) => `'${f}'`).join(', ')}`
    )
  }

  const time = given.time ?? '08:00'
  if (typeof time !== 'string' || !TIME.test(time)) {
    problems.push('"digests.time" must be "HH:MM" in 24 h')
  }
  const weekday = given.weekday ?? 'monday'
  if (!WEEKDAYS.includes(weekday)) {
    problems.push(`"digests.weekday" must be one of ${WEEKDAYS.join(', ')}`)
  }
  const timezone = canonicalTimeZone(given.timezone ?? 'UTC')
  if (timezone === null) {
    problems.push(
      '"digests.timezone" must be a time zone name such as "UTC" or "America/Sao_Paulo", not an offset'
    )
  }
  const url = given.url as unknown
  if (!(typeof url === 'string' && /^https?:\/\//i.test(url) && URL.canParse(url))) {
    problems.push('"digests.url" must be the absolute http(s) URL of the app')
  }
  for (const key of ['inboxUrl', 'preferencesUrl'] as const) {
    const value = given[key] ?? null
    const valid =
      value === null ||
      typeof value === 'function' ||
      (typeof value === 'string' && value.trim() !== '')
    if (!valid) {
      problems.push(
        `"digests.${key}" must be a URL or a path, a function of the owner giving one, or null to leave it out`
      )
    }
  }
  const notification = given.notification ?? null
  if (notification !== null && typeof notification !== 'function') {
    problems.push(
      '"digests.notification" must be a function importing the class: () => import(...)'
    )
  }
  if (typeof given.notifiableOf !== 'function') {
    problems.push('"digests.notifiableOf" must be a function of the owner, giving its notifiable')
  }
  const redeliver = given.redeliver ?? {}
  if (!isPlainObject(redeliver)) {
    problems.push(
      `"digests.redeliver" must be an object of imports by the notification's name (its options.name)`
    )
  } else {
    for (const [name, load] of Object.entries(redeliver)) {
      if (typeof load !== 'function') {
        problems.push(`"digests.redeliver" entry "${name}" must be a function: () => import(...)`)
      }
    }
  }
  const lease = given.lease ?? 600
  if (!Number.isInteger(lease) || lease < MIN_DIGEST_LEASE) {
    problems.push(`"digests.lease" must be whole seconds, at least ${MIN_DIGEST_LEASE}`)
  }
  const batch = given.batch ?? 100
  if (!Number.isInteger(batch) || batch <= 0) {
    problems.push('"digests.batch" must be a positive integer')
  }

  // A category offers a frequency when it asks for one, is not locked and
  // offers a digest channel; asking without the rest is a mistake.
  const digestChannels = isStringList(channels) ? channels : []
  for (const [key, category] of Object.entries(config.categories ?? {})) {
    if (!isPlainObject(category) || category.digest !== true) continue
    const resolved = preferences.categories.find((c) => c.key === key)
    if (category.locked === true) {
      problems.push(
        `category "${key}" is locked and asks for a digest: a locked one is always sent now`
      )
    } else if (!resolved || !resolved.channels.some((c) => digestChannels.includes(c))) {
      problems.push(
        `category "${key}" asks for a digest but offers none of "digests.channels" (${digestChannels.join(', ')}${defaulted ? `, the default: set "digests.channels" to your e-mail column's key` : ''})`
      )
    } else {
      resolved.digest = true
    }
  }

  return {
    digests: {
      channels: [...digestChannels],
      frequencies: Array.isArray(frequencies) ? known.filter((f) => frequencies.includes(f)) : [],
      time,
      weekday,
      timezone,
      url: String(url ?? ''),
      inboxUrl: given.inboxUrl ?? null,
      preferencesUrl: given.preferencesUrl ?? null,
      notification,
      notifiableOf: given.notifiableOf,
      redeliver: isPlainObject(redeliver) ? { ...redeliver } : {},
      lease,
      batch,
    } as ResolvedInboxDigests,
    problems,
  }
}

/** An audience name: it is stored as `name:param,param` in a 255-character column. */
export const MAX_AUDIENCE_NAME = 100

/** The most a tab waits before it fetches a broadcast announcement, in ms. */
export const MAX_ANNOUNCEMENT_SPREAD = 60_000

/** The longest `announcements.audienceTimeout`, in ms. */
export const MAX_AUDIENCE_TIMEOUT = 60_000

/**
 * The announcements block with its defaults, and what is wrong with it:
 * `null` while off (decision 11 of Stage 7).
 */
function resolveAnnouncements(given: InboxConfig['announcements'] | null): {
  announcements: ResolvedInboxAnnouncements | null
  problems: string[]
} {
  // `null` is "off", as a resolved config holds it.
  if (given === undefined || given === false || given === null) {
    return { announcements: null, problems: [] }
  }
  if (!isPlainObject(given)) {
    return {
      announcements: null,
      problems: [
        '"announcements" must be false or { audiences?, broadcast?, spread?, audienceTimeout? }',
      ],
    }
  }
  const problems: string[] = []
  const audiences: ResolvedInboxAnnouncements['audiences'] = {}
  if (given.audiences !== undefined && !isPlainObject(given.audiences)) {
    problems.push('"announcements.audiences" must be an object of functions by name')
  } else {
    for (const [name, audience] of Object.entries(given.audiences ?? {}) as Array<
      [string, unknown]
    >) {
      if (
        name === '' ||
        name.includes(':') ||
        name.includes(',') ||
        name.length > MAX_AUDIENCE_NAME
      ) {
        problems.push(
          `"announcements.audiences" name ${JSON.stringify(name)} must be 1 to ${MAX_AUDIENCE_NAME} characters, without ":" or ","`
        )
        continue
      }
      // `__proto__` would set the object's prototype and vanish, and a name
      // such as `constructor` would read as defined on any plain object.
      if (name in Object.prototype) {
        problems.push(
          `"announcements.audiences" name ${JSON.stringify(name)} is reserved (a name of Object.prototype)`
        )
        continue
      }
      if (typeof audience !== 'function') {
        problems.push(
          `"announcements.audiences.${name}" must be a function of the owner and the parameters, answering a boolean`
        )
        continue
      }
      audiences[name] = audience as ResolvedInboxAnnouncements['audiences'][string]
    }
  }
  const broadcast = given.broadcast ?? false
  if (typeof broadcast !== 'boolean') {
    problems.push('"announcements.broadcast" must be a boolean')
  }
  const spread: unknown = given.spread ?? 1000
  if (
    typeof spread !== 'number' ||
    !Number.isInteger(spread) ||
    spread < 0 ||
    spread > MAX_ANNOUNCEMENT_SPREAD
  ) {
    problems.push(
      `"announcements.spread" must be whole milliseconds from 0 to ${MAX_ANNOUNCEMENT_SPREAD}`
    )
  }
  const audienceTimeout: unknown = given.audienceTimeout ?? DEFAULT_AUDIENCE_TIMEOUT
  if (
    typeof audienceTimeout !== 'number' ||
    !Number.isInteger(audienceTimeout) ||
    audienceTimeout < 1 ||
    audienceTimeout > MAX_AUDIENCE_TIMEOUT
  ) {
    problems.push(
      `"announcements.audienceTimeout" must be whole milliseconds from 1 to ${MAX_AUDIENCE_TIMEOUT}`
    )
  }
  return {
    announcements: {
      audiences,
      broadcast: broadcast === true,
      spread: Number(spread),
      audienceTimeout: Number(audienceTimeout),
    },
    problems,
  }
}

/**
 * Fills in the defaults and rejects combinations that can never work, so a
 * bad `config/inbox.ts` fails at boot instead of on the first request.
 */
export function defineConfig(config?: InboxConfig): ResolvedInboxConfig
export function defineConfig(config: ResolvedInboxConfig): ResolvedInboxConfig
export function defineConfig(given: InboxConfig | ResolvedInboxConfig = {}): ResolvedInboxConfig {
  if (isResolved(given)) return given
  const config = given as InboxConfig
  const shapeProblems = (['categories', 'throttle', 'actions'] as const)
    .filter((key) => config[key] !== undefined && !isPlainObject(config[key]))
    .map((key) => `"${key}" must be an object by key`)
  if (shapeProblems.length > 0) throw new E_INBOX_INVALID_CONFIG([shapeProblems.join('; ')])
  const { chips, problems: chipProblems } = categoryChips(config.categoryFilter, {
    ...config.categories,
  })
  const { preferences, problems: preferenceProblems } = resolvePreferences(config)
  const { pause, problems: pauseProblems } = resolvePause(config.pause)
  const { push, problems: pushProblems, withoutKeys } = resolvePush(withoutLocaleOf(config.push))
  const { localeOf, problems: localeProblems } = resolveLocaleOf(config)
  const { digests, problems: digestProblems } = resolveDigests(config, preferences)
  const { notificationHours, problems: hoursProblems } = resolveNotificationHours(
    config.notificationHours,
    preferences,
    preferenceProblems.length > 0
  )
  const { announcements, problems: announcementProblems } = resolveAnnouncements(
    config.announcements
  )
  const timezoneOf = config.timezoneOf ?? null
  const timezoneOfProblems =
    timezoneOf !== null && typeof timezoneOf !== 'function'
      ? ['"timezoneOf" must be a function of the owner']
      : []
  const findNotifiable = config.findNotifiable ?? null
  const findNotifiableProblems =
    findNotifiable !== null && typeof findNotifiable !== 'function'
      ? ['"findNotifiable" must be a function of what was typed, giving the notifiable']
      : []
  // `push` in a column's `via` names web push, which only exists while configured.
  // Read from the given channels: a table no category offers is still checked.
  const givenChannels = isPlainObject(config.preferences?.channels)
    ? Object.entries(config.preferences.channels)
    : []
  const pushViaProblems = givenChannels
    .filter(
      ([key, channel]) =>
        push === null &&
        !withoutKeys &&
        (isStringList(channel?.via) && channel.via.length > 0 ? channel.via : [key]).includes(
          PUSH_CHANNEL
        )
    )
    .map(
      ([key]) =>
        `channel "${key}" covers "${PUSH_CHANNEL}", which needs the "push" config: "${PUSH_CHANNEL}" is reserved for web push, so configure "push", or rename it (a Facteur channel named "${PUSH_CHANNEL}" in config/notifications.ts and this column's key, or set its "via" to the Facteur channel names)`
    )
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
    preferencesTable: config.preferencesTable ?? 'inbox_preferences',
    throttle: { ...config.throttle },
    throttleStore: config.throttleStore ?? null,
    preferences,
    pause,
    pushTable: config.pushTable ?? 'inbox_push_subscriptions',
    push,
    localeOf,
    digestTable: config.digestTable ?? 'inbox_digest_items',
    timezoneOf,
    findNotifiable,
    notificationHours,
    digests,
    announcementsTable: config.announcementsTable ?? 'inbox_announcements',
    announcementStatesTable: config.announcementStatesTable ?? 'inbox_announcement_states',
    announcements,
  }

  // The rule of prune(days) and `inbox:prune --days`.
  const days = resolved.pruneAfterDays as unknown
  if (!isPruneDays(days)) {
    throw new E_INBOX_INVALID_CONFIG([
      `"pruneAfterDays" must be a positive number of days up to ${MAX_PRUNE_DAYS}, not ${String(days)}`,
    ])
  }

  if (resolved.perPage > resolved.maxPerPage) {
    throw new E_INBOX_INVALID_CONFIG([
      `"perPage" (${resolved.perPage}) cannot be greater than "maxPerPage" (${resolved.maxPerPage})`,
    ])
  }

  const problems = [
    ...centerProblems(resolved),
    ...chipProblems,
    ...throttleProblems(resolved),
    ...preferenceProblems,
    ...pauseProblems,
    ...pushProblems,
    ...pushViaProblems,
    ...localeProblems,
    ...digestProblems,
    ...hoursProblems,
    ...timezoneOfProblems,
    ...findNotifiableProblems,
    ...announcementProblems,
  ]
  if (problems.length > 0) throw new E_INBOX_INVALID_CONFIG([problems.join('; ')])

  Object.defineProperty(resolved, RESOLVED, { value: true })
  if (withoutKeys) Object.defineProperty(resolved, PUSH_WITHOUT_KEYS, { value: config.push })
  return resolved
}
