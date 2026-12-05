import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { readFileSync } from 'node:fs'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { routeUrl, setRouteUrlBuilder } from '../../src/registry.js'
import { ToastAction } from '../../src/toast/toast_action.js'

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/inbox_data.json', import.meta.url), 'utf8')
)

test.group('InboxMessage', () => {
  test('full message matches fixture', ({ assert }) => {
    const data = InboxMessage.make('Invoice {number} paid', { number: 42 })
      .body('Paid by {name}', { name: 'Ana' })
      .icon('receipt')
      .image('/img/invoice.png')
      .url('/invoices/42')
      .action(ToastAction.make('View invoice {number}', { number: 42 }).url('/invoices/42'))
      .actions([
        ToastAction.make('Archive')
          .post('/invoices/42/archive', { a: 1 })
          .external()
          .openUrlInNewTab(),
      ])
      .actor({ name: 'Ana' })
      .toast('success')
      .with({ invoiceId: 42 })
      .toData()
    assert.deepEqual(data, fixture)
  })

  test('defaults', ({ assert }) => {
    const m = InboxMessage.make('T')
    assert.deepEqual(m.toData(), {
      title: 'T',
      titleValues: {},
      body: null,
      bodyValues: {},
      icon: null,
      image: null,
      url: null,
      actions: [],
      actor: null,
      toast: null,
      meta: {},
    })
    assert.isNull(m.getType())
    assert.isNull(m.getCategory())
    assert.isNull(m.getGroup())
    assert.isNull(m.getKey())
    assert.isNull(m.getOnce())
    assert.isFalse(m.isQuiet())
    assert.isNull(m.getTransaction())
  })

  test('from() uses class name and category', ({ assert }) => {
    class InvoicePaid {
      static options = { name: 'x', category: 'billing' }
    }
    const m = InboxMessage.make('T').from(new InvoicePaid())
    assert.equal(m.getType(), 'InvoicePaid')
    assert.equal(m.getCategory(), 'billing')
  })

  test('from() prefers options.identifier', ({ assert }) => {
    class InvoicePaid {
      static options = { identifier: 'invoice-paid' }
    }
    assert.equal(InboxMessage.make('T').from(new InvoicePaid()).getType(), 'invoice-paid')
  })

  test('from() without options uses class name', ({ assert }) => {
    class Plain {}
    const m = InboxMessage.make('T').from(new Plain())
    assert.equal(m.getType(), 'Plain')
    assert.isNull(m.getCategory())
  })

  test('from() does not override type() or category()', ({ assert }) => {
    class InvoicePaid {
      static options = { category: 'billing' }
    }
    const m = InboxMessage.make('T').type('a').category('c').from(new InvoicePaid())
    assert.equal(m.getType(), 'a')
    assert.equal(m.getCategory(), 'c')
  })

  // Fails if the deprecated getUniqueKey() is still there: a message can
  // have both keys, which one value cannot say (getKey() and getOnce() do).
  test('getUniqueKey() is gone', ({ assert }) => {
    assert.notProperty(InboxMessage.prototype, 'getUniqueKey')
  })

  // Fails if key() and once() share one slot again (the last call winning).
  test('key and once are kept apart, in any order', ({ assert }) => {
    for (const m of [
      InboxMessage.make('T').once('a').key('b'),
      InboxMessage.make('T').key('b').once('a'),
    ]) {
      assert.equal(m.getKey(), 'b')
      assert.equal(m.getOnce(), 'a')
    }
    const onceOnly = InboxMessage.make('T').once('a')
    assert.isNull(onceOnly.getKey())
    assert.equal(onceOnly.getOnce(), 'a')
    const plain = InboxMessage.make('T')
    assert.isNull(plain.getKey())
    assert.isNull(plain.getOnce())
  })

  test('actor from toInboxActor()', ({ assert }) => {
    const data = InboxMessage.make('T')
      .actor({ toInboxActor: () => ({ name: 'Bia', avatar: '/a.png' }) })
      .toData()
    assert.deepEqual(data.actor, { name: 'Bia', avatar: '/a.png' })
  })

  // Fails if collapse() is missing or its default is not the reference's 60 minutes.
  test('collapse() keeps its minutes, 60 by default, none without it', ({ assert }) => {
    assert.isNull(InboxMessage.make('T').getCollapseMinutes())
    assert.equal(InboxMessage.make('T').collapse().getCollapseMinutes(), 60)
    assert.equal(InboxMessage.make('T').collapse(10).getCollapseMinutes(), 10)
    assert.throws(() => InboxMessage.make('T').collapse(0), RangeError)
    assert.throws(() => InboxMessage.make('T').collapse(Number.NaN), RangeError)
    assert.throws(() => InboxMessage.make('T').collapse(Number.POSITIVE_INFINITY), RangeError)
  })

  // Fails if collapse() has no upper bound (MySQL's TIMESTAMP ends in 2038), as snooze.
  test('collapse() takes at most 366 days', ({ assert }) => {
    const day = 24 * 60
    assert.equal(
      InboxMessage.make('T')
        .collapse(366 * day)
        .getCollapseMinutes(),
      366 * day
    )
    assert.throws(() => InboxMessage.make('T').collapse(366 * day + 1), RangeError)
  })

  // Fails if group() lets a group over the column through (the mute route
  // would then meet it), or counts UTF-16 units where the store counts characters.
  test('group() refuses more than 255 characters, as store() counts them', ({ assert }) => {
    assert.throws(
      () => InboxMessage.make('T').group('g'.repeat(256)),
      /Inbox field "group" is 256 characters long/
    )
    const emoji = '\u{1F600}'.repeat(255)
    assert.equal(InboxMessage.make('T').group(emoji).getGroup(), emoji)
  })

  // Fails if the actor's identity is lost, or leaks into the stored payload (the wire's actor).
  test('an actor has a key: its own, or name:<name>; the payload keeps name and avatar', ({
    assert,
  }) => {
    assert.isNull(InboxMessage.make('T').getActorKey())
    assert.equal(InboxMessage.make('T').actor({ name: 'Ana' }).getActorKey(), 'name:Ana')
    const keyed = InboxMessage.make('T').actor({ name: 'Ana', key: 'user:1' })
    assert.equal(keyed.getActorKey(), 'user:1')
    assert.deepEqual(keyed.toData().actor, { name: 'Ana', avatar: null })
    const model = InboxMessage.make('T').actor({
      toInboxActor: () => ({ name: 'Bia', avatar: '/a.png', key: '7' }),
    })
    assert.equal(model.getActorKey(), '7')
  })

  test('group, quiet, transaction', ({ assert }) => {
    const trx = {} as any
    const m = InboxMessage.make('T').group('g').quiet().useTransaction(trx)
    assert.equal(m.getGroup(), 'g')
    assert.isTrue(m.isQuiet())
    assert.strictEqual(m.getTransaction(), trx)
  })

  // Fails if mention() does not record the flag, or ignores `false`.
  test('mention() marks the message, mention(false) clears it', ({ assert }) => {
    assert.isFalse(InboxMessage.make('T').isMention())
    assert.isTrue(InboxMessage.make('T').mention().isMention())
    assert.isFalse(InboxMessage.make('T').mention().mention(false).isMention())
  })

  // Fails if from() stops reading Facteur's `options.critical` (a critical
  // send would then be skipped in a muted thread).
  test('from() reads critical from the class options', ({ assert }) => {
    class Breach {
      static options = { name: 'Breach', critical: true }
    }
    class Plain {
      static options = { name: 'Plain' }
    }
    class Bare {}
    assert.isTrue(InboxMessage.make('T').from(new Breach()).isCritical())
    assert.isFalse(InboxMessage.make('T').from(new Plain()).isCritical())
    assert.isFalse(InboxMessage.make('T').from(new Bare()).isCritical())
    assert.isFalse(InboxMessage.make('T').isCritical())
  })

  test('toData serializes values like JSON (DateTime to ISO)', ({ assert }) => {
    const data = InboxMessage.make('Vence {date}', {
      date: DateTime.fromISO('2026-12-01T10:00:00Z', { zone: 'utc' }),
    }).toData()
    assert.equal(data.titleValues.date, '2026-12-01T10:00:00.000Z')
  })

  test('toData drops functions instead of throwing', ({ assert }) => {
    const data = InboxMessage.make('T')
      .with({ fn: () => 1, n: 1 })
      .toData()
    assert.deepEqual(data.meta, { n: 1 })
  })
})

test.group('InboxMessage | toRoute without an app', () => {
  test('toRoute says why it cannot resolve a name before the app boots', ({ assert }) => {
    setRouteUrlBuilder(null)
    assert.throws(() => InboxMessage.make('x').toRoute('invoices.show', { id: 1 }), /toRoute/)
    assert.throws(() => ToastAction.make('x').toRoute('invoices.show', { id: 1 }), /toRoute/)
    // Fails if the message does not name the exported helper too.
    assert.throws(() => routeUrl('invoices.show', { id: 1 }), /routeUrl\(\)/)
  })
})

// Task 8 of Stage 6 (REF InboxMessage.php:378-389, 560-563).
test.group('InboxMessage | unlessReadWithin', () => {
  // Fails if a waiting channel is not answered with its minutes, or another channel is.
  test('getReadDelay answers the minutes of a waiting channel, null for the others', ({
    assert,
  }) => {
    const m = InboxMessage.make('T').unlessReadWithin(30, ['mail', 'push'])
    assert.equal(m.getReadDelay('mail'), 30)
    assert.equal(m.getReadDelay('push'), 30)
    assert.isNull(m.getReadDelay('sms'))
    assert.deepEqual(m.getWaitingChannels(), ['mail', 'push'])
    assert.isNull(InboxMessage.make('T').getReadDelay('mail'))
    assert.deepEqual(InboxMessage.make('T').getWaitingChannels(), [])
  })

  // Fails if a second call adds to the first instead of replacing it.
  test('a second call replaces the first', ({ assert }) => {
    const m = InboxMessage.make('T').unlessReadWithin(30, ['mail']).unlessReadWithin(5, ['push'])
    assert.isNull(m.getReadDelay('mail'))
    assert.equal(m.getReadDelay('push'), 5)
  })

  // Fails if the bounds (1 to 10 080 minutes, whole) are not checked here, at build time.
  test('minutes: a whole number from 1 to 10 080 (a week)', ({ assert }) => {
    assert.equal(InboxMessage.make('T').unlessReadWithin(1, ['mail']).getReadDelay('mail'), 1)
    assert.equal(
      InboxMessage.make('T').unlessReadWithin(10_080, ['mail']).getReadDelay('mail'),
      10_080
    )
    for (const minutes of [0, -1, 10_081, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(
        () => InboxMessage.make('T').unlessReadWithin(minutes, ['mail']),
        /E_INBOX_INVALID_MESSAGE|unlessReadWithin/,
        String(minutes)
      )
    }
  })

  // Fails if the inbox can wait (it stores at once), or a bad channel list passes.
  test('the inbox cannot wait; the channels are a non-empty list of names', ({ assert }) => {
    try {
      InboxMessage.make('T').unlessReadWithin(30, ['mail', 'inbox'])
      assert.fail('inbox accepted')
    } catch (error: any) {
      assert.equal(error.code, 'E_INBOX_INVALID_MESSAGE')
      assert.match(error.message, /inbox/)
    }
    for (const channels of [[], [''], [1], 'mail', null] as any[]) {
      assert.throws(
        () => InboxMessage.make('T').unlessReadWithin(30, channels),
        /unlessReadWithin/,
        JSON.stringify(channels)
      )
    }
  })
})
