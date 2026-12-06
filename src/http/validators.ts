import vine from '@vinejs/vine'

import { canonicalTimeZone, HOURS_RANGE, MAX_HOURS_RANGES, WEEKDAYS } from '../define_config.js'
import { offeredFrequencies } from '../inbox/preferences.js'
import { INBOX_FILTERS, MAX_CATEGORY } from '../inbox_scope.js'
import { isFieldTooLong, MAX_FIELD_LENGTH } from '../inbox/inbox_query.js'
import {
  endpointProblem,
  MAX_ENDPOINT_LENGTH,
  MAX_EXPIRATION_TIME,
  normalizedAuth,
  normalizedP256dh,
} from '../push/endpoint.js'
import type { PreferencesUpdate, ResolvedInboxConfig } from '../types.js'

/** Mute is not here: it acts on a group, not on the selected ids. */
export const BATCH_ACTIONS = [
  'read',
  'unread',
  'archive',
  'unarchive',
  'delete',
  'snooze',
  'unsnooze',
] as const
export type BatchAction = (typeof BATCH_ACTIONS)[number]

/**
 * Upper bound of a batch.
 */
export const MAX_BATCH = 100

/**
 * The furthest a snooze may reach, in days.
 */
export const MAX_SNOOZE_DAYS = 366

/**
 * The furthest a pause may reach, in days.
 */
export const MAX_PAUSE_DAYS = 366

/** How far in the past `until` may be, for a client whose clock runs behind. */
export const SNOOZE_CLOCK_SKEW_MS = 60_000

/**
 * An ISO 8601 date and time with its zone (`Z` or `±HH:MM`). Without a zone
 * the time would be read in the server's zone, not the user's.
 */
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/

const snoozeWindow = vine.createRule((value, _options, field) => {
  if (typeof value !== 'string') return
  const time = ISO_WITH_ZONE.test(value) ? Date.parse(value) : Number.NaN
  if (Number.isNaN(time)) {
    field.report('The {{ field }} field must be an ISO 8601 date with a time zone', 'date', field)
    return
  }
  // Read at validation time, not when the validator was compiled.
  const now = Date.now()
  // Checked as it will be stored (cut to the second), like the manager does.
  if (Math.floor(time / 1000) * 1000 < now - SNOOZE_CLOCK_SKEW_MS) {
    field.report('The {{ field }} field must be in the future', 'after', field)
  } else if (time > now + MAX_SNOOZE_DAYS * 24 * 60 * 60 * 1000) {
    field.report(
      `The {{ field }} field must be at most ${MAX_SNOOZE_DAYS} days ahead`,
      'before',
      field
    )
  }
})

/** When a snoozed item comes back, as a `Date`. */
const snoozeUntil = () =>
  vine
    .string()
    .trim()
    .use(snoozeWindow())
    .transform((value) => new Date(value))

/**
 * A configured category key once any is configured; any stored value
 * otherwise. Trimmed and bounded as `askedScope` reads a url's category.
 */
function categoryRule(config: Pick<ResolvedInboxConfig, 'categories'>) {
  const categories = Object.keys(config.categories)
  return categories.length > 0
    ? vine.string().trim().in(categories).optional()
    : vine.string().trim().maxLength(MAX_CATEGORY).optional()
}

/**
 * Built per manager, since it depends on the config. A tab must be a
 * configured key; so must a category once any is configured.
 */
export function listValidator(
  config: Pick<ResolvedInboxConfig, 'maxPerPage' | 'categories' | 'tabs'>
) {
  const tabs = config.tabs.map((tab) => tab.key)
  return vine.compile(
    vine.object({
      filter: vine.enum(INBOX_FILTERS).optional(),
      tab: vine.string().in(tabs).optional(),
      category: categoryRule(config),
      cursor: vine.string().uuid().optional(),
      per_page: vine.number().withoutDecimals().range([1, config.maxPerPage]).optional(),
    })
  )
}

/**
 * `category` and `tab` follow the list route's rules, so "mark all" acts on
 * exactly the list on screen.
 */
export function bulkValidator(config: Pick<ResolvedInboxConfig, 'categories' | 'tabs'>) {
  const tabs = config.tabs.map((tab) => tab.key)
  return vine.compile(
    vine.object({
      before: vine.string().uuid().optional(),
      category: categoryRule(config),
      tab: vine.string().in(tabs).optional(),
      // Only `/archive` reads it. A strict boolean: a typo is a 422, not "everything".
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
 * The action the user ran, by index. Its `result` text is resolved when
 * read: a client cannot send its own.
 */
export const completeValidator = vine.compile(
  vine.object({
    action: vine.number().withoutDecimals().min(0),
  })
)

/** A group no longer than its column, counted as `mute()` counts it (code points). */
const groupLength = vine.createRule((value, _options, field) => {
  if (typeof value === 'string' && isFieldTooLong(value)) {
    field.report(
      `The {{ field }} field must be at most ${MAX_FIELD_LENGTH} characters`,
      'maxLength',
      field
    )
  }
})

/** `DELETE /mutes`: the group to unmute, as stored (not trimmed). */
export const unmuteGroupValidator = vine.compile(
  vine.object({
    group: vine.string().minLength(1).use(groupLength()),
  })
)

/** `POST /:id/snooze`. */
export const snoozeValidator = vine.compile(
  vine.object({
    until: snoozeUntil(),
  })
)

/**
 * When a pause ends: an ISO 8601 time with its zone, strictly in the future
 * and at most {@link MAX_PAUSE_DAYS} days ahead. No clock skew is allowed.
 */
const pauseWindow = vine.createRule((value, _options, field) => {
  if (typeof value !== 'string') return
  const time = ISO_WITH_ZONE.test(value) ? Date.parse(value) : Number.NaN
  if (Number.isNaN(time)) {
    field.report('The {{ field }} field must be an ISO 8601 date with a time zone', 'date', field)
    return
  }
  // Read at validation time, not when the validator was compiled.
  const now = Date.now()
  if (time <= now) {
    field.report('The {{ field }} field must be in the future', 'after', field)
  } else if (time > now + MAX_PAUSE_DAYS * 24 * 60 * 60 * 1000) {
    field.report(
      `The {{ field }} field must be at most ${MAX_PAUSE_DAYS} days ahead`,
      'before',
      field
    )
  }
})

/** `POST /pause`: when the pause ends, as a `Date`. */
export const pauseValidator = vine.compile(
  vine.object({
    until: vine
      .string()
      .trim()
      .use(pauseWindow())
      .transform((value) => new Date(value)),
  })
)

/** What `batchValidator` hands back; `until` is there exactly when the action is `snooze`. */
export type BatchPayload = { action: BatchAction; ids: string[]; until?: Date }

/**
 * `until` is read, and required, only for `snooze`; other actions drop it
 * unread, so a stale value is never a 422.
 */
export const batchValidator = vine.compile(
  vine
    .object({
      action: vine.enum(BATCH_ACTIONS),
      ids: vine.array(vine.string().uuid()).minLength(1).maxLength(MAX_BATCH),
    })
    .merge(
      vine.group([
        vine.group.if((data) => data.action === 'snooze', { until: snoozeUntil() }),
        vine.group.else({}),
      ])
    )
)

/** A choice or a channel's switch: `true` or `false`, never a string or a number. */
const choice = () => vine.boolean({ strict: true })

/** An IANA zone (never a fixed offset), handed on in its spelling. */
const timeZone = vine.createRule((value, _options, field) => {
  const zone = canonicalTimeZone(value)
  if (zone === null) {
    field.report(
      'The {{ field }} field must be an IANA time zone such as "Europe/Paris", not an offset',
      'timezone',
      field
    )
    return
  }
  field.mutate(zone, field)
})

/** A key of a feature the app has off: refused, rather than dropped unread. */
const featureOff = vine.createRule((_value, options: { feature: string }, field) => {
  field.report(`The {{ field }} field is not accepted: ${options.feature} are off`, 'off', field)
})

const refused = (feature: string) => vine.any().use(featureOff({ feature })).optional()

/**
 * `POST /preferences`, built per manager: the choices, the channels'
 * switches, and, when those features are on, `frequencies`,
 * `notificationHours` and `timezone`. A key of a feature that is off is a
 * 422. At least one key. Unknown categories and days pass and are ignored
 * by the manager.
 */
export function preferencesUpdateValidator(
  config: Pick<ResolvedInboxConfig, 'digests' | 'notificationHours'>
) {
  const { digests, notificationHours } = config
  const zone = digests !== null || notificationHours !== null
  // A refused key counts too, so a body with only that key is refused for it.
  const keys = ['preferences', 'channels', 'frequencies', 'notificationHours', 'timezone']
  const others = (key: string) => keys.filter((other) => other !== key)
  const day = () =>
    vine.array(vine.string().regex(HOURS_RANGE)).maxLength(MAX_HOURS_RANGES).optional()
  return vine.compile(
    vine.object({
      preferences: vine
        .record(vine.record(choice()))
        .optional()
        .requiredIfMissing(others('preferences')),
      channels: vine.record(choice()).optional().requiredIfMissing(others('channels')),
      frequencies: digests
        ? vine
            .record(vine.enum(offeredFrequencies(digests)))
            .optional()
            .requiredIfMissing(others('frequencies'))
        : refused('digests'),
      notificationHours: notificationHours
        ? vine
            .object({
              enabled: vine.boolean({ strict: true }).optional(),
              days: vine
                .object(Object.fromEntries(WEEKDAYS.map((name) => [name, day()])))
                .optional(),
            })
            .optional()
            .requiredIfMissing(others('notificationHours'))
        : refused('notification hours'),
      timezone: zone
        ? vine.string().use(timeZone()).optional().requiredIfMissing(others('timezone'))
        : refused('digests and notification hours'),
    })
  ) as unknown as { validate(data: unknown): Promise<PreferencesUpdate> }
}

/** URL-safe base64 of a P-256 point, stored without whitespace or padding. */
const p256dhKey = vine.createRule((value, _options, field) => {
  if (typeof value !== 'string') return
  const normalized = normalizedP256dh(value)
  if (normalized === null) {
    field.report(
      'The {{ field }} key must be a P-256 public key of 65 bytes, as URL-safe base64',
      'p256dh',
      field
    )
    return
  }
  field.mutate(normalized, field)
})

/** URL-safe base64 of 16 bytes, stored without whitespace or padding. */
const authSecret = vine.createRule((value, _options, field) => {
  if (typeof value !== 'string') return
  const normalized = normalizedAuth(value)
  if (normalized === null) {
    field.report('The {{ field }} secret must be 16 bytes, as URL-safe base64', 'auth', field)
    return
  }
  field.mutate(normalized, field)
})

/** An `https` URL of a push service in `push.hosts` (see `endpointProblem`). */
const pushEndpoint = vine.createRule((value, options: { hosts: string[] }, field) => {
  if (typeof value !== 'string') return
  const problem = endpointProblem(value, options.hosts)
  if (problem !== null) field.report(`The {{ field }} is refused: ${problem}`, 'endpoint', field)
})

/**
 * `POST /push/subscribe`: `PushSubscription.toJSON()` and `refresh`. Built
 * per manager, since the endpoint must be on the config's `push.hosts`.
 */
export function pushSubscribeValidator(hosts: string[]) {
  return vine.compile(
    vine.object({
      endpoint: vine.string().maxLength(MAX_ENDPOINT_LENGTH).use(pushEndpoint({ hosts })),
      expirationTime: vine
        .number({ strict: true })
        .withoutDecimals()
        .range([0, MAX_EXPIRATION_TIME])
        .nullable()
        .optional(),
      keys: vine.object({
        p256dh: vine.string().use(p256dhKey()),
        auth: vine.string().use(authSecret()),
      }),
      applicationServerKey: vine.string().use(p256dhKey()).optional(),
      refresh: vine.boolean({ strict: true }).optional(),
    })
  )
}

/**
 * `POST /push/unsubscribe` and `POST /push/release`: one endpoint, as the
 * browser holds it. Only its exact hash is ever looked up.
 */
export const pushEndpointValidator = vine.compile(
  vine.object({
    endpoint: vine.string().minLength(1).maxLength(MAX_ENDPOINT_LENGTH),
  })
)

/**
 * `POST /push/unsubscribe`: the endpoint, and `current` when it is the
 * browser's own subscription (the user turning push off on this device).
 */
export const pushUnsubscribeValidator = vine.compile(
  vine.object({
    endpoint: vine.string().minLength(1).maxLength(MAX_ENDPOINT_LENGTH),
    current: vine.boolean({ strict: true }).optional(),
  })
)
