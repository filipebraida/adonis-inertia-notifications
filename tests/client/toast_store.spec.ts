import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'

import { connectToastSources, createToastApi } from '../../src/client/core/toast_store.ts'
import { TOASTS_HEADER } from '../../src/wire.ts'
import { fakeBindings } from './helpers.ts'

const fixture = JSON.parse(readFileSync('tests/fixtures/toast.json', 'utf8'))

/** Manual clock and timers: `advance` fires due timers in order. */
function fakeClock() {
  let time = 0
  let next = 1
  const pending = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => time,
    setTimer: (fn: () => void, ms: number) => {
      const id = next++
      pending.set(id, { at: time + ms, fn })
      return id
    },
    clearTimer: (h: unknown) => void pending.delete(h as number),
    advance(ms: number) {
      const target = time + ms
      for (;;) {
        const due = [...pending.entries()]
          .filter(([, t]) => t.at <= target)
          .sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        pending.delete(due[0])
        time = due[1].at
        due[1].fn()
      }
      time = target
    },
  }
}

const ids = (api: ReturnType<typeof createToastApi>) =>
  api.store.getSnapshot().toasts.map((t) => t.id)

test.group('toast store', () => {
  test('flash from the server shows up in the store', ({ assert }) => {
    const api = createToastApi(fakeClock())
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    bindings.emitFlash({ notifications: { toasts: [fixture] } })
    assert.deepEqual(api.store.getSnapshot().toasts, [fixture])
  })

  test('header with accents is decoded', ({ assert }) => {
    const api = createToastApi(fakeClock())
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    const toast = { ...fixture, title: 'Ação concluída', description: 'não é útil' }
    const header = Buffer.from(JSON.stringify([toast]), 'utf8').toString('base64')
    bindings.emitHttpResponse({
      status: 200,
      headers: { [TOASTS_HEADER.toLowerCase()]: header },
      data: null,
    })
    assert.equal(api.store.getSnapshot().toasts[0].title, 'Ação concluída')
    assert.equal(api.store.getSnapshot().toasts[0].description, 'não é útil')
  })

  test('malformed payloads are ignored and warn once', ({ assert }) => {
    const api = createToastApi(fakeClock())
    const bindings = fakeBindings()
    const off = connectToastSources(api, bindings, 'notifications')
    const warn = console.warn
    const calls: unknown[] = []
    console.warn = (...a: unknown[]) => void calls.push(a)
    try {
      bindings.emitFlash({ notifications: { toasts: 'nope' } })
      bindings.emitHttpResponse({
        status: 200,
        headers: { [TOASTS_HEADER.toLowerCase()]: '%%%' },
        data: null,
      })
      bindings.emitFlash({ other: 1 })
    } finally {
      console.warn = warn
    }
    assert.lengthOf(api.store.getSnapshot().toasts, 0)
    assert.lengthOf(calls, 1)
    off()
    bindings.emitFlash({ notifications: { toasts: [fixture] } })
    assert.lengthOf(api.store.getSnapshot().toasts, 0)
  })

  test('flash payloads are normalized', ({ assert }) => {
    const api = createToastApi(fakeClock())
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    bindings.emitFlash({
      notifications: {
        toasts: [
          {
            id: 'a',
            title: 'a',
            type: 'Not a type!',
            description: 5,
            duration: -1,
            actions: [{ x: 1 }, { label: 'ok' }],
          },
          { id: 'b', title: 'b', duration: null, actions: 'no' },
        ],
      },
    })
    const [a, b] = api.store.getSnapshot().toasts
    assert.equal(a.type, 'info')
    assert.isNull(a.description)
    assert.equal(a.duration, 5000)
    assert.deepEqual(
      a.actions.map((x) => x.label),
      ['ok']
    )
    assert.isNull(b.duration)
    assert.deepEqual(b.actions, [])
  })

  test('flash payloads: omitted duration, custom types and the newer options', ({ assert }) => {
    const api = createToastApi(fakeClock())
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    bindings.emitFlash({
      notifications: {
        toasts: [
          { id: 'a', title: 'a', type: 'deployment' },
          {
            id: 'b',
            title: 'b',
            icon: 3,
            image: false,
            progress: 7,
            dismissible: 'no',
            position: 'middle',
            toaster: {},
            data: [1],
          },
          { id: 'c', title: 'c', progress: -1, data: null },
        ],
      },
    })
    const [a, b, c] = api.store.getSnapshot().toasts
    assert.equal(a.type, 'deployment')
    // The server leaves the duration out to let the client pick its default.
    assert.equal(a.duration, 5000)
    assert.deepEqual(
      { ...b, id: undefined, title: undefined },
      {
        id: undefined,
        title: undefined,
        type: 'info',
        description: null,
        duration: 5000,
        actions: [],
        icon: null,
        image: null,
        progress: 1,
        dismissible: true,
        position: null,
        toaster: null,
        data: {},
      }
    )
    assert.equal(c.progress, 0)
    assert.deepEqual(c.data, {})
  })

  test('flash payloads keep only rooted and http(s) images', ({ assert }) => {
    const api = createToastApi(fakeClock())
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    const images = [
      '/a.png',
      'https://cdn.x/a.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      '//evil.com/a.png',
    ]
    bindings.emitFlash({
      notifications: { toasts: images.map((image, i) => ({ id: `t${i}`, title: 'x', image })) },
    })
    assert.deepEqual(
      api.store.getSnapshot().toasts.map((t) => t.image),
      ['/a.png', 'https://cdn.x/a.png', null, null, null]
    )
  })

  test('show fills defaults', ({ assert }) => {
    const api = createToastApi(fakeClock())
    const id = api.show({ title: 'Oi' })
    assert.deepEqual(api.store.getSnapshot().toasts[0], {
      id,
      type: 'info',
      title: 'Oi',
      description: null,
      duration: 5000,
      actions: [],
      icon: null,
      image: null,
      progress: null,
      dismissible: true,
      position: null,
      toaster: null,
      data: {},
    })
  })

  test('duration expires, honouring pause and resume', ({ assert }) => {
    const clock = fakeClock()
    const api = createToastApi(clock)
    const id = api.show({ title: 'a', duration: 1000 })
    clock.advance(400)
    api.pause(id)
    clock.advance(5000)
    assert.deepEqual(ids(api), [id])
    api.resume(id)
    clock.advance(599)
    assert.deepEqual(ids(api), [id])
    clock.advance(1)
    assert.deepEqual(ids(api), [])
  })

  test('null duration never expires', ({ assert }) => {
    const clock = fakeClock()
    const api = createToastApi(clock)
    const id = api.show({ title: 'a', duration: null })
    clock.advance(1_000_000)
    assert.deepEqual(ids(api), [id])
  })

  test('max drops the oldest', ({ assert }) => {
    const api = createToastApi({ ...fakeClock(), max: 2 })
    api.show({ id: 'a', title: 'a' })
    api.show({ id: 'b', title: 'b' })
    api.show({ id: 'c', title: 'c' })
    assert.deepEqual(ids(api), ['b', 'c'])
  })

  test('same id replaces and restarts the timer', ({ assert }) => {
    const clock = fakeClock()
    const api = createToastApi(clock)
    api.show({ id: 'a', title: 'one', duration: 1000 })
    clock.advance(800)
    api.show({ id: 'a', title: 'two', duration: 1000 })
    clock.advance(800)
    assert.deepEqual(
      api.store.getSnapshot().toasts.map((t) => t.title),
      ['two']
    )
  })

  test('dismiss without id clears everything; typed helpers set the type', ({ assert }) => {
    const api = createToastApi(fakeClock())
    api.success('a')
    api.error('b', { duration: null })
    assert.deepEqual(
      api.store.getSnapshot().toasts.map((t) => t.type),
      ['success', 'error']
    )
    api.dismiss()
    assert.lengthOf(api.store.getSnapshot().toasts, 0)
  })

  test('snapshots are stable until state changes and notify subscribers', ({ assert }) => {
    const api = createToastApi(fakeClock())
    const a = api.store.getSnapshot()
    assert.strictEqual(api.store.getSnapshot(), a)
    let n = 0
    const off = api.store.subscribe(() => n++)
    api.info('x')
    assert.equal(n, 1)
    assert.notStrictEqual(api.store.getSnapshot(), a)
    off()
    api.info('y')
    assert.equal(n, 1)
  })

  test('getServerSnapshot is a stable empty state', ({ assert }) => {
    const a = createToastApi(fakeClock())
    const b = createToastApi(fakeClock())
    a.info('x')
    assert.strictEqual(a.store.getServerSnapshot(), b.store.getServerSnapshot())
    assert.deepEqual(a.store.getServerSnapshot(), { toasts: [] })
  })
})
