// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.
// (`src/WebPush/PushSender.php`), on `fetch` and `node:crypto` alone.
import type { Logger } from '@adonisjs/core/logger'
import type { Database } from '@adonisjs/lucid/database'

import type { NotifiableRef, ResolvedInboxConfig, ResolvedInboxPush } from '../types.js'
import type { PushPayload } from '../wire.js'
import { encrypt } from './encryption.js'
import { endpointProblem } from './endpoint.js'
import { PushSubscription } from './models/push_subscription.js'
import { pushTopic } from './payload.js'
import { vapidHeader } from './vapid.js'

/** How long a push service may take to answer, in ms. */
export const PUSH_TIMEOUT_MS = 10_000

/** The answers of a push service for a subscription that no longer exists. */
const GONE = new Set([404, 410])

/** The longest reason kept from a push service's answer. */
const MAX_REASON = 200

/** What happened to the push of one device. */
export type PushResult = {
  /** The device's id. */
  subscription: string
  /** The push service's status; `null` when no request was made or none answered. */
  status: number | null
  /** Whether the push service accepted the push (a 2xx). */
  delivered: boolean
  /** Whether the device was removed (expired, or gone at its push service). */
  removed: boolean
  /** Why it was not delivered, as the push service or the sender says it; `null` when delivered. */
  reason: string | null
}

/** The payload of a push: one for every device, or one per base url (`push.url`, else the device's origin). */
export type PushPayloadSource = PushPayload | ((base: string) => PushPayload)

type Fetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * Sends a push to every device of a person, encrypted for each browser
 * (RFC 8291) and signed with the app's VAPID keys (RFC 8292), one request
 * per device, all at once, each with a deadline of {@link PUSH_TIMEOUT_MS}.
 *
 * - An expired subscription is removed without a request; one the push
 *   service answers 404 or 410 for is removed.
 * - One whose endpoint `push.hosts` no longer allows (checked again with
 *   the subscribe route's own function), made with another VAPID public
 *   key, or with no base for its link, is skipped and kept.
 * - Any other answer, a network error or a timeout is logged with the
 *   device's id and the push service's reason, and the device kept.
 *
 * Only the stored endpoint is called, and a redirect is never followed.
 * Logs carry the device's id and the status, never the endpoint (a bearer
 * secret), the browser's keys or the VAPID token.
 */
export class PushSender {
  #fetch: Fetch = (url, init) => fetch(url, init)
  #timeout = PUSH_TIMEOUT_MS

  constructor(
    protected config: ResolvedInboxConfig,
    protected db: Database,
    protected logger?: Logger
  ) {}

  /** @internal The package's tests send to a local fake push service through it. */
  useFetch(fetcher: Fetch | null): void {
    this.#fetch = fetcher ?? ((url, init) => fetch(url, init))
  }

  /** @internal The package's tests shorten the deadline. */
  useTimeout(ms: number): void {
    this.#timeout = ms
  }

  /**
   * Sends `payload` to every device of the target's person (read now, by
   * owner type and id, in no tenant). No result without push or a device.
   */
  async send(target: NotifiableRef, payload: PushPayloadSource): Promise<PushResult[]> {
    const push = this.config.push
    if (!push) return []
    const devices = await PushSubscription.query()
      .where('notifiable_type', target.type)
      .where('notifiable_id', target.id)
    return Promise.all(devices.map((device) => this.#sendTo(push, device, payload)))
  }

  async #sendTo(
    push: ResolvedInboxPush,
    device: PushSubscription,
    source: PushPayloadSource
  ): Promise<PushResult> {
    const result = (fields: Partial<PushResult>): PushResult => ({
      subscription: device.id,
      status: null,
      delivered: false,
      removed: false,
      reason: null,
      ...fields,
    })
    try {
      if (device.isExpired()) {
        await this.#remove(device)
        return result({ removed: true, reason: 'the subscription expired' })
      }
      const problem = endpointProblem(device.endpoint, push.hosts)
      if (problem !== null) {
        this.#warn(device, null, problem, 'a push was not sent: its endpoint is not allowed')
        return result({ reason: problem })
      }
      if (device.vapidPublicKey !== push.publicKey) {
        return result({ reason: 'the browser subscribed with another VAPID public key' })
      }
      const base = push.url ?? device.origin
      if (base === null) {
        const reason = 'the device has no origin to link to: set "push.url"'
        this.#warn(device, null, reason, 'a push was not sent')
        return result({ reason })
      }
      const payload = typeof source === 'function' ? source(base) : source
      const body = encrypt(Buffer.from(JSON.stringify(payload)), {
        p256dh: device.p256dh,
        auth: device.auth,
      })
      const response = await this.#fetch(device.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Encoding': 'aes128gcm',
          'TTL': String(push.ttl),
          'Urgency': push.urgency,
          'Topic': pushTopic(payload.notification.tag, push),
          'Authorization': vapidHeader(device.endpoint, push, new Date()),
        },
        body: new Uint8Array(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(this.#timeout),
      })
      if (response.status >= 200 && response.status < 300) {
        // Nothing is read: the connection can be reused.
        await response.body?.cancel()
        return result({ status: response.status, delivered: true })
      }
      const reason = await reasonOf(response, device.endpoint)
      if (GONE.has(response.status)) {
        await this.#remove(device)
        return result({ status: response.status, removed: true, reason })
      }
      this.#warn(device, response.status, reason, 'the push service refused a push')
      return result({ status: response.status, reason })
    } catch (error) {
      const reason = redact(failureOf(error, this.#timeout), device.endpoint)
      this.#warn(device, null, reason, 'a push could not be sent')
      return result({ reason })
    }
  }

  /** Removes one device, by id and owner. */
  async #remove(device: PushSubscription) {
    await this.db
      .connection()
      .from(this.config.pushTable)
      .where('id', device.id)
      .where('notifiable_type', device.notifiableType)
      .where('notifiable_id', device.notifiableId)
      .delete()
  }

  #warn(device: PushSubscription, status: number | null, reason: string | null, what: string) {
    this.logger?.warn(
      { subscription: device.id, status, reason },
      `adonis-inertia-notifications: ${what}`
    )
  }
}

/**
 * The reason a push service gave: Apple's JSON `reason`, Mozilla's
 * `message`, Google's `error.message`, else the text itself (cut to
 * {@link MAX_REASON} characters), never with the endpoint in it.
 */
async function reasonOf(response: Response, endpoint: string): Promise<string | null> {
  let text = ''
  try {
    const raw = await response.text()
    text = raw.trim()
  } catch {
    return response.statusText || null
  }
  let reason: unknown = null
  try {
    const json = JSON.parse(text)
    reason = json?.reason ?? json?.message ?? json?.error?.message ?? null
  } catch {
    // Not JSON: the text itself.
  }
  const said = typeof reason === 'string' && reason !== '' ? reason : text
  const cleaned = redact(said.replace(/\s+/g, ' '), endpoint).slice(0, MAX_REASON)
  return cleaned === '' ? response.statusText || null : cleaned
}

/** Why a request failed: a timeout, or the error and its cause (never the endpoint). */
function failureOf(error: unknown, timeout: number): string {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return `the push service did not answer in ${timeout} ms`
  }
  if (error instanceof Error) {
    const cause = error.cause instanceof Error ? `: ${error.cause.message}` : ''
    return `${error.message}${cause}`.slice(0, MAX_REASON)
  }
  return 'the push could not be sent'
}

/** The text without the endpoint, or its path, in it. */
function redact(text: string, endpoint: string): string {
  const path = URL.canParse(endpoint) ? new URL(endpoint).pathname : ''
  let out = text.split(endpoint).join('[endpoint]')
  if (path.length > 1) out = out.split(path).join('[endpoint]')
  return out
}
