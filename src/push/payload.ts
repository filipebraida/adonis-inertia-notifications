// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.
// (`src/WebPush/PushPayload.php` and `Push::payloadOf`, `Push::iconOf` in `src/Push.php`).
import { createHmac, hkdfSync } from 'node:crypto'

import { translate, type Translator } from '../i18n.js'
import type { InboxNotification } from '../inbox/models/inbox_notification.js'
import { serializeItem } from '../inbox/serializer.js'
import type { ResolvedInboxConfig, ResolvedInboxPush } from '../types.js'
import type { PushPayload } from '../wire.js'
import type { PushSource } from './fake_hook.js'
import { MAX_PAYLOAD_LENGTH } from './encryption.js'
import { decodeBase64Url } from './keys.js'
import { pushTagOf } from './tag.js'

/**
 * The text of a push under `preview: 'generic'`: the translation key the
 * app may define, and the English used without it.
 */
export const PUSH_GENERIC_TITLE = { key: 'inbox.push_generic_title', fallback: 'New notification' }

/** The title of a push under `preview: 'generic'`, in the translator's language. */
export function genericPushTitle(translator: Translator): string {
  const title = translate(PUSH_GENERIC_TITLE.key, {}, translator)
  // A translator without the key formats the key itself as a message.
  return title === PUSH_GENERIC_TITLE.key ? PUSH_GENERIC_TITLE.fallback : title
}

/** The magic number of Declarative Web Push: the browser may show the push itself. */
const DECLARATIVE_WEB_PUSH = 8030

/** What `buildPayload` needs besides the row, the config and the base. */
export type PayloadOptions = {
  /** Translates the title and the body (the app's default locale). */
  translator?: Translator
  /** The language of the texts, as a BCP 47 tag. */
  lang?: string | null
  /**
   * The path of a row's `open` route, as the router builds it (its name,
   * any group prefix or parameter); `{routePrefix}/{id}/open` without it.
   */
  openPath?: (id: string) => string
}

/**
 * The push of a stored row (Declarative Web Push), as the service worker
 * receives it:
 *
 * - `title` and `body` as the list shows them (translated, the actors of a
 *   collapsed row named), or under `push.preview: 'generic'` a generic
 *   title (`inbox.push_generic_title`, "New notification") and no body;
 * - `navigate`: the absolute url of the row's `open` route: `base`
 *   (`push.url`, its path kept, for an app under a sub-path behind a
 *   proxy; else the origin the device subscribed from) followed by the
 *   route's path (`openPath`);
 * - `tag`: `pushTagOf(row)` (decision 12);
 * - `icon`: the actor's avatar when it is an absolute `https` url without a
 *   user name (not under `'generic'`; any other avatar is dropped), else
 *   `push.icon` (checked at boot to be such a url).
 *
 * Its JSON is at most {@link MAX_PAYLOAD_LENGTH} bytes: the body is
 * shortened first, then the title, at a character boundary, each ending
 * with "…"; the icon is dropped instead whenever a cut would leave no body
 * (or no title), so an oversized avatar url never costs the text. Throws
 * when even that does not fit.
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
    title = genericPushTitle(translator)
    body = null
  } else {
    const item = serializeItem(row, translator)
    title = item.title
    body = item.body === '' ? null : item.body
    avatar = secureUrl(item.actor?.avatar ?? null)
  }
  // The base's path is kept (an app under a sub-path behind a proxy, in
  // `push.url`); a device's stored origin has none.
  const root = new URL(base)
  const prefix = `${root.origin}${root.pathname.replace(/\/+$/, '')}`
  const path = options.openPath
    ? options.openPath(row.id)
    : `${config.routePrefix.replace(/\/+$/, '')}/${row.id}/open`
  let icon = avatar ?? secureUrl(push.icon)

  const encode = () => ({
    web_push: DECLARATIVE_WEB_PUSH as typeof DECLARATIVE_WEB_PUSH,
    notification: {
      title,
      ...(body === null ? {} : { body }),
      navigate: `${prefix}${path}`,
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
    if (body !== null) {
      const cut = shorten(body, overflow)
      // The icon goes before the body would.
      if (cut === null && icon !== null) icon = null
      else body = cut
    } else if (title !== '') {
      const cut = shorten(title, overflow) ?? ''
      if (cut === '' && icon !== null) icon = null
      else title = cut
    } else if (icon !== null) icon = null
    else throw new RangeError(`The push of notification ${row.id} does not fit without its title`)
    payload = encode()
  }
}

/**
 * What a row's push is built from, as `fakePush()` records it: the row's
 * id, type and category, and its title as the message gave it, with its
 * values and formatted with them untranslated.
 */
export function pushSourceOf(row: InboxNotification): PushSource {
  return {
    id: row.id,
    type: row.type,
    category: row.category,
    title: row.data.title,
    titleValues: { ...(row.data.titleValues ?? {}) },
    untranslatedTitle: serializeItem(row, null).title,
  }
}

/**
 * The texts of the test push (`node ace inbox:push:test`): the
 * translation keys the app may define, and the English used without them.
 */
export const PUSH_TEST_TEXTS = {
  title: { key: 'inbox.push_test_title', fallback: 'Test push' },
  body: {
    key: 'inbox.push_test_body',
    fallback: 'Pushes reach this device. Open it to go to the app.',
  },
}

/** The tag of the test push: a new test replaces the previous one on the device. */
export const PUSH_TEST_TAG = 'inbox-push-test'

/**
 * The test push of `node ace inbox:push:test`, which no inbox row backs:
 * its title and body translated when the app defines
 * {@link PUSH_TEST_TEXTS} (in English otherwise), linking to the app's
 * root on `base` (`push.url`, its path kept, else the device's origin),
 * with `push.icon` when given.
 */
export function buildTestPayload(
  base: string,
  options: { translator?: Translator; lang?: string | null; icon?: string | null } = {}
): PushPayload {
  const text = ({ key, fallback }: { key: string; fallback: string }) => {
    const translated = translate(key, {}, options.translator ?? null)
    // A translator without the key formats the key itself as a message.
    return translated === key ? fallback : translated
  }
  const root = new URL(base)
  const icon = secureUrl(options.icon ?? null)
  return {
    web_push: DECLARATIVE_WEB_PUSH,
    notification: {
      title: text(PUSH_TEST_TEXTS.title),
      body: text(PUSH_TEST_TEXTS.body),
      navigate: `${root.origin}${root.pathname.replace(/\/+$/, '')}/`,
      tag: PUSH_TEST_TAG,
      ...(icon === null ? {} : { icon }),
      silent: false,
      ...(options.lang ? { lang: options.lang } : {}),
      dir: 'auto',
      timestamp: Date.now(),
      // No item backs it: no id the page could take for an item's.
      data: {},
    },
    mutable: true,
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

/** An absolute `https` url without a user name or password, else `null`. */
export function secureUrl(url: string | null): string | null {
  if (url === null || !/^https:\/\//i.test(url) || !URL.canParse(url)) return null
  const parsed = new URL(url)
  return parsed.username === '' && parsed.password === '' ? url : null
}
