import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'

import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import { interpolate, serializeItem, type Translator } from '../../src/inbox/serializer.js'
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
    assert.deepEqual(calls[0], ['formatMessage', 'invoices.paid', { number: 42 }])
  })

  test('uses formatRawMessage when the title is not a key', ({ assert }) => {
    const { translator, calls } = fakeTranslator([])
    const item = serializeItem(makeRow(), translator)
    assert.equal(item.title, 'R(Invoice {number} paid)')
    assert.deepEqual(calls[0], ['formatRawMessage', 'Invoice {number} paid', { number: 42 }])
  })

  test('translates the body with the same rule', ({ assert }) => {
    const { translator, calls } = fakeTranslator(['invoices.body'])
    const item = serializeItem(makeRow({ ...baseData, body: 'invoices.body' }), translator)
    assert.equal(item.body, 'T(invoices.body)')
    assert.deepEqual(calls[1], ['formatMessage', 'invoices.body', { name: 'Ana' }])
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
    assert.deepEqual(Object.keys(counts).sort(), ['at', 'unread', 'unseen'])
    assert.isNumber(counts.at)
    assert.isNumber(counts.unread)
    assert.isNumber(counts.unseen)
  })
})
