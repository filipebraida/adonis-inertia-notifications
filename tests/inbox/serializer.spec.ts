import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { Emitter } from '@adonisjs/core/events'
import { AppFactory } from '@adonisjs/core/factories/app'
import { defineConfig as defineI18nConfig, formatters, I18nManager } from '@adonisjs/i18n'

import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import { interpolate, serializeItem, type Translator } from '../../src/inbox/serializer.js'
import { serializeAnnouncement } from '../../src/announcements/serializer.js'
import type { AnnouncementRow } from '../../src/announcements/visibility.js'
import type { InboxCounts, InboxData } from '../../src/types.js'

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'))

const baseData: InboxData = {
  ...fixture('inbox_data.json'),
  title: 'Invoice {number} paid',
}

const UNSAFE = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  'data:text/html,x',
  '//evil.com',
  '\\\\evil.com',
  '/\\evil.com',
  '/a\nb',
  'invoices/1',
]
const SAFE = ['/x', 'https://x.y']

function makeRow(data: InboxData = baseData) {
  const row = new InboxNotification()
  row.id = '0192f1c0-7a3b-7c1e-9d4f-3b2a1c0d9e8f'
  row.notifiableType = 'users'
  row.notifiableId = '1'
  row.tenantId = ''
  row.type = 'invoice.paid'
  row.category = 'billing'
  row.groupKey = 'invoice-42'
  row.data = data
  row.readAt = DateTime.fromISO('2026-12-01T10:05:00.000Z', { zone: 'utc' })
  row.seenAt = DateTime.fromISO('2026-12-01T10:01:00.000Z', { zone: 'utc' })
  row.archivedAt = null
  row.result = { action: 1, message: 'ok', completedAt: '2026-12-01T10:06:00.000Z' }
  row.createdAt = DateTime.fromISO('2026-12-01T10:00:00.000Z', { zone: 'utc' })
  return row
}

function fakeTranslator(known: string[]) {
  const calls: Array<[string, string, object | undefined]> = []
  const translator: NonNullable<Translator> = {
    hasMessage: (key) => known.includes(key),
    formatMessage: (key, values) => {
      calls.push(['formatMessage', key, values])
      return `T(${key})`
    },
    formatRawMessage: (msg, values) => {
      calls.push(['formatRawMessage', msg, values])
      return `R(${msg})`
    },
  }
  return { translator, calls }
}

test.group('serializeItem', () => {
  test('serializes a known row exactly to the fixture', ({ assert }) => {
    assert.deepEqual(serializeItem(makeRow(), null), fixture('inbox_item.json'))
  })

  // Fails if the lifecycle fields go missing or stop following the row:
  // the wire promises them on every item, so clients never default them.
  test('a plain row carries its snooze and neutral mute and collapse fields', ({ assert }) => {
    const row = makeRow({ ...baseData, actor: null })
    row.snoozedUntil = DateTime.fromISO('2026-12-02T09:00:00.000-03:00')
    assert.deepInclude(serializeItem(row, null), {
      snoozedUntil: '2026-12-02T12:00:00.000Z',
      muted: false,
      actors: [],
      actorCount: 0,
      total: 1,
    })
    const withActor = serializeItem(makeRow(), null)
    assert.deepEqual(withActor.actors, [{ name: 'Ana', avatar: null }])
    assert.equal(withActor.actorCount, 1)
    assert.isNull(withActor.snoozedUntil)
  })

  test('actions stored before the newer fields existed get their defaults', ({ assert }) => {
    const old = {
      label: 'View',
      url: '/x',
      method: 'get',
      data: null,
      external: false,
      newTab: false,
      event: null,
      payload: null,
    }
    const row = makeRow({ ...baseData, actions: [old as InboxData['actions'][number]] })
    assert.deepEqual(serializeItem(row, null).actions, [
      {
        ...old,
        preserveScroll: null,
        preserveState: null,
        only: null,
        keepOpen: false,
        altText: null,
        result: null,
      },
    ])
  })

  test('stored actions keep raw texts and values; they are translated when read', ({ assert }) => {
    const stored = {
      ...baseData.actions[1],
      label: 'actions.approve',
      altText: 'Approve from {page}',
      result: 'actions.approved',
      values: { label: { n: 1 }, altText: { page: 'Invoices' }, result: { by: 'Ana' } },
    }
    const { translator, calls } = fakeTranslator(['actions.approve', 'actions.approved'])
    const [action] = serializeItem(makeRow({ ...baseData, actions: [stored] }), translator).actions
    assert.equal(action.label, 'T(actions.approve)')
    assert.equal(action.altText, 'R(Approve from {page})')
    assert.equal(action.result, 'T(actions.approved)')
    assert.deepInclude(calls, ['formatMessage', 'actions.approve', { n: 1 }])
    assert.deepInclude(calls, ['formatRawMessage', 'Approve from {page}', { page: 'Invoices' }])
    assert.deepInclude(calls, ['formatMessage', 'actions.approved', { by: 'Ana' }])
    // The values are storage only: the client never sees them.
    assert.notProperty(action, 'values')

    // Without a translator the placeholders are interpolated.
    const [plain] = serializeItem(makeRow({ ...baseData, actions: [stored] }), null).actions
    assert.equal(plain.altText, 'Approve from Invoices')
  })

  test("a completion stored by index reads its message from the action's result", ({ assert }) => {
    const stored = {
      ...baseData.actions[1],
      result: 'actions.approved',
      values: { label: {}, altText: {}, result: { by: 'Ana' } },
    }
    const row = makeRow({ ...baseData, actions: [baseData.actions[0], stored] })
    row.result = { action: 1, message: null, completedAt: '2026-12-01T10:06:00.000Z' }
    const { translator } = fakeTranslator(['actions.approved'])
    assert.deepEqual(serializeItem(row, translator).result, {
      action: 1,
      message: 'T(actions.approved)',
      completedAt: '2026-12-01T10:06:00.000Z',
    })
    // Translated at read: another locale reads its own text.
    assert.equal(serializeItem(row, null).result!.message, 'actions.approved')

    // A message given explicitly wins; an index without a result, or
    // without an action, has none.
    row.result = { action: 1, message: 'Approved by hand', completedAt: 'x' }
    assert.equal(serializeItem(row, translator).result!.message, 'Approved by hand')
    for (const action of [0, 7, null]) {
      row.result = { action, message: null, completedAt: 'x' }
      assert.isNull(serializeItem(row, translator).result!.message)
    }
  })

  test('a translator that throws on an action text falls back to the literal', ({ assert }) => {
    const translator: Translator = {
      hasMessage: () => true,
      formatMessage: () => {
        throw new Error('malformed')
      },
      formatRawMessage: () => '',
    }
    const [action] = serializeItem(makeRow(), translator).actions
    assert.equal(action.label, 'View invoice 42')
  })

  test('uses formatMessage when the title is a translation key', ({ assert }) => {
    const { translator, calls } = fakeTranslator(['invoices.paid'])
    const item = serializeItem(makeRow({ ...baseData, title: 'invoices.paid' }), translator)
    assert.equal(item.title, 'T(invoices.paid)')
    // The values carry the `{actors}` text and `{count}` too (here the fixture's one actor).
    assert.deepEqual(
      calls.find((c) => c[1] === 'invoices.paid'),
      ['formatMessage', 'invoices.paid', { actors: 'R({name})', count: 1, number: 42 }]
    )
  })

  test('uses formatRawMessage when the title is not a key', ({ assert }) => {
    const { translator, calls } = fakeTranslator([])
    const item = serializeItem(makeRow(), translator)
    assert.equal(item.title, 'R(Invoice {number} paid)')
    assert.deepEqual(
      calls.find((c) => c[1] === 'Invoice {number} paid'),
      // A literal without `{actors}` gets no actors value (computed only when used).
      ['formatRawMessage', 'Invoice {number} paid', { number: 42 }]
    )
  })

  test('translates the body with the same rule', ({ assert }) => {
    const { translator, calls } = fakeTranslator(['invoices.body'])
    const item = serializeItem(makeRow({ ...baseData, body: 'invoices.body' }), translator)
    assert.equal(item.body, 'T(invoices.body)')
    assert.deepEqual(
      calls.find((c) => c[1] === 'invoices.body'),
      ['formatMessage', 'invoices.body', { actors: 'R({name})', count: 1, name: 'Ana' }]
    )
  })

  test('keeps a null body null', ({ assert }) => {
    const { translator } = fakeTranslator([])
    assert.isNull(serializeItem(makeRow({ ...baseData, body: null }), translator).body)
    assert.isNull(serializeItem(makeRow({ ...baseData, body: null }), null).body)
  })

  test('falls back to interpolate when formatRawMessage throws', ({ assert }) => {
    const { translator } = fakeTranslator([])
    translator.formatRawMessage = () => {
      throw new Error('bad message')
    }
    assert.equal(serializeItem(makeRow(), translator).title, 'Invoice 42 paid')
  })

  test('falls back to interpolate when formatMessage throws', ({ assert }) => {
    const { translator } = fakeTranslator(['Invoice {number} paid'])
    translator.formatMessage = () => {
      throw new Error('bad message')
    }
    assert.equal(serializeItem(makeRow(), translator).title, 'Invoice 42 paid')
  })

  test('tolerates rows without titleValues and bodyValues', ({ assert }) => {
    const legacy = { ...baseData, body: 'Paid by {name}' } as Partial<InboxData>
    delete legacy.titleValues
    delete legacy.bodyValues
    const item = serializeItem(makeRow(legacy as InboxData), null)
    assert.equal(item.title, 'Invoice {number} paid')
    assert.equal(item.body, 'Paid by {name}')
  })

  test('emits dates as UTC ISO strings', ({ assert }) => {
    const row = makeRow()
    row.createdAt = DateTime.fromISO('2026-12-01T07:00:00', { zone: 'America/Sao_Paulo' })
    assert.equal(serializeItem(row, null).createdAt, '2026-12-01T10:00:00.000Z')
  })

  test('nulls unsafe item and action urls, keeps safe ones', ({ assert }) => {
    const action = baseData.actions[0]
    for (const url of UNSAFE) {
      const item = serializeItem(makeRow({ ...baseData, url, actions: [{ ...action, url }] }), null)
      assert.isNull(item.url, url)
      assert.isNull(item.actions[0].url, url)
      // The rest of the action survives: only the link is dropped.
      assert.equal(item.actions[0].label, 'View invoice 42')
    }
    for (const url of SAFE) {
      const item = serializeItem(makeRow({ ...baseData, url, actions: [{ ...action, url }] }), null)
      assert.equal(item.url, url)
      assert.equal(item.actions[0].url, url)
    }
  })

  test('returns null for unset dates', ({ assert }) => {
    const row = makeRow()
    row.readAt = null
    row.seenAt = null
    const item = serializeItem(row, null)
    assert.isNull(item.readAt)
    assert.isNull(item.seenAt)
  })
})

test.group('interpolate', () => {
  test('replaces known placeholders', ({ assert }) => {
    assert.equal(interpolate('Fatura {number} paga', { number: 7 }), 'Fatura 7 paga')
  })

  test('leaves placeholders without a value intact', ({ assert }) => {
    assert.equal(interpolate('Olá {x}', {}), 'Olá {x}')
    assert.equal(interpolate('{toString}', {}), '{toString}')
  })
})

test.group('InboxCounts fixture', () => {
  test('matches the InboxCounts shape', ({ assert }) => {
    const counts: InboxCounts = fixture('inbox_counts.json')
    assert.deepEqual(Object.keys(counts).sort(), ['at', 'latest', 'unread', 'unseen', 'visible'])
    assert.isNumber(counts.at)
    assert.isString(counts.latest)
    assert.isNumber(counts.visible)
    assert.isNumber(counts.unread)
    assert.isNumber(counts.unseen)
  })
})

/** A real ICU translator (`@adonisjs/i18n`) in `locale`, with `messages` for it. */
async function icuTranslator(locale: string, messages: Record<string, string>) {
  const app = new AppFactory().create(new URL('../', import.meta.url))
  const config = await defineI18nConfig({
    formatter: formatters.icu(),
    loaders: [() => ({ load: async () => ({ [locale]: messages }) })],
  }).resolver(app as never)
  const manager = new I18nManager(new Emitter(app as never) as never, config)
  await manager.loadTranslations()
  return manager.locale(locale)
}

const PT = {
  'inbox.actors_one': '{name}',
  'inbox.actors_two': '{name} e {other}',
  'inbox.actors_many': '{name} e {count, plural, one {# outro} other {# outros}}',
}

/** A row that collapsed the deliveries of `names` (newest first), as the manager writes it. */
function collapsedRow(names: string[], title = '{actors} commented', total = names.length) {
  const row = makeRow({
    ...baseData,
    title,
    titleValues: {},
    body: '{actors} wrote',
    bodyValues: {},
    actor: { name: names[0], avatar: null },
  })
  row.collapsed = {
    v: 1,
    actors: names.slice(0, 5).map((name) => ({ key: `k-${name}`, name, avatar: null })),
    actorKeys: names.map((name) => `k-${name}`),
    total,
  }
  return row
}

test.group('serializeItem | collapsed actors', () => {
  // Fails if a collapsed row reports the neutral values of a plain one.
  test('a collapsed row sends its actors, actorCount and total', ({ assert }) => {
    const item = serializeItem(collapsedRow(['Maria', 'Sophie'], 'T', 3), null)
    assert.deepEqual(item.actors, [
      { name: 'Maria', avatar: null },
      { name: 'Sophie', avatar: null },
    ])
    assert.equal(item.actorCount, 2)
    assert.equal(item.total, 3)
  })

  // Fails if {actors} is not injected, or the English fallback is wrong (count = actorCount - 1).
  test('{actors} names 1, 2 and 5 actors in English without a translator', ({ assert }) => {
    const title = (names: string[]) => serializeItem(collapsedRow(names), null).title
    assert.equal(title(['Sophie']), 'Sophie commented')
    assert.equal(title(['Maria', 'Sophie']), 'Maria and Sophie commented')
    assert.equal(title(['A', 'B', 'C', 'D', 'E']), 'A and 4 others commented')
    assert.equal(title(['A', 'B', 'C']), 'A and 2 others commented')
    assert.equal(
      serializeItem(collapsedRow(['Maria', 'Sophie']), null).body,
      'Maria and Sophie wrote'
    )
  })

  // Fails if the translator's missing key is not detected (the English ICU fallback must be used).
  test('{actors} falls back to English ICU when the translator lacks the keys', async ({
    assert,
  }) => {
    const en = await icuTranslator('en', {})
    const title = (names: string[]) => serializeItem(collapsedRow(names), en).title
    assert.equal(title(['Sophie']), 'Sophie commented')
    assert.equal(title(['Maria', 'Sophie']), 'Maria and Sophie commented')
    assert.equal(title(['A', 'B', 'C', 'D', 'E']), 'A and 4 others commented')
    assert.equal(title(['A', 'B']), 'A and B commented')
  })

  // Fails if the server texts inbox.actors_* are not read from the translator.
  test('{actors} in pt through inbox.actors_one, _two and _many', async ({ assert }) => {
    const pt = await icuTranslator('pt', { ...PT, comment: '{actors} comentou' })
    const title = (names: string[]) => serializeItem(collapsedRow(names, 'comment'), pt).title
    assert.equal(title(['Sophie']), 'Sophie comentou')
    assert.equal(title(['Maria', 'Sophie']), 'Maria e Sophie comentou')
    assert.equal(title(['A', 'B', 'C', 'D', 'E']), 'A e 4 outros comentou')
  })

  // Fails if `{count}` (how many actors: `actorCount`, exact past the names kept) is not
  // passed next to `{actors}`, so a title cannot choose its form by it (a plural that
  // names one actor and leaves the many to the actors line).
  test('{count} is how many actors, for a title that pluralizes by it', async ({ assert }) => {
    const plural = '{count, plural, one {{actors} commented} other {# people commented}}'
    const title = (row: ReturnType<typeof collapsedRow>, translator: Translator = null) =>
      serializeItem(row, translator).title
    const en = await icuTranslator('en', { comment: plural })
    assert.equal(title(collapsedRow(['Sophie'], 'comment'), en), 'Sophie commented')
    assert.equal(title(collapsedRow(['A', 'B', 'C'], 'comment'), en), '3 people commented')
    // More actors than the row keeps names of: `actorTotal` counts them all.
    const many = collapsedRow(['A', 'B', 'C', 'D', 'E', 'F'], 'comment')
    many.collapsed = { ...many.collapsed!, actorTotal: 250 }
    assert.equal(title(many, en), '250 people commented')
    const pt = await icuTranslator('pt', {
      ...PT,
      comment: '{count, plural, one {Convite de {actors}} other {# convites}}',
    })
    assert.equal(title(collapsedRow(['Sophie'], 'comment'), pt), 'Convite de Sophie')
    assert.equal(title(collapsedRow(['A', 'B'], 'comment'), pt), '2 convites')
    // A plain row: its one actor.
    const plain = makeRow({ ...baseData, title: 'comment', titleValues: {} })
    assert.equal(title(plain, en), 'Ana commented')
    // The body too, and without a translator (the placeholder filled in).
    const row = collapsedRow(['A', 'B'])
    row.data = { ...row.data, body: '{count} wrote' }
    assert.equal(serializeItem(row, null).body, '2 wrote')
  })

  // Fails if the injected count overrides one the message set itself.
  test('a message that set its own count value keeps it', ({ assert }) => {
    const row = collapsedRow(['Maria', 'Sophie'], '{actors} and {count} files')
    row.data = { ...row.data, titleValues: { count: 7 } }
    assert.equal(serializeItem(row, null).title, 'Maria and Sophie and 7 files')
  })

  // Fails if the injected value overrides one the message set itself.
  test('a message that set its own actors value keeps it', ({ assert }) => {
    const row = collapsedRow(['Maria', 'Sophie'])
    row.data = { ...row.data, titleValues: { actors: 'The team' } }
    assert.equal(serializeItem(row, null).title, 'The team commented')
  })

  // Fails if a plain row loses the neutral values of Task 1, or {actors} is not its one actor.
  test('a plain row: its actor, or none', ({ assert }) => {
    const row = makeRow({ ...baseData, title: '{actors} paid', titleValues: {} })
    const item = serializeItem(row, null)
    assert.equal(item.title, 'Ana paid')
    assert.deepEqual([item.actorCount, item.total], [1, 1])
    const none = serializeItem(makeRow({ ...baseData, actor: null }), null)
    assert.deepEqual([none.actors, none.actorCount, none.total], [[], 0, 1])
  })

  // Fails if the `{actors}` text is computed for an item whose title and
  // body (as written, or as translated) never use it.
  test('no {actors} placeholder: the actors keys are never looked up', async ({ assert }) => {
    const asked: string[] = []
    const spy = (translator: NonNullable<Translator>): NonNullable<Translator> =>
      new Proxy(translator, {
        get(target, prop, receiver) {
          const value = Reflect.get(target, prop, receiver)
          if (typeof value !== 'function') return value
          return (...args: unknown[]) => {
            if (prop !== 'resolveIdentifier') asked.push(String(args[0]))
            return value.apply(target, args)
          }
        },
      })
    const actorsAsked = () => asked.filter((k) => k.startsWith('inbox.actors') || k === '{name}')

    // Literal texts without the placeholder.
    const literal = makeRow({ ...baseData, title: 'Invoice {number} paid' })
    assert.equal(
      serializeItem(literal, spy(fakeTranslator([]).translator)).title,
      'R(Invoice {number} paid)'
    )
    assert.deepEqual(actorsAsked(), [])

    // Translation keys whose messages do not use it.
    const en = await icuTranslator('en', {
      'invoice.paid': 'Invoice {number} paid',
      'invoice.by': 'By {name}',
    })
    const keyed = makeRow({ ...baseData, title: 'invoice.paid', body: 'invoice.by' })
    const item = serializeItem(keyed, spy(en))
    assert.equal(item.title, 'Invoice 42 paid')
    assert.equal(item.body, 'By Ana')
    assert.deepEqual(actorsAsked(), [])

    // A translated message that does use it still gets the names.
    const used = await icuTranslator('en', { 'comment.added': '{actors} commented' })
    assert.equal(
      serializeItem(collapsedRow(['Maria', 'Sophie'], 'comment.added'), spy(used)).title,
      'Maria and Sophie commented'
    )
  })
})

test.group('serializeItem and serializeAnnouncement | announcements on', () => {
  // Fails if a notification of an app with announcements does not say it is not one,
  // or says anything else differently.
  test('serializeItem adds announcement: false and expiresAt: null, the rest unchanged', ({
    assert,
  }) => {
    const plain = serializeItem(makeRow(), null)
    const on = serializeItem(makeRow(), null, [], { announcements: true })
    assert.notProperty(plain, 'announcement')
    assert.notProperty(plain, 'expiresAt')
    assert.deepEqual(on, { ...plain, announcement: false, expiresAt: null })
  })

  test('an announcement has its fixed fields, its state and its end', ({ assert }) => {
    const row: AnnouncementRow = {
      id: '0192f1c0-7a3b-7c1e-9d4f-3b2a1c0d9e8f',
      type: 'announcement',
      category: 'billing',
      data: { ...baseData, url: 'javascript:alert(1)', meta: { urgent: true } },
      expiresAt: new Date('2027-01-01T00:00:00.000Z'),
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      readAt: new Date('2026-12-01T10:05:00.000Z'),
      seenAt: null,
      archivedAt: null,
      snoozedUntil: null,
    }
    const tabs = [
      { key: 'urgent', category: undefined, meta: { urgent: true } },
      { key: 'other', category: 'security', meta: undefined },
    ]
    const item = serializeAnnouncement(row, null, tabs)
    const plain = serializeItem(makeRow(baseData), null)
    assert.deepEqual(item, {
      id: row.id,
      type: 'announcement',
      category: 'billing',
      group: null,
      title: plain.title,
      body: plain.body,
      icon: baseData.icon,
      image: baseData.image,
      url: null,
      actions: plain.actions,
      actor: null,
      toast: null,
      meta: { urgent: true },
      tabs: ['urgent'],
      readAt: '2026-12-01T10:05:00.000Z',
      seenAt: null,
      archivedAt: null,
      result: null,
      createdAt: '2026-12-01T10:00:00.000Z',
      snoozedUntil: null,
      muted: false,
      actors: [],
      actorCount: 0,
      total: 1,
      tag: row.id,
      announcement: true,
      expiresAt: '2027-01-01T00:00:00.000Z',
    })
    assert.isNull(serializeAnnouncement({ ...row, expiresAt: null }, null).expiresAt)
  })

  // Stage 7, Task 5. Fails if an ended snooze is sent: the announcement is
  // back in the inbox under its id (decision 8), and a client reading
  // `snoozedUntil` would hold it as snoozed (and wake it again and again).
  test('an announcement sends its snooze only while it runs', ({ assert }) => {
    const until = new Date('2027-01-01T10:00:00.000Z')
    const row: AnnouncementRow = {
      id: 'x',
      type: 'announcement',
      category: null,
      data: baseData,
      expiresAt: null,
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      readAt: null,
      seenAt: null,
      archivedAt: null,
      snoozedUntil: until,
    }
    const before = new Date(until.getTime() - 1)
    assert.equal(serializeAnnouncement(row, null, [], before).snoozedUntil, until.toISOString())
    assert.isNull(serializeAnnouncement(row, null, [], until).snoozedUntil)
    assert.isNull(serializeAnnouncement(row, null, [], new Date(until.getTime() + 1)).snoozedUntil)
  })

  test('an announcement title is translated like a notification without an actor', ({ assert }) => {
    const { translator, calls } = fakeTranslator(['announcements.welcome'])
    const row: AnnouncementRow = {
      id: 'x',
      type: 'announcement',
      category: null,
      data: { ...baseData, title: 'announcements.welcome', titleValues: { app: 'Kit' } },
      expiresAt: null,
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      readAt: null,
      seenAt: null,
      archivedAt: null,
      snoozedUntil: null,
    }
    assert.equal(serializeAnnouncement(row, translator).title, 'T(announcements.welcome)')
    // The same values as a notification without an actor.
    assert.include(calls[0][2] as object, { app: 'Kit', count: 0 })
  })
})
