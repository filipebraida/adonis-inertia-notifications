import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'

import { defineConfig } from '../../src/define_config.js'
import type { Translator } from '../../src/i18n.js'
import type { CollapsedState } from '../../src/inbox/models/inbox_notification.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import { serializeItem } from '../../src/inbox/serializer.js'
import { MAX_PAYLOAD_LENGTH } from '../../src/push/encryption.js'
import { generateVapidKeys } from '../../src/push/keys.js'
import { buildPayload, pushTopic } from '../../src/push/payload.js'
import { pushTagOf } from '../../src/push/tag.js'
import type { InboxConfig, InboxData } from '../../src/types.js'

/**
 * What a push carries, after the reference's `REF/tests/PushPayloadTest.php`
 * and the payload parts of `PushNotificationTest.php:95-200`: Declarative
 * Web Push, at most 3993 bytes of JSON (the body shortened first, then the
 * title, on a character boundary), the tag of decision 12, the link of
 * decision 13 and `preview: 'generic'`.
 */

const ID = '0192f1c0-7a3b-7c1e-9d4f-3b2a1c0d9e8f'
const ORIGIN = 'https://app.acme.test'
const CREATED = DateTime.fromISO('2026-11-18T10:00:00.000Z', { zone: 'utc' })

function config(push: Partial<NonNullable<InboxConfig['push']>> = {}) {
  return defineConfig({
    push: { ...generateVapidKeys(), subject: 'mailto:ops@acme.test', ...push },
  })
}

function row(
  data: Partial<InboxData> = {},
  fields: Partial<Pick<InboxNotification, 'uniqueKey' | 'groupKey' | 'tenantId' | 'id'>> & {
    collapsed?: CollapsedState
  } = {}
) {
  const made = new InboxNotification()
  made.id = fields.id ?? ID
  made.notifiableType = 'users'
  made.notifiableId = '1'
  made.tenantId = fields.tenantId ?? ''
  made.type = 'invoice.paid'
  made.category = 'billing'
  made.groupKey = fields.groupKey ?? null
  made.uniqueKey = fields.uniqueKey ?? null
  made.collapsed = fields.collapsed ?? null
  made.data = {
    title: 'Invoice {number} paid',
    titleValues: { number: 'INV-7' },
    body: 'Paid by card.',
    bodyValues: {},
    icon: null,
    image: null,
    url: '/invoices/7',
    actions: [],
    actor: null,
    toast: null,
    meta: {},
    ...data,
  }
  made.readAt = null
  made.seenAt = null
  made.archivedAt = null
  made.snoozedUntil = null
  made.result = null
  made.createdAt = CREATED
  return made
}

const json = (payload: unknown) => JSON.stringify(payload)
const bytes = (payload: unknown) => Buffer.byteLength(json(payload))

test.group('web push | payload', () => {
  test('encodes the notification in the Declarative Web Push format', ({ assert }) => {
    const payload = buildPayload(
      row({ actor: { name: 'Sophie', avatar: 'https://cdn.acme.test/sophie.png' } }),
      config(),
      ORIGIN,
      { lang: 'en' }
    )
    // The order of the keys too: it is the reference's.
    assert.equal(
      json(payload),
      json({
        web_push: 8030,
        notification: {
          title: 'Invoice INV-7 paid',
          body: 'Paid by card.',
          navigate: `${ORIGIN}/_notifications/${ID}/open`,
          tag: ID,
          icon: 'https://cdn.acme.test/sophie.png',
          silent: false,
          lang: 'en',
          dir: 'auto',
          timestamp: CREATED.toMillis(),
          data: { id: ID },
        },
        mutable: true,
      })
    )
  })

  test('leaves out the body, the icon and the language the notification does not have', ({
    assert,
  }) => {
    const { notification } = buildPayload(row({ body: null }), config(), ORIGIN)
    assert.notProperty(notification, 'body')
    assert.notProperty(notification, 'icon')
    assert.notProperty(notification, 'lang')
    assert.deepEqual(notification.data, { id: ID })
  })

  // Decision 13: the link is absolute, on the base given (push.url, else the
  // origin the device subscribed from), joined with the inbox's open route.
  // Decision 13, and review m8: the base gives the origin only; the path is
  // the open route's, as the router builds it (`openPath`), else the
  // configured prefix.
  test('links to the open route on the origin of the base it is given', ({ assert }) => {
    const byRouter = (id: string) => `/t/acme/alerts/${id}/open`
    const cases: Array<[string, ((id: string) => string) | undefined, string]> = [
      ['https://app.acme.test', undefined, `https://app.acme.test/_notifications/${ID}/open`],
      ['https://app.acme.test/', undefined, `https://app.acme.test/_notifications/${ID}/open`],
      ['https://acme.test/app', byRouter, `https://acme.test/t/acme/alerts/${ID}/open`],
      ['http://localhost:3333/x/', byRouter, `http://localhost:3333/t/acme/alerts/${ID}/open`],
    ]
    for (const [base, openPath, expected] of cases) {
      const payload = buildPayload(row(), config(), base, openPath ? { openPath } : {})
      assert.equal(payload.notification.navigate, expected, base)
    }
  })

  test('shows the absolute avatar of the actor, else the icon of the config', ({ assert }) => {
    const avatar = (value: string | null) => ({ actor: { name: 'Sophie', avatar: value } })
    const icon = (data: Partial<InboxData>, push: Parameters<typeof config>[0] = {}) =>
      buildPayload(row(data), config(push), ORIGIN).notification.icon
    assert.equal(icon(avatar('https://cdn.acme.test/s.png')), 'https://cdn.acme.test/s.png')
    assert.equal(
      icon(avatar('/avatars/s.png'), { icon: 'https://cdn.acme.test/icon.png' }),
      'https://cdn.acme.test/icon.png'
    )
    assert.equal(icon(avatar(null), { icon: '/icon-192.png' }), `${ORIGIN}/icon-192.png`)
    assert.equal(icon(avatar('javascript:alert(1)')), undefined)
    assert.equal(icon({}), undefined)
    // Review m5: https only, and no user name or password.
    assert.equal(icon(avatar('http://cdn.acme.test/s.png')), undefined)
    assert.equal(icon(avatar('https://user:pw@cdn.acme.test/s.png')), undefined)
    assert.equal(icon(avatar(null), { icon: 'http://cdn.acme.test/icon.png' }), undefined)
    const plain = (pushIcon: string) =>
      buildPayload(row(avatar(null)), config({ icon: pushIcon }), 'http://localhost:3333')
        .notification.icon
    assert.equal(plain('/icon-192.png'), undefined)
  })

  // Review m5: an oversized avatar url never costs the body.
  test('drops an icon before the text has to give way to it', ({ assert }) => {
    const long = `https://cdn.acme.test/${'a'.repeat(3_900)}.png`
    const payload = buildPayload(row({ actor: { name: 'Sophie', avatar: long } }), config(), ORIGIN)
    assert.equal(payload.notification.body, 'Paid by card.')
    assert.notProperty(payload.notification, 'icon')
    assert.isAtMost(bytes(payload), MAX_PAYLOAD_LENGTH)
    // An icon that fits beside a shortened body stays, and the body is never emptied for it.
    const mid = `https://cdn.acme.test/${'a'.repeat(1_500)}.png`
    const both = buildPayload(
      row({ actor: { name: 'Sophie', avatar: mid }, body: 'Paid by card. '.repeat(300) }),
      config(),
      ORIGIN
    )
    assert.equal(both.notification.icon, mid)
    assert.isAbove(both.notification.body!.length, 1_000)
    assert.isAtMost(bytes(both), MAX_PAYLOAD_LENGTH)
    const crowded = buildPayload(
      row({
        title: 'T'.repeat(3_000),
        titleValues: {},
        actor: { name: 'Sophie', avatar: mid },
        body: 'Paid by card.',
      }),
      config(),
      ORIGIN
    )
    assert.isAtMost(bytes(crowded), MAX_PAYLOAD_LENGTH)
    assert.notProperty(crowded.notification, 'icon')
    assert.equal(crowded.notification.body, 'Paid by card.')
  })

  test('translates the title and the body, as the list would', ({ assert }) => {
    const translator: NonNullable<Translator> = {
      hasMessage: (key) => key === 'Invoice {number} paid',
      formatMessage: (_key, values: any) => `Factuur ${values.number} betaald`,
      formatRawMessage: (message) => message,
    }
    const { notification } = buildPayload(row(), config(), ORIGIN, { translator, lang: 'nl' })
    assert.equal(notification.title, 'Factuur INV-7 betaald')
    assert.equal(notification.lang, 'nl')
  })

  test('names the actors of a collapsed notification', ({ assert }) => {
    const collapsed = row(
      {
        title: '{actors} commented on #42',
        titleValues: {},
        actor: { name: 'Maria', avatar: null },
      },
      {
        groupKey: 'issue-42',
        collapsed: {
          v: 1,
          actors: [
            { key: 'u:2', name: 'Maria', avatar: null },
            { key: 'u:1', name: 'Sophie', avatar: null },
          ],
          actorKeys: ['a', 'b'],
          actorTotal: 2,
          total: 2,
        },
      }
    )
    const { notification } = buildPayload(collapsed, config(), ORIGIN)
    assert.equal(notification.title, 'Maria and Sophie commented on #42')
  })

  // Decision 13: a lock screen shows nothing of the notification.
  test("preview: 'generic' replaces the title and the body, and drops the avatar", ({ assert }) => {
    const data = { actor: { name: 'Sophie', avatar: 'https://cdn.acme.test/s.png' } }
    const plain = buildPayload(row(data), config({ preview: 'generic' }), ORIGIN)
    assert.equal(plain.notification.title, 'New notification')
    assert.notProperty(plain.notification, 'body')
    assert.notProperty(plain.notification, 'icon')
    assert.notInclude(json(plain), 'INV-7')
    assert.notInclude(json(plain), 'Sophie')
    const withIcon = buildPayload(
      row(data),
      config({ preview: 'generic', icon: 'https://cdn.acme.test/icon.png' }),
      ORIGIN
    )
    assert.equal(withIcon.notification.icon, 'https://cdn.acme.test/icon.png')
    const translator: NonNullable<Translator> = {
      hasMessage: (key) => key === 'inbox.push_generic_title',
      formatMessage: () => 'Nova notificação',
      formatRawMessage: (message) => message,
    }
    const translated = buildPayload(row(data), config({ preview: 'generic' }), ORIGIN, {
      translator,
      lang: 'pt',
    })
    assert.equal(translated.notification.title, 'Nova notificação')
  })

  test('shortens the body until the payload fits in one push message', ({ assert }) => {
    const payload = buildPayload(row({ body: 'Paid by card. '.repeat(400) }), config(), ORIGIN)
    assert.isAtMost(bytes(payload), MAX_PAYLOAD_LENGTH)
    assert.isAbove(bytes(payload), MAX_PAYLOAD_LENGTH - 20)
    assert.equal(payload.notification.title, 'Invoice INV-7 paid')
    assert.match(payload.notification.body!, /^Paid by card\. Paid by card\./)
    assert.match(payload.notification.body!, /\S…$/)
  })

  test('shortens the title once the body is gone', ({ assert }) => {
    const payload = buildPayload(
      row({ title: 'Invoice paid '.repeat(400), titleValues: {} }),
      config(),
      ORIGIN
    )
    assert.isAtMost(bytes(payload), MAX_PAYLOAD_LENGTH)
    assert.notProperty(payload.notification, 'body')
    assert.match(payload.notification.title, /^Invoice paid Invoice paid/)
    assert.match(payload.notification.title, /…$/)
  })

  test('keeps a payload that fits as it is', ({ assert }) => {
    const body = 'a'.repeat(3600)
    assert.equal(buildPayload(row({ body }), config(), ORIGIN).notification.body, body)
  })

  // Fails if a cut splits a character of several bytes (or a surrogate pair):
  // the browser would show a replacement character, or reject the JSON.
  test('cuts at a character boundary, never inside a character of several bytes', ({ assert }) => {
    for (const unit of ['€ü', '😀', 'a😀', '日本語']) {
      const payload = buildPayload(row({ body: unit.repeat(2000) }), config(), ORIGIN)
      const text = json(payload)
      assert.isAtMost(Buffer.byteLength(text), MAX_PAYLOAD_LENGTH, unit)
      // A lone surrogate is written as \udxxx by JSON.stringify.
      assert.notMatch(text, /\\ud[89a-f]/i, unit)
      assert.equal(Buffer.from(text, 'utf8').toString('utf8'), text, unit)
      assert.notInclude(text, '�', unit)
      assert.match(payload.notification.body!, /…$/, unit)
    }
  })

  test('counts the escaped characters of the JSON against the limit', ({ assert }) => {
    const payload = buildPayload(row({ body: '"\\'.repeat(3000) }), config(), ORIGIN)
    assert.isAtMost(bytes(payload), MAX_PAYLOAD_LENGTH)
  })
})

test.group('web push | tag and topic', () => {
  // Decision 12: a conversation keeps one tag, so the device replaces its
  // notification although the row's id changes with each delivery.
  test('a keyed row is tagged by its key, a collapsing one by its group, else by its id', ({
    assert,
  }) => {
    const keyed = (id: string, key: string, tenantId = '') =>
      pushTagOf(
        row({}, { id, uniqueKey: key, tenantId, collapsed: { v: 1, keyed: true, once: [] } })
      )
    assert.match(keyed('a', 'invoice:7'), /^k:[0-9a-f]{16}$/)
    assert.equal(keyed('a', 'invoice:7'), keyed('b', 'invoice:7'))
    assert.notEqual(keyed('a', 'invoice:7'), keyed('a', 'invoice:8'))
    // Devices are the person's, in every tenant: a key of two tenants is two tags.
    assert.notEqual(keyed('a', 'invoice:7'), keyed('a', 'invoice:7', 'acme'))
    // A keyed row stored before the state existed has none, and is keyed.
    assert.equal(pushTagOf(row({}, { id: 'c', uniqueKey: 'invoice:7' })), keyed('a', 'invoice:7'))

    const collapsing = (id: string, group: string) =>
      pushTagOf(row({}, { id, groupKey: group, collapsed: { v: 1, actors: [], total: 1 } }))
    assert.match(collapsing('a', 'issue-42'), /^g:[0-9a-f]{16}$/)
    assert.equal(collapsing('a', 'issue-42'), collapsing('b', 'issue-42'))
    assert.notEqual(collapsing('a', 'issue-42'), collapsing('a', 'issue-43'))

    // A plain row, a grouped one that does not collapse, and one of `once()` alone.
    assert.equal(pushTagOf(row({}, { id: 'p' })), 'p')
    assert.equal(pushTagOf(row({}, { id: 'p', groupKey: 'issue-42' })), 'p')
    assert.equal(pushTagOf(row({}, { id: 'p', uniqueKey: 'welcome', collapsed: { v: 1 } })), 'p')
  })

  // The client reads the tag the server put on the item (it knows no key).
  test('an item carries its tag, which the client reads back', ({ assert }) => {
    const keyedRow = row({}, { uniqueKey: 'invoice:7', collapsed: { v: 1, keyed: true, once: [] } })
    const item = serializeItem(keyedRow, null)
    assert.equal(item.tag, pushTagOf(keyedRow))
    assert.equal(pushTagOf(item), item.tag)
    assert.equal(pushTagOf({ ...item, tag: undefined }), item.id)
    assert.equal(buildPayload(keyedRow, config(), ORIGIN).notification.tag, item.tag)
  })

  // The client imports it: nothing of Node.
  test('the tag module imports nothing', ({ assert }) => {
    const source = readFileSync(new URL('../../src/push/tag.ts', import.meta.url), 'utf8')
    assert.notMatch(source, /^import (?!type )/m)
  })

  test('the topic is at most 32 URL-safe characters, one per tag', ({ assert }) => {
    const { push } = config()
    const topic = pushTopic('k:0123456789abcdef', push!)
    assert.match(topic, /^[A-Za-z0-9_-]{1,32}$/)
    assert.equal(pushTopic('k:0123456789abcdef', push!), topic)
    assert.notEqual(pushTopic('k:0123456789abcdee', push!), topic)
    // It does not reveal the tag: another app's keys give another topic.
    assert.notEqual(pushTopic('k:0123456789abcdef', config().push!), topic)
  })
})
