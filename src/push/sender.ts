// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.
// (`src/WebPush/PushSender.php`), on `fetch` and `node:crypto` alone.
import type { Logger } from '@adonisjs/core/logger'
import type { Database } from '@adonisjs/lucid/database'

import type { NotifiableRef, ResolvedInboxConfig, ResolvedInboxPush } from '../types.js'
import type { PushPayload } from '../wire.js'
import { encrypt } from './encryption.js'
import { endpointProblem, normalizedP256dh } from './endpoint.js'
import type { PushSource, RecordedPush } from './fake_hook.js'
import { PushSubscription } from './models/push_subscription.js'
import { pushTopic } from './payload.js'
import { vapidHeader } from './vapid.js'

/** How long a push service may take to answer, in ms. */
export const PUSH_TIMEOUT_MS = 10_000

/** The answers of a push service for a subscription that no longer exists. */
const GONE = new Set([404, 410])

/** The longest reason kept from a push service's answer. */
const MAX_REASON = 200

/**
 * The most bytes read of a refused push's answer body, for its reason: the
 * rest is cancelled, however long (or endless) the body is.
 */
export const MAX_REASON_BYTES = 4096

/** The reason of a device skipped for another VAPID public key. */
const OTHER_KEY = 'the browser subscribed with another VAPID public key'

/** A part of an endpoint this long is taken for a token and kept out of the logs. */
const TOKEN_LENGTH = 16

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
  /**
   * Whether the sender kept the device and sent it nothing, by its own
   * rule: its endpoint's host is no longer on `push.hosts`, it subscribed
   * with another VAPID key, or it has no base for the link.
   */
  skipped: boolean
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
  #record: ((push: RecordedPush) => void) | null = null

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
   * `fakePush()` of `./testing`: each push that would be sent to a device
   * (every check passed and its body encrypted) is handed to `record` and
   * counts as accepted (201), instead of the request. `null` sends again.
   *
   * @internal
   */
  useRecorder(record: ((push: RecordedPush) => void) | null): void {
    this.#record = record
  }

  /**
   * Sends `payload` to every device of the target's person (read now, by
   * owner type and id, in no tenant). No result without push or a device.
   * `source` (what the payload was built from) is only handed to the
   * recorder of `fakePush()`.
   */
  send(
    target: NotifiableRef,
    payload: PushPayloadSource,
    source: PushSource | null = null
  ): Promise<PushResult[]> {
    return this.sendBuilt(target, async () => payload, source)
  }

  /**
   * `send`, with the payload built only once the person's devices are
   * read and there is at least one: what it needs (the reader's language)
   * is not asked for a person without a device.
   */
  async sendBuilt(
    target: NotifiableRef,
    build: () => Promise<PushPayloadSource>,
    source: PushSource | null = null
  ): Promise<PushResult[]> {
    const push = this.config.push
    if (!push) return []
    const devices = await PushSubscription.query()
      .where('notifiable_type', target.type)
      .where('notifiable_id', target.id)
    if (devices.length === 0) return []
    const payload = await build()
    const results = await Promise.all(
      devices.map((device) => this.#sendTo(push, device, payload, source))
    )
    // A key rotation must not stop the pushes silently: one line per send.
    const rotated = results.filter((one) => one.reason === OTHER_KEY)
    if (rotated.length > 0) {
      this.logger?.warn(
        { subscriptions: rotated.map((one) => one.subscription) },
        `adonis-inertia-notifications: ${rotated.length} push device(s) skipped: subscribed with another VAPID public key, each must subscribe again`
      )
    }
    return results
  }

  async #sendTo(
    push: ResolvedInboxPush,
    device: PushSubscription,
    source: PushPayloadSource,
    builtFrom: PushSource | null
  ): Promise<PushResult> {
    const result = (fields: Partial<PushResult>): PushResult => ({
      subscription: device.id,
      status: null,
      delivered: false,
      removed: false,
      skipped: false,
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
        return result({ skipped: true, reason: problem })
      }
      // The stored key read as the config's is (a device stored before the
      // config key was resolved holds it as written: padded, standard).
      if ((normalizedP256dh(device.vapidPublicKey) ?? device.vapidPublicKey) !== push.publicKey) {
        return result({ skipped: true, reason: OTHER_KEY })
      }
      const base = push.url ?? device.origin
      if (base === null) {
        const reason = 'the device has no origin to link to: set "push.url"'
        this.#warn(device, null, reason, 'a push was not sent')
        return result({ skipped: true, reason })
      }
      const payload = typeof source === 'function' ? source(base) : source
      const json = JSON.stringify(payload)
      const body = encrypt(Buffer.from(json), {
        p256dh: device.p256dh,
        auth: device.auth,
      })
      if (this.#record !== null) {
        this.#record({
          owner: { type: device.notifiableType, id: device.notifiableId },
          subscription: device.id,
          payload: JSON.parse(json),
          source: builtFrom === null ? null : structuredClone(builtFrom),
        })
        return result({ status: 201, delivered: true })
      }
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
 * {@link MAX_REASON} characters), never with the endpoint in it. At most
 * {@link MAX_REASON_BYTES} of the body are read; the rest is cancelled.
 */
async function reasonOf(response: Response, endpoint: string): Promise<string | null> {
  let text = ''
  try {
    const read = await readCapped(response, MAX_REASON_BYTES)
    text = read.trim()
  } catch {
    return response.statusText || null
  }
  let reason: unknown = null
  try {
    const json = JSON.parse(text)
    reason = json?.reason ?? json?.message ?? json?.error?.message ?? null
  } catch {
    // Not JSON (or cut): the text itself.
  }
  const said = typeof reason === 'string' && reason !== '' ? reason : text
  const cleaned = redact(said.replace(/\s+/g, ' '), endpoint).slice(0, MAX_REASON)
  return cleaned === '' ? response.statusText || null : cleaned
}

/** The first `cap` bytes of a body as text (a character cut at the end is dropped); the rest is cancelled. */
async function readCapped(response: Response, cap: number): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size < cap) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.byteLength
    }
  } finally {
    // A body still flowing (or endless) is not read any further.
    await reader.cancel().catch(() => {})
  }
  const bytes = Buffer.concat(chunks).subarray(0, cap)
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\uFFFD$/, '')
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

/**
 * The text without the endpoint in it: the whole URL, its path, and each
 * part of it long enough to be a token (a path segment or a query value of
 * {@link TOKEN_LENGTH} characters or more, as written and decoded), each
 * replaced by `[endpoint]`.
 */
export function redact(text: string, endpoint: string): string {
  const secrets = new Set<string>([endpoint])
  if (URL.canParse(endpoint)) {
    const url = new URL(endpoint)
    if (url.pathname.length > 1) secrets.add(url.pathname)
    const parts = [...url.pathname.split('/'), ...[...url.searchParams.values()]]
    for (const part of url.search.slice(1).split('&')) parts.push(part.split('=')[1] ?? '')
    for (const part of parts) {
      if (part.length < TOKEN_LENGTH) continue
      secrets.add(part)
      try {
        secrets.add(decodeURIComponent(part))
      } catch {
        // Not percent-encoded as such: the part as written is enough.
      }
    }
  }
  let out = text
  // The longest first, so a token inside the path is not left half-replaced.
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join('[endpoint]')
  }
  return out
}
