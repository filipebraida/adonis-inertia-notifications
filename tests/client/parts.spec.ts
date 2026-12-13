import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../src/client/core/init.ts'
import type { NotificationsPart, PartName } from '../../src/client/core/parts.ts'
import { toasts as toastsPart } from '../../src/client/parts/toasts.ts'
import { allParts } from '../../src/client/parts/all.ts'
import { inbox } from '../../src/client/parts/inbox.ts'
import { usePart } from '../../src/client/core/part_lookup.ts'
import { inertInbox } from '../../src/client/core/inert/inbox.ts'
import { fakeBindings } from './helpers.ts'

const NO_PARTS =
  '[adonis-inertia-notifications] initNotifications() needs its parts since 0.6: see the migration guide (docs/migration.md)'

/** A part that writes `label` to the log when it starts and `-label` when it stops. */
function fakePart(
  name: PartName,
  requires: PartName[],
  log: string[],
  label: string = name
): NotificationsPart & { setups: number } {
  const part = {
    name,
    requires,
    setups: 0,
    setup() {
      part.setups++
      log.push(label)
      return { destroy: () => void log.push(`-${label}`) }
    },
  }
  return part
}

function captureWarnings() {
  const warnings: unknown[][] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => warnings.push(args)
  return { warnings, restore: () => (console.warn = original) }
}

test.group('parts registry', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('an init without parts points to the migration guide', ({ assert }) => {
    // @ts-expect-error the 0.5 call, with no parts
    assert.throws(() => initNotifications(fakeBindings(), {}), NO_PARTS)
    // @ts-expect-error the 0.5 call, with no options at all
    assert.throws(() => initNotifications(fakeBindings()), NO_PARTS)
    assert.isNull(getNotificationsClient())
  })

  test('a part whose dependency is missing says which part to add and from where', ({ assert }) => {
    const log: string[] = []
    assert.throws(
      () =>
        initNotifications(fakeBindings(), {
          parts: [fakePart('arrivalToasts', ['toasts'], log)],
        }),
      `[adonis-inertia-notifications] the "arrivalToasts" part needs "toasts": add toasts() from 'adonis-inertia-notifications/client/toasts'`
    )
    assert.deepEqual(log, [])
    assert.isNull(getNotificationsClient())
  })

  test('the parts start in dependency order, whatever their order in the array', ({ assert }) => {
    const log: string[] = []
    initNotifications(fakeBindings(), {
      parts: [fakePart('arrivalToasts', ['toasts'], log, 'arrival'), fakePart('toasts', [], log)],
    }).destroy()
    initNotifications(fakeBindings(), {
      parts: [fakePart('toasts', [], log), fakePart('arrivalToasts', ['toasts'], log, 'arrival')],
    })
    assert.deepEqual(log.slice(0, 2), ['toasts', 'arrival'])
    assert.deepEqual(log.slice(4), ['toasts', 'arrival'])
  })

  test('use() registers a part once', ({ assert }) => {
    const log: string[] = []
    const client = initNotifications(fakeBindings(), { parts: [fakePart('toasts', [], log)] })
    const arrival = fakePart('arrivalToasts', ['toasts'], log)
    assert.isFalse(client.has('arrivalToasts'))
    client.use(arrival)
    client.use(arrival)
    client.use(fakePart('arrivalToasts', ['toasts'], log, 'other'))
    assert.equal(arrival.setups, 1)
    assert.isTrue(client.has('arrivalToasts'))
    assert.deepEqual(log, ['toasts', 'arrivalToasts'])
  })

  test('use() checks the dependencies too', ({ assert }) => {
    const log: string[] = []
    const client = initNotifications(fakeBindings(), { parts: [fakePart('counts', [], log)] })
    assert.throws(
      () => client.use(fakePart('inbox', ['counts', 'item'], log)),
      `[adonis-inertia-notifications] the "inbox" part needs "item": add item() from 'adonis-inertia-notifications/client/item'`
    )
    assert.isFalse(client.has('inbox'))
  })

  test('destroy() stops the parts in the reverse order they started', ({ assert }) => {
    const log: string[] = []
    const client = initNotifications(fakeBindings(), {
      parts: [
        fakePart('inbox', ['counts', 'item'], log),
        fakePart('item', ['counts'], log),
        fakePart('counts', [], log),
      ],
    })
    client.use(fakePart('toasts', [], log))
    client.destroy()
    assert.deepEqual(log, [
      'counts',
      'item',
      'inbox',
      'toasts',
      '-toasts',
      '-inbox',
      '-item',
      '-counts',
    ])
    assert.isNull(getNotificationsClient())
  })

  test('a second init with other parts is ignored with one warning', ({ assert }) => {
    const log: string[] = []
    const client = initNotifications(fakeBindings(), { parts: [fakePart('toasts', [], log)] })
    const { warnings, restore } = captureWarnings()
    try {
      assert.strictEqual(
        initNotifications(fakeBindings(), { parts: [fakePart('toasts', [], log)] }),
        client
      )
      assert.lengthOf(warnings, 0)
      const other = { parts: [fakePart('toasts', [], log), fakePart('counts', [], log)] }
      assert.strictEqual(initNotifications(fakeBindings(), other), client)
      assert.strictEqual(initNotifications(fakeBindings(), other), client)
      assert.lengthOf(warnings, 1)
      assert.equal(
        warnings[0][0],
        '[adonis-inertia-notifications] initNotifications() already ran; ignoring the new options'
      )
    } finally {
      restore()
    }
    assert.deepEqual(log, ['toasts'])
    assert.isFalse(client.has('counts'))
  })

  test('configure() with an option of a missing part warns once', ({ assert }) => {
    const client = initNotifications(fakeBindings(), { parts: [fakePart('counts', [], [])] })
    const { warnings, restore } = captureWarnings()
    try {
      client.configure({ errorToasts: true })
      client.configure({ errorToasts: false })
      assert.deepEqual(warnings, [
        ['[adonis-inertia-notifications] configure(): "errorToasts" needs the "toasts" part'],
      ])
    } finally {
      restore()
    }
  })

  test('configure() hands each option to the part that owns it', ({ assert }) => {
    const seen: object[] = []
    const toasts: NotificationsPart = {
      name: 'toasts',
      requires: [],
      setup: () => ({ configure: (o) => void seen.push(o), destroy() {} }),
    }
    const client = initNotifications(fakeBindings(), { parts: [toasts] })
    client.configure({ errorToasts: true, arrivalToasts: undefined })
    assert.deepEqual(seen, [{ errorToasts: true }])
  })

  test('a part reaches the parts it requires through its context', ({ assert }) => {
    const api = { tag: 'toasts' }
    let reached: unknown
    const toasts = {
      name: 'toasts',
      requires: [],
      setup: () => ({ api, destroy() {} }),
    } as unknown as NotificationsPart
    const arrival: NotificationsPart = {
      name: 'arrivalToasts',
      requires: ['toasts'],
      setup(ctx) {
        reached = ctx.has('toasts') && ctx.get('toasts')
        assert.isFalse(ctx.has('inbox'))
        assert.throws(() => ctx.get('inbox'), /"inbox" part/)
        return { destroy() {} }
      },
    }
    const client = initNotifications(fakeBindings(), { parts: [arrival, toasts] })
    assert.strictEqual(reached, api)
    assert.strictEqual(client.toast as unknown, api)
    assert.isUndefined(client.inbox)
  })

  test('parts that need each other are refused', ({ assert }) => {
    assert.throws(
      () =>
        initNotifications(fakeBindings(), {
          parts: [fakePart('counts', ['item'], []), fakePart('item', ['counts'], [])],
        }),
      /need each other/
    )
  })

  test('a part that fails to start stops the ones started before it', ({ assert }) => {
    const log: string[] = []
    const failing: NotificationsPart = {
      name: 'arrivalToasts',
      requires: ['toasts'],
      setup() {
        throw new Error('boom')
      },
    }
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [failing, fakePart('toasts', [], log)] }),
      'boom'
    )
    assert.deepEqual(log, ['toasts', '-toasts'])
    assert.isNull(getNotificationsClient())
  })

  test('the missing part named in the message comes from its own entry, hyphenated', ({
    assert,
  }) => {
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [fakePart('counts', ['crossTab'], [])] }),
      `[adonis-inertia-notifications] the "counts" part needs "crossTab": add crossTab() from 'adonis-inertia-notifications/client/cross-tab'`
    )
    assert.throws(
      () =>
        initNotifications(fakeBindings(), { parts: [fakePart('alerts', ['arrivalToasts'], [])] }),
      `[adonis-inertia-notifications] the "alerts" part needs "arrivalToasts": add arrivalToasts() from 'adonis-inertia-notifications/client/arrival-toasts'`
    )
  })

  test('after configure(), a repeated init with the configured values stays silent', ({
    assert,
  }) => {
    const client = initNotifications(fakeBindings(), { parts: [toastsPart()] })
    client.configure({ errorToasts: true })
    const { warnings, restore } = captureWarnings()
    try {
      const again = initNotifications(fakeBindings(), {
        parts: [toastsPart({ errorToasts: true })],
      })
      assert.strictEqual(again, client)
      assert.lengthOf(warnings, 0)
    } finally {
      restore()
    }
  })
})

test.group('allParts() and the lists read from the client', (group) => {
  let warnings: string[] = []
  let original: typeof console.warn
  group.each.setup(() => {
    warnings = []
    original = console.warn
    console.warn = (message: string) => warnings.push(message)
    return () => {
      console.warn = original
      getNotificationsClient()?.destroy()
    }
  })

  test('reading client.inbox warns once that 0.10 leaves the part out', ({ assert }) => {
    const client = initNotifications(fakeBindings(), { parts: allParts() })
    assert.isDefined(client.inbox)
    assert.isDefined(client.inbox)
    assert.deepEqual(warnings, [
      `[adonis-inertia-notifications] client.inbox: from 0.10, allParts() leaves the "inbox" part out, and the components start it when they need it. To keep reading client.inbox here, add inbox() from 'adonis-inertia-notifications/client/inbox' to parts.`,
    ])
  })

  test('client.preferences warns the same way', ({ assert }) => {
    const client = initNotifications(fakeBindings(), { parts: allParts() })
    assert.isDefined(client.preferences)
    assert.lengthOf(warnings, 1)
    assert.include(warnings[0], 'add preferences() from')
  })

  test('no warning once a component reads the part', ({ assert }) => {
    const client = initNotifications(fakeBindings(), { parts: allParts() })
    usePart('inbox', null, 'NotificationList', inertInbox)
    assert.isDefined(client.inbox)
    assert.deepEqual(warnings, [])
  })

  test('no warning when the app lists the part itself, before or after allParts()', ({
    assert,
  }) => {
    for (const parts of [
      [...allParts(), inbox()],
      [inbox(), ...allParts()],
    ]) {
      const client = initNotifications(fakeBindings(), { parts })
      assert.isDefined(client.inbox)
      client.destroy()
    }
    assert.deepEqual(warnings, [])
  })

  test('a repeated init with the same allParts() matches', ({ assert }) => {
    const first = initNotifications(fakeBindings(), { parts: allParts() })
    const second = initNotifications(fakeBindings(), { parts: allParts() })
    assert.strictEqual(second, first)
    assert.deepEqual(warnings, [])
  })
})
