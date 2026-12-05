import { test } from '@japa/runner'

import { createAnnouncer } from '../../../src/client/ui/announcer.ts'

test.group('createAnnouncer', () => {
  test('the first text is only remembered; a change is announced; a repeat is not', ({
    assert,
  }) => {
    const announcer = createAnnouncer()
    assert.isNull(announcer.next('Paused'))
    assert.isNull(announcer.next('Paused'))
    assert.equal(announcer.next('Resumed'), 'Resumed')
    assert.isNull(announcer.next('Resumed'))
    assert.equal(announcer.next('Paused'), 'Paused')
  })

  test('null is nothing to say and is not remembered', ({ assert }) => {
    const announcer = createAnnouncer()
    assert.isNull(announcer.next(null))
    assert.isNull(announcer.next('On'))
    assert.isNull(announcer.next(null))
    assert.isNull(announcer.next('On'))
    assert.equal(announcer.next('Off'), 'Off')
  })

  test('each announcer keeps its own memory', ({ assert }) => {
    const a = createAnnouncer()
    const b = createAnnouncer()
    a.next('x')
    assert.isNull(b.next('y'))
    assert.equal(a.next('y'), 'y')
  })
})
