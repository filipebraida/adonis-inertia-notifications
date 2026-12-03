// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.
// (`src/WebPush/PushPayload.php` and `Push::payloadOf`, `Push::iconOf` in `src/Push.php`).
import { createHmac, hkdfSync } from 'node:crypto'

import { translate, type Translator } from '../i18n.js'
import type { InboxNotification } from '../inbox/models/inbox_notification.js'
import { serializeItem } from '../inbox/serializer.js'
import type { ResolvedInboxConfig, ResolvedInboxPush } from '../types.js'
import type { PushPayload } from '../wire.js'
import { MAX_PAYLOAD_LENGTH } from './encryption.js'
import { decodeBase64Url } from './keys.js'
import { pushTagOf } from './tag.js'

/**
 * The text of a push under `preview: 'generic'`: the translation key the
 * app may define, and the English used without it.
 */
export const PUSH_GENERIC_TITLE = { key: 'inbox.push_generic_title', fallback: 'New notification' }

/** The magic number of Declarative Web Push: the browser may show the push itself. */
const DECLARATIVE_WEB_PUSH = 8030

/** What `buildPayload` needs besides the row, the config and the base. */
export type PayloadOptions = {
  /** Translates the title and the body (the app's default locale). */
  translator?: Translator
  /** The language of the texts, as a BCP 47 tag. */
  lang?: string | null
  /** The path of the inbox routes as registered; the config's `routePrefix` by default. */
  inboxPath?: string
}

/**
 * The push of a stored row (Declarative Web Push), as the service worker
 * receives it:
 *
 * - `title` and `body` as the list shows them (translated, the actors of a
 *   collapsed row named), or under `push.preview: 'generic'` a generic
 *   title (`inbox.push_generic_title`, "New notification") and no body;
 * - `navigate`: the absolute url of the row's `open` route on `base`
 *   (`push.url`, else the origin the device subscribed from);
 * - `tag`: `pushTagOf(row)` (decision 12);
 * - `icon`: the actor's avatar when it is an absolute http(s) url (not
 *   under `'generic'`), else `push.icon` (a path is made absolute on `base`).
 *
 * Its JSON is at most {@link MAX_PAYLOAD_LENGTH} bytes: the body is
 * shortened first, then the title, at a character boundary, each ending
 * with "…"; then the icon is dropped. Throws when even that does not fit.
 */
export function buildPayload(
  row: InboxNotification,
  config: ResolvedInboxConfig,
  base: string,
  options: PayloadOptions = {}
): PushPayload {
  const push = config.push!
  const translator = options.translator ?? null
  const generic = push.preview === 'generic'
  let title: string
  let body: string | null
  let avatar: string | null = null
  if (generic) {
    title = translate(PUSH_GENERIC_TITLE.key, {}, translator)
    // A translator without the key formats the key itself as a message.
    if (title === PUSH_GENERIC_TITLE.key) title = PUSH_GENERIC_TITLE.fallback
    body = null
  } else {
    const item = serializeItem(row, translator)
    title = item.title
    body = item.body === '' ? null : item.body
    avatar = absoluteHttp(item.actor?.avatar ?? null)
  }
  const root = base.replace(/\/+$/, '')
  const path = (options.inboxPath ?? config.routePrefix).replace(/\/+$/, '')
  let icon = avatar ?? iconOf(push.icon, root)

  const encode = () => ({
    web_push: DECLARATIVE_WEB_PUSH as typeof DECLARATIVE_WEB_PUSH,
    notification: {
      title,
      ...(body === null ? {} : { body }),
      navigate: `${root}${path}/${row.id}/open`,
      tag: pushTagOf(row),
      ...(icon === null ? {} : { icon }),
      silent: false as const,
      ...(options.lang ? { lang: options.lang } : {}),
      dir: 'auto' as const,
      timestamp: row.createdAt.toMillis(),
      data: { id: row.id },
    },
    mutable: true as const,
  })

  let payload: PushPayload = encode()
  for (;;) {
    const overflow = Buffer.byteLength(JSON.stringify(payload)) - MAX_PAYLOAD_LENGTH
    if (overflow <= 0) return payload
    if (body !== null) body = shorten(body, overflow)
    else if (title !== '') title = shorten(title, overflow) ?? ''
    else if (icon !== null) icon = null
    else throw new RangeError(`The push of notification ${row.id} does not fit without its title`)
    payload = encode()
  }
}

/**
 * The `Topic` of a push (RFC 8030): a push service keeps only the newest
 * undelivered push of a topic. One per tag, at most 32 URL-safe
 * characters, keyed with the app's VAPID private key so the push service
 * cannot tell a conversation's key from it.
 */
export function pushTopic(tag: string, push: ResolvedInboxPush): string {
  return createHmac('sha256', topicKey(push))
    .update(tag)
    .digest()
    .subarray(0, 24)
    .toString('base64url')
}

const topicKeys = new WeakMap<ResolvedInboxPush, Buffer>()

function topicKey(push: ResolvedInboxPush): Buffer {
  let key = topicKeys.get(push)
  if (!key) {
    const secret = decodeBase64Url(push.privateKey) ?? Buffer.from(push.privateKey)
    key = Buffer.from(
      hkdfSync('sha256', secret, Buffer.alloc(0), 'adonis-inertia-notifications push topic', 32)
    )
    topicKeys.set(push, key)
  }
  return key
}

/** Shortens a text by at least `bytes` bytes of UTF-8 and ends it with "…"; `null` once nothing is left. */
function shorten(text: string, bytes: number): string | null {
  // Room for the three bytes of the ellipsis, so the text is at least `bytes` shorter.
  const budget = Buffer.byteLength(text) - bytes - 3
  let kept = ''
  let used = 0
  // By code point: a character of several bytes, or a surrogate pair, is kept or dropped whole.
  for (const char of text) {
    const size = Buffer.byteLength(char)
    if (used + size > budget) break
    kept += char
    used += size
  }
  kept = kept.trimEnd()
  return kept === '' ? null : `${kept}…`
}

function absoluteHttp(url: string | null): string | null {
  return url !== null && /^https?:\/\//i.test(url) && URL.canParse(url) ? url : null
}

/** `push.icon` as an absolute url: a path is resolved on the base. */
function iconOf(icon: string | null, base: string): string | null {
  if (icon === null) return null
  const absolute = absoluteHttp(icon)
  if (absolute !== null) return absolute
  return URL.canParse(icon, `${base}/`) ? absoluteHttp(new URL(icon, `${base}/`).href) : null
}
