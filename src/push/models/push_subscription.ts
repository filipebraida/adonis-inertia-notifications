// `browser()` and `platform()` follow inertiaui/notifications, MIT, © Protone Media B.V.
// (`src/Models/PushSubscription.php`).
import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'

/**
 * One browser a person turned web push on in: the push service's endpoint
 * (stored with its SHA-256, the unique key, since an endpoint can be
 * longer than MySQL indexes) and the browser's keys. A device belongs to
 * the person, in every tenant: there is no tenant column.
 */
export class PushSubscription extends BaseModel {
  static table = 'inbox_push_subscriptions'

  @column({ isPrimary: true })
  declare id: string

  @column()
  declare notifiableType: string

  @column()
  declare notifiableId: string

  @column()
  declare endpoint: string

  /** SHA-256 of the endpoint, in hex. */
  @column()
  declare endpointHash: string

  /**
   * The browser's P-256 public key, URL-safe base64. Named explicitly: the
   * snake case of `p256dh` would be `p_256_dh`.
   */
  @column({ columnName: 'p256dh' })
  declare p256dh: string

  /** The browser's 16-byte secret, URL-safe base64. */
  @column()
  declare auth: string

  /**
   * The origin the browser subscribed from, for the absolute link of a push
   * while `push.url` is unset; `null` when the request gave no http(s) origin.
   */
  @column()
  declare origin: string | null

  @column()
  declare userAgent: string | null

  @column.dateTime()
  declare expiresAt: DateTime | null

  /** The VAPID public key the browser subscribed with. */
  @column()
  declare vapidPublicKey: string

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  /** When the device last saved its subscription: when it was last active. */
  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  /** The browser that subscribed, by its user agent; `null` for one not known. */
  browser(): string | null {
    return browserOf(this.userAgent)
  }

  /** The operating system of the browser that subscribed; `null` for one not known. */
  platform(): string | null {
    return platformOf(this.userAgent)
  }

  /** Whether the browser said the subscription ends, and that time has come. */
  isExpired(now: number = Date.now()): boolean {
    return this.expiresAt !== null && this.expiresAt.toMillis() <= now
  }
}

/** The browser of a user agent, the more specific names first. */
export function browserOf(agent: string | null): string | null {
  const ua = agent ?? ''
  if (ua.includes('Edg/')) return 'Edge'
  if (ua.includes('OPR/')) return 'Opera'
  if (ua.includes('Firefox/') || ua.includes('FxiOS/')) return 'Firefox'
  if (ua.includes('Chrome/') || ua.includes('CriOS/')) return 'Chrome'
  if (ua.includes('Safari/')) return 'Safari'
  return null
}

/** The operating system of a user agent; iPhone and iPad before macOS, Android before Linux. */
export function platformOf(agent: string | null): string | null {
  const ua = agent ?? ''
  if (ua.includes('iPhone')) return 'iOS'
  if (ua.includes('iPad')) return 'iPadOS'
  if (ua.includes('Android')) return 'Android'
  if (ua.includes('Windows')) return 'Windows'
  if (ua.includes('Mac OS X') || ua.includes('Macintosh')) return 'macOS'
  if (ua.includes('CrOS')) return 'ChromeOS'
  if (ua.includes('Linux')) return 'Linux'
  return null
}
