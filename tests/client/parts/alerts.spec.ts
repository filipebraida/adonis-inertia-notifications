import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { alerts } from '../../../src/client/parts/alerts.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { item } from '../../../src/client/parts/item.ts'
import { fakeBindings } from '../helpers.ts'
import { counts as countsOf, prop } from '../inbox_setup.ts'
import { boot, captureWarnings, routedBindings } from './boot.ts'

test.group('alerts part', (group) => {
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
    for (const old of document.head.querySelectorAll('title')) old.remove()
  })

  test('needs counts and item', ({ assert }) => {
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [counts(), alerts()] }),
      /the "alerts" part needs "item"/
    )
  })

  test('turn on at init, change through configure(), and leave with destroy()', ({ assert }) => {
    document.title = 'Dashboard'
    const bindings = routedBindings()
    const { client } = boot([counts(), item(), alerts({ titleCount: true })], bindings)
    bindings.emitPage({ inbox: prop({ counts: countsOf(3, 3) }) })
    assert.equal(document.title, '(3) Dashboard')
    client.configure({ alerts: { titleCount: false } })
    assert.equal(document.title, 'Dashboard')
    client.configure({ alerts: { titleCount: true } })
    assert.equal(document.title, '(3) Dashboard')
    client.destroy()
    assert.equal(document.title, 'Dashboard')
  })

  test('configure() turns them on in a part made without options', ({ assert }) => {
    document.title = 'Dashboard'
    const bindings = routedBindings()
    const { client } = boot([counts(), item(), alerts()], bindings)
    bindings.emitPage({ inbox: prop({ counts: countsOf(2, 2) }) })
    client.configure({ alerts: { titleCount: true } })
    assert.equal(document.title, '(2) Dashboard')
  })

  test('without the part, configure({ alerts }) warns once and changes nothing', ({ assert }) => {
    document.title = 'Dashboard'
    const bindings = routedBindings()
    const { client } = boot([counts(), item()], bindings)
    bindings.emitPage({ inbox: prop({ counts: countsOf(2, 2) }) })
    const { warnings, restore } = captureWarnings()
    try {
      client.configure({ alerts: { titleCount: true } })
      client.configure({ alerts: { titleCount: true } })
    } finally {
      restore()
    }
    assert.deepEqual(warnings, [
      ['[adonis-inertia-notifications] configure(): "alerts" needs the "alerts" part'],
    ])
    assert.equal(document.title, 'Dashboard')
  })

  test('an invalid soundInterval throws at init and leaves nothing attached', ({ assert }) => {
    const bindings = routedBindings()
    assert.throws(
      () => boot([counts(), item(), alerts({ soundInterval: -5 })], bindings),
      RangeError
    )
    assert.equal(bindings.listenerCount(), 0)
    assert.isNull(getNotificationsClient())
  })
})
