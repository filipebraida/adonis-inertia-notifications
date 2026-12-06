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

/** The text of a push under `preview: 'generic'`: the translation key and the English fallback. */
export const PUSH_GENERIC_TITLE = { key: 'inbox.push_generic_title', fallback: 'New notification' }

export function genericPushTitle(translator: Translator): string {
  const title = translate(PUSH_GENERIC_TITLE.key, {}, translator)
  // A translator without the key formats the key itself as a message.
  return title === PUSH_GENERIC_TITLE.key ? PUSH_GENERIC_TITLE.fallback : title
}

const DECLARATIVE_WEB_PUSH = 8030

export type PayloadOptions = {
  translator?: Translator
  lang?: string | null
  /** The path of a row's `open` route as the router builds it; `{routePrefix}/{id}/open` without it. */
  openPath?: (id: string) => string
}

/**
 * The push of a stored row (Declarative Web Push), as the service worker receives it: `title` and
 * `body` as the list shows them (or a generic title and no body under `push.preview: 'generic'`),
 * `navigate` (the absolute url of the row's `open` route), `tag` (`pushTagOf(row)`) and `icon` (the
 * actor's `https` avatar, else `push.icon`).
 *
 * The JSON is at most {@link MAX_PAYLOAD_LENGTH} bytes: the body is shortened first, then the
 * title, each ending with "…"; the icon is dropped before a cut would leave no text. Throws when
 * even that does not fit.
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
  // The base's path is kept (an app under a sub-path); a device's stored origin has none.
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

/** What a row's push is built from, as `fakePush()` records it. */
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

export const PUSH_TEST_TEXTS = {
  title: { key: 'inbox.push_test_title', fallback: 'Test push' },
  body: {
    key: 'inbox.push_test_body',
    fallback: 'Pushes reach this device. Open it to go to the app.',
  },
}

export const PUSH_TEST_TAG = 'inbox-push-test'

/** The test push of `node ace inbox:push:test`, which no inbox row backs, linking to the app's root on `base`. */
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
      data: {},
    },
    mutable: true,
  }
}

/** The `Topic` of a push (RFC 8030): a push service keeps only the newest undelivered push of a topic. One per tag, keyed with the VAPID private key so the push service cannot tell a conversation's key from it. */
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

function shorten(text: string, bytes: number): string | null {
  const budget = Buffer.byteLength(text) - bytes - 3
  let kept = ''
  let used = 0
  for (const char of text) {
    const size = Buffer.byteLength(char)
    if (used + size > budget) break
    kept += char
    used += size
  }
  kept = kept.trimEnd()
  return kept === '' ? null : `${kept}…`
}

export function secureUrl(url: string | null): string | null {
  if (url === null || !/^https:\/\//i.test(url) || !URL.canParse(url)) return null
  const parsed = new URL(url)
  return parsed.username === '' && parsed.password === '' ? url : null
}
