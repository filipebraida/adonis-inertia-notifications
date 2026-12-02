// Adapted from inertiaui/notifications (js/toastStore.test.ts, js/flash.test.ts), MIT, © Protone Media B.V.
import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'

import {
  attachToaster,
  connectToastSources,
  createToastApi,
  defaultDuration,
  toastPriority,
  type ToastApiOptions,
  type ToastContent,
} from '../../src/client/core/toast_store.ts'
import { Toast } from '../../src/toast/toast.ts'
import { TOASTS_HEADER } from '../../src/wire.ts'
import { fakeBindings, fakeClock } from './helpers.ts'

const fixture = JSON.parse(readFileSync('tests/fixtures/toast.json', 'utf8'))

type Api = ReturnType<typeof createToastApi>

function setup(settings: ToastApiOptions['settings'] = {}) {
  const clock = fakeClock()
  const api = createToastApi({ ...clock, settings })
  return { clock, api }
}

/** Titles of the toasts on screen that are not closing. */
const open = (api: Api) =>
  api.store
    .getSnapshot()
    .toasts.filter((t) => t.state !== 'closing')
    .map((t) => t.title)
const find = (api: Api, title: string) =>
  api.store.getSnapshot().toasts.find((t) => t.title === title)!

const header = (toasts: unknown[]) => Buffer.from(JSON.stringify(toasts), 'utf8').toString('base64')

test.group('toast store: timers', () => {
  test('closes after its duration, stays rendered for the exit animation, then leaves', ({
    assert,
  }) => {
    const { clock, api } = setup({ defaultDuration: 1000, removeDelay: 200 })
    api.show('Timed')
    api.show('Persistent', { duration: null })

    clock.advance(999)
    assert.deepEqual(open(api), ['Timed', 'Persistent'])
    clock.advance(1)
    assert.deepEqual(open(api), ['Persistent'])
    assert.equal(find(api, 'Timed').state, 'closing')

    clock.advance(200)
    assert.deepEqual(
      api.store.getSnapshot().toasts.map((t) => t.title),
      ['Persistent']
    )
    clock.advance(60_000)
    assert.deepEqual(open(api), ['Persistent'])
  })

  test('resumes each toast with the time it had left, but at least a second', ({ assert }) => {
    const { clock, api } = setup()
    api.show('Early', { duration: 3000 })
    api.show('Almost gone', { duration: 2000 })
    clock.advance(1800)

    api.pause()
    api.show('Added while paused', { duration: 500 })
    clock.advance(10_000)
    assert.deepEqual(open(api), ['Early', 'Almost gone', 'Added while paused'])

    api.resume()
    // "Almost gone" had 200 ms left and gets a full second; the new one keeps its shorter duration.
    clock.advance(500)
    assert.deepEqual(open(api), ['Early', 'Almost gone'])
    clock.advance(500)
    assert.deepEqual(open(api), ['Early'])
    clock.advance(199)
    assert.deepEqual(open(api), ['Early'])
    clock.advance(1)
    assert.deepEqual(open(api), [])
  })

  test('keeps timers stopped until every pause reason is resumed, for all toasts or one', ({
    assert,
  }) => {
    const { clock, api } = setup({ defaultDuration: 1000 })
    const saved = api.show('Saved')
    api.show('Other')

    api.pause(undefined, 'hover')
    api.pause(undefined, 'hidden')
    api.resume(undefined, 'hover')
    api.resume(undefined, 'focus')
    clock.advance(5000)
    assert.deepEqual(open(api), ['Saved', 'Other'])

    api.pause(saved, 'swipe')
    api.resume(undefined, 'hidden')
    clock.advance(1000)
    assert.deepEqual(open(api), ['Saved'])

    api.resume(saved, 'swipe')
    clock.advance(1000)
    assert.deepEqual(open(api), [])
  })

  test('pause(id) and resume(id) use the manual reason; timer() reports what is left', ({
    assert,
  }) => {
    const { clock, api } = setup()
    const id = api.show('a', { duration: 3000 })
    clock.advance(400)
    assert.deepEqual(api.timer(id), { duration: 3000, remaining: 2600, paused: false })
    api.pause(id)
    clock.advance(5000)
    assert.deepEqual(api.timer(id), { duration: 3000, remaining: 2600, paused: true })
    api.resume(id)
    clock.advance(2599)
    assert.deepEqual(open(api), ['a'])
    clock.advance(1)
    assert.deepEqual(open(api), [])
    assert.isNull(api.timer(id))
    assert.isNull(api.timer('missing'))
  })

  test('null duration never expires', ({ assert }) => {
    const { clock, api } = setup()
    api.show('a', { duration: null })
    clock.advance(1_000_000)
    assert.deepEqual(open(api), ['a'])
    assert.isNull(api.timer(find(api, 'a').id))
  })

  test('applies the duration scale and the auto-dismiss switch to toasts added afterwards', ({
    assert,
  }) => {
    const { api } = setup({ defaultDuration: 1000 })
    const before = api.show('Before')
    api.configure({ durationScale: 3 })
    const scaled = api.show('Scaled')
    const explicit = api.show('Explicit', { duration: 2000 })
    api.configure({ autoDismiss: false })
    const kept = api.show('Kept', { duration: 2000 })

    const durations = Object.fromEntries(
      api.store.getSnapshot().toasts.map((t) => [t.id, t.duration])
    )
    assert.deepEqual(
      [durations[before], durations[scaled], durations[explicit], durations[kept]],
      [1000, 3000, 6000, null]
    )
  })

  test('clear() removes everything at once and leaves no timer behind', ({ assert }) => {
    const { clock, api } = setup()
    const removed: string[] = []
    api.show('a', { duration: 1000, onRemove: () => removed.push('a') })
    api.show('b', { duration: null, onRemove: () => removed.push('b') })
    api.dismiss(find(api, 'a').id)
    assert.isAbove(clock.pending(), 0)
    api.clear()
    assert.deepEqual(api.store.getSnapshot().toasts, [])
    assert.equal(clock.pending(), 0)
    assert.deepEqual(removed.sort(), ['a', 'b'])
  })
})

test.group('toast store: replacing, updating and counting', () => {
  test('replaces an open toast with the same id in place, restarts its timer and reports it', ({
    assert,
  }) => {
    const reasons: string[] = []
    const { clock, api } = setup({ defaultDuration: 1000 })
    const id = api.show('Uploading', { type: 'loading', onClose: (r) => reasons.push(r) })
    api.show('Other', { duration: null })
    clock.advance(800)

    assert.equal(api.show('Uploaded', { id, type: 'success' }), id)
    const [first, second] = api.store.getSnapshot().toasts
    assert.include(first, { id, title: 'Uploaded', type: 'success', revision: 2, duration: 1000 })
    assert.equal(second.title, 'Other')
    assert.deepEqual(reasons, ['replaced'])

    clock.advance(999)
    assert.deepEqual(open(api), ['Uploaded', 'Other'])
    clock.advance(1)
    assert.deepEqual(open(api), ['Other'])
  })

  test('announces a replaced toast again only when its text changed', ({ assert }) => {
    const { api } = setup()
    api.show('Deployment finished', { id: 'deploy', type: 'success' })
    api.show('Deployment finished', {
      id: 'deploy',
      type: 'success',
      actions: [{ label: 'View', url: '/' }],
    })
    assert.equal(find(api, 'Deployment finished').revision, 1)
    assert.equal(find(api, 'Deployment finished').actions[0].label, 'View')

    api.show('Deployment finished', { id: 'deploy', type: 'success', description: 'v2.1' })
    assert.equal(find(api, 'Deployment finished').revision, 2)
  })

  test('adds a fresh toast for the id of a toast that is closing', ({ assert }) => {
    const { api } = setup()
    api.show('Uploading', { id: 'upload' })
    api.dismiss('upload')
    api.show('Uploading again', { id: 'upload' })
    const toasts = api.store.getSnapshot().toasts
    assert.lengthOf(toasts, 1)
    assert.include(toasts[0], {
      id: 'upload',
      title: 'Uploading again',
      state: 'visible',
      revision: 1,
    })
  })

  test('reports why each toast closed, then removes it', ({ assert }) => {
    const events: string[] = []
    const { clock, api } = setup({ defaultDuration: 1000, removeDelay: 100 })
    const track = (title: string) => ({
      onClose: (reason: string) => events.push(`${title} closed: ${reason}`),
      onRemove: () => events.push(`${title} removed`),
    })
    api.show('Timed', track('Timed'))
    const swiped = api.show('Swiped', { ...track('Swiped'), duration: null })
    api.show('Rest', { ...track('Rest'), duration: null })

    api.dismiss(swiped, 'swipe')
    clock.advance(1000)
    api.dismiss()
    clock.advance(100)

    assert.deepEqual(events, [
      'Swiped closed: swipe',
      'Swiped removed',
      'Timed closed: timeout',
      'Rest closed: programmatic',
      'Timed removed',
      'Rest removed',
    ])
  })

  test('removeDelay 0 removes a dismissed toast at once', ({ assert }) => {
    const { clock, api } = setup({ removeDelay: 0 })
    const id = api.show('a', { duration: null })
    api.dismiss(id, 'dismiss')
    assert.deepEqual(api.store.getSnapshot().toasts, [])
    assert.equal(clock.pending(), 0)
  })

  test('counts a toast shown again while open instead of adding it twice', ({ assert }) => {
    const { clock, api } = setup({ defaultDuration: 1000 })
    const id = api.success('Copied')
    clock.advance(900)

    assert.equal(api.success('Copied'), id)
    assert.notEqual(api.info('Copied'), id)
    assert.include(
      api.store.getSnapshot().toasts.find((t) => t.id === id),
      { count: 2, revision: 2 }
    )
    // Showing it again restarts the timer.
    clock.advance(999)
    assert.isTrue(api.store.getSnapshot().toasts.some((t) => t.id === id && t.state === 'visible'))

    // A toast with an id, actions or data, or of the loading type, is never
    // counted. A plain toast is never counted into one with an explicit id
    // either: that toast belongs to whoever owns the id, who may replace or
    // dismiss it at any moment.
    const other = setup({ limit: 10 }).api
    other.show('Same', { id: 'x' })
    other.show('Same', { id: 'x' })
    other.show('Same')
    other.show('Same')
    other.show('Same', { actions: [{ label: 'Go', url: '/' }] })
    other.show('Same', { data: { a: 1 } })
    other.loading('Same')
    other.loading('Same')
    assert.deepEqual(
      other.store.getSnapshot().toasts.map((t) => [t.id === 'x', t.count]),
      [
        [true, 1],
        [false, 2],
        [false, 1],
        [false, 1],
        [false, 1],
        [false, 1],
      ]
    )

    const unique = setup({ dedupe: false }).api
    unique.show('Copied')
    unique.show('Copied')
    assert.deepEqual(open(unique), ['Copied', 'Copied'])
  })

  test('keeps the data of each toast and updates it without announcing again', ({ assert }) => {
    const { api } = setup()
    const id = api.show('You were invited', { type: 'invite', data: { team: 'Acme' } })
    api.show('You were invited', { type: 'invite' })
    api.show('You were invited', { type: 'invite', data: { team: 'Apollo' } })
    assert.deepEqual(
      api.store.getSnapshot().toasts.map((t) => [t.data, t.count]),
      [
        [{ team: 'Acme' }, 1],
        [{}, 1],
        [{ team: 'Apollo' }, 1],
      ]
    )
    api.update(id, { data: { team: 'Atlas' } })
    assert.deepEqual(api.store.getSnapshot().toasts[0].data, { team: 'Atlas' })
    assert.equal(api.store.getSnapshot().toasts[0].revision, 1)
  })

  test('keeps the progress between 0 and 1, updating it without announcing again', ({ assert }) => {
    const { clock, api } = setup({ defaultDuration: 1000 })
    const id = api.show('Uploading', { progress: 1.5 })
    clock.advance(900)
    assert.equal(find(api, 'Uploading').progress, 1)

    api.update(id, { progress: 0.4 })
    assert.include(find(api, 'Uploading'), { progress: 0.4, revision: 1 })
    api.update(id, { progress: -1 })
    assert.equal(find(api, 'Uploading').progress, 0)

    // A progress update is not a change of content: the timer keeps running.
    clock.advance(100)
    assert.deepEqual(open(api), [])

    api.show('Uploading', { id: 'upload', progress: 0.5 })
    api.show('Uploaded', { id: 'upload', type: 'success' })
    assert.isNull(find(api, 'Uploaded').progress)
  })

  test('update changes only the given fields and restarts the timer when content changes', ({
    assert,
  }) => {
    const { clock, api } = setup({ defaultDuration: 1000 })
    const id = api.show('Uploading', { description: '1 of 3 files', icon: 'upload' })
    clock.advance(900)

    api.update(id, { icon: 'cloud' })
    assert.include(find(api, 'Uploading'), { icon: 'cloud', revision: 1 })

    api.update(id, { description: undefined, type: 'warning' })
    assert.include(find(api, 'Uploading'), {
      description: null,
      type: 'warning',
      revision: 2,
      duration: 1000,
    })

    clock.advance(999)
    assert.deepEqual(open(api), ['Uploading'])
    clock.advance(1)
    assert.deepEqual(open(api), [])

    api.update('missing', { title: 'x' })
    assert.deepEqual(open(api), [])
  })

  test('update can change the title; an update to a closing toast is ignored', ({ assert }) => {
    const { api } = setup()
    const id = api.loading('Uploading 1 of 3')
    api.update(id, { title: 'Uploading 2 of 3' })
    assert.deepEqual(open(api), ['Uploading 2 of 3'])
    api.dismiss(id)
    api.update(id, { title: 'late' })
    assert.equal(api.store.getSnapshot().toasts[0].title, 'Uploading 2 of 3')
  })

  test('image urls are vetted on show and update; icons are kept as names', ({ assert }) => {
    const { api } = setup({ limit: 10 })
    const images = [
      '/a.png',
      'https://cdn.x/a.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      '//evil.com/a.png',
      'relative.png',
    ]
    const ids = images.map((image, i) => api.show(`t${i}`, { image, icon: 'avatar' }))
    assert.deepEqual(
      api.store.getSnapshot().toasts.map((t) => t.image),
      ['/a.png', 'https://cdn.x/a.png', null, null, null, null]
    )
    assert.isTrue(api.store.getSnapshot().toasts.every((t) => t.icon === 'avatar'))

    api.update(ids[0], { description: 'Looks great!' })
    assert.equal(api.store.getSnapshot().toasts[0].image, '/a.png')
    api.update(ids[0], { image: 'javascript:alert(1)' })
    assert.isNull(api.store.getSnapshot().toasts[0].image)
  })

  test('show fills defaults', ({ assert }) => {
    const { api } = setup()
    const id = api.show('Oi')
    assert.deepEqual(api.store.getSnapshot(), {
      queued: 0,
      toasts: [
        {
          id,
          explicitId: false,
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
          politeness: null,
          count: 1,
          revision: 1,
          state: 'visible',
          pendingAction: null,
          locked: false,
        },
      ],
    })
  })

  test('typed helpers set the type; default is the neutral one', ({ assert }) => {
    const { api } = setup({ limit: 10 })
    api.default('a')
    api.info('b')
    api.success('c')
    api.warning('d')
    api.error('e')
    api.loading('f')
    assert.deepEqual(
      api.store.getSnapshot().toasts.map((t) => t.type),
      ['default', 'info', 'success', 'warning', 'error', 'loading']
    )
    api.show('g', { type: 'deployment' })
    api.show('h', { type: 'Not a type!' })
    assert.deepEqual(
      api.store
        .getSnapshot()
        .toasts.slice(-2)
        .map((t) => t.type),
      ['deployment', 'info']
    )
  })

  test('actions are normalized: every field gets its default', ({ assert }) => {
    const { api } = setup()
    api.show('a', {
      actions: [
        { label: 'Bare', url: '/x' },
        { label: 'Event', event: 'go', payload: { a: 1 }, altText: 'Also in the inbox' },
        { label: 'Odd', url: '/y', method: 'TRACE' as never, only: ['a', 3] as never },
        { label: 'Unsafe', url: 'javascript:alert(1)' },
        { label: 'Nothing to run' },
        { nope: 1 } as never,
      ],
    })
    const actions = find(api, 'a').actions
    assert.deepEqual(actions[0], {
      label: 'Bare',
      url: '/x',
      method: 'get',
      data: null,
      external: false,
      newTab: false,
      event: null,
      payload: null,
      preserveScroll: null,
      preserveState: null,
      only: null,
      keepOpen: false,
      altText: null,
      result: null,
    })
    assert.include(actions[1], { event: 'go', altText: 'Also in the inbox', url: null })
    assert.deepEqual(actions[1].payload, { a: 1 })
    assert.include(actions[2], { method: 'get', only: null })
    // An action with nothing to run (no url, event or callback) is dropped,
    // like one whose url the rule refused.
    assert.deepEqual(
      actions.map((a) => a.label),
      ['Bare', 'Event', 'Odd']
    )
  })

  test('snapshots are stable until state changes and notify subscribers once per change', ({
    assert,
  }) => {
    const { api } = setup()
    const a = api.store.getSnapshot()
    assert.strictEqual(api.store.getSnapshot(), a)
    let n = 0
    const off = api.store.subscribe(() => n++)
    const first = api.info('x')
    assert.equal(n, 1)
    assert.notStrictEqual(api.store.getSnapshot(), a)
    api.dismiss(first)
    api.dismiss('missing')
    api.dismiss(first)
    assert.equal(n, 2)
    off()
    api.info('y')
    assert.equal(n, 2)
  })

  test('getServerSnapshot is a stable empty state', ({ assert }) => {
    const a = setup().api
    const b = setup().api
    a.info('x')
    assert.strictEqual(a.store.getServerSnapshot(), b.store.getServerSnapshot())
    assert.deepEqual(a.store.getServerSnapshot(), { toasts: [], queued: 0 })
  })
})

test.group('toast store: limit and queue', () => {
  test('queues toasts beyond the limit, most important first, timers start when shown', ({
    assert,
  }) => {
    const { clock, api } = setup({ limit: 2, defaultDuration: 1000 })
    api.show('First', { duration: null })
    const second = api.show('Second', { duration: null })
    api.info('Info')
    api.error('Error', { duration: 1000 })
    api.show('Undo', { duration: 1000, action: { label: 'Undo', event: 'undo' } })

    assert.deepEqual(open(api), ['First', 'Second'])
    assert.equal(api.store.getSnapshot().queued, 3)

    // The queued info toast's timer has not started.
    clock.advance(5000)
    assert.equal(api.store.getSnapshot().queued, 3)

    api.dismiss(second)
    assert.deepEqual(open(api), ['First', 'Error'])
    api.dismiss(find(api, 'Error').id)
    assert.deepEqual(open(api), ['First', 'Undo'])
    api.dismiss(find(api, 'Undo').id)
    assert.deepEqual(open(api), ['First', 'Info'])
    assert.equal(api.store.getSnapshot().queued, 0)

    clock.advance(999)
    assert.deepEqual(open(api), ['First', 'Info'])
    clock.advance(1)
    assert.deepEqual(open(api), ['First'])
  })

  test('updates a queued toast without showing it early', ({ assert }) => {
    const { api } = setup({ limit: 1 })
    api.show('Visible', { duration: null })
    const queued = api.loading('Uploading')
    api.show('Uploaded', { id: queued, type: 'success' })
    api.update(queued, { description: '3 files' })
    assert.deepEqual(open(api), ['Visible'])
    assert.equal(api.store.getSnapshot().queued, 1)

    api.dismiss()
    // dismiss() also closes the queued one, which leaves without an exit animation.
    assert.deepEqual(open(api), [])
    assert.equal(api.store.getSnapshot().queued, 0)
  })

  test('counts limits per toaster', ({ assert }) => {
    const { api } = setup({ limit: 1 })
    api.show('Main', { duration: null })
    api.show('Sidebar', { toaster: 'sidebar', duration: null })
    api.show('Main queued', { duration: null })
    assert.deepEqual(open(api), ['Main', 'Sidebar'])
  })

  test('drop-oldest closes the least important visible toast with the overflow reason', ({
    assert,
  }) => {
    const reasons: string[] = []
    const { api } = setup({ limit: 2, overflow: 'drop-oldest' })
    api.error('Error')
    api.info('Older info', { duration: null, onClose: (r) => reasons.push(r) })
    api.info('Newer info', { duration: null })
    assert.deepEqual(open(api), ['Error', 'Newer info'])
    assert.deepEqual(reasons, ['overflow'])
  })

  test('hide moves the least important toast back to the queue with the time it had left', ({
    assert,
  }) => {
    const reasons: string[] = []
    const { clock, api } = setup({ limit: 2, overflow: 'hide' })
    api.error('Error', { duration: null })
    api.show('First', { duration: 3000, onClose: (r) => reasons.push(r) })
    clock.advance(1000)
    const second = api.show('Second', { duration: null })
    assert.deepEqual(open(api), ['Error', 'Second'])
    assert.equal(api.store.getSnapshot().queued, 1)

    const third = api.show('Third', { duration: null })
    assert.deepEqual(open(api), ['Error', 'Third'])

    // A hidden toast's timer stops.
    clock.advance(10_000)
    assert.deepEqual(reasons, [])

    // The toast that hid last shows first.
    api.dismiss(third)
    assert.deepEqual(open(api), ['Error', 'Second'])
    api.dismiss(second)
    assert.deepEqual(open(api), ['Error', 'First'])

    const first = find(api, 'First').id
    assert.deepEqual(api.timer(first), { duration: 3000, remaining: 2000, paused: false })
    clock.advance(2000)
    assert.deepEqual(reasons, ['timeout'])
  })

  test('shows the next queued toast of a toaster a toast moved away from', ({ assert }) => {
    const { clock, api } = setup({ limit: 1 })
    const id = api.show('Uploading', { duration: null })
    api.show('Saved', { duration: 1000 })
    assert.deepEqual(open(api), ['Uploading'])

    api.update(id, { toaster: 'uploads' })
    assert.deepEqual(open(api), ['Uploading', 'Saved'])
    clock.advance(1000)
    assert.deepEqual(open(api), ['Uploading'])
  })

  test('a visible toast moved to a full toaster meets its overflow like a new one', ({
    assert,
  }) => {
    const drop = setup({ limit: 1, overflow: 'drop-oldest' }).api
    const dropping = drop.show('Uploading', { duration: null })
    drop.show('Sidebar', { toaster: 'sidebar', duration: null })
    drop.update(dropping, { toaster: 'sidebar' })
    assert.deepEqual(open(drop), ['Uploading'])

    const queue = setup({ limit: 1 }).api
    const waiting = queue.show('Uploading', { duration: 5000 })
    queue.show('Saved', { duration: null })
    queue.show('Sidebar', { toaster: 'sidebar', duration: null })
    queue.update(waiting, { toaster: 'sidebar' })
    assert.deepEqual(open(queue), ['Saved', 'Sidebar'])
    assert.isTrue(queue.timer(waiting)!.paused)
  })

  test('raising the limit shows queued toasts; maxToasts-style max is the limit', ({ assert }) => {
    const { api } = setup({ limit: 1 })
    api.show('First', { duration: null })
    api.show('Second', { duration: null })
    api.configure({ limit: 2 })
    assert.deepEqual(open(api), ['First', 'Second'])

    const legacy = createToastApi({ ...fakeClock(), max: 1 })
    legacy.show('a', { duration: null })
    legacy.show('b', { duration: null })
    assert.deepEqual(open(legacy), ['a'])
    assert.equal(legacy.store.getSnapshot().queued, 1)
  })
})

test.group('toast store: default duration and priority', () => {
  const content = (type: string, title: string, description?: string): ToastContent => ({
    type,
    title,
    description: description ?? null,
    actions: [],
  })
  const action = (extra: Record<string, unknown> = {}) =>
    ({ label: 'Undo', altText: null, ...extra }) as unknown as ToastContent['actions'][number]

  test('grows with the length of the toast, between 5 and 12 seconds', ({ assert }) => {
    assert.equal(defaultDuration(content('success', 'Saved')), 5000)
    // 2000 + 60 × (30 + 50) characters
    assert.equal(defaultDuration(content('info', 'a'.repeat(30), 'b'.repeat(50))), 6800)
    assert.equal(defaultDuration(content('default', 'a'.repeat(400))), 12_000)
  })

  test('warnings get at least 8 s; errors, loading and toasts with actions stay open', ({
    assert,
  }) => {
    assert.equal(defaultDuration(content('warning', 'Storage almost full')), 8000)
    assert.equal(defaultDuration(content('warning', 'a'.repeat(150))), 11_000)
    assert.isNull(defaultDuration(content('error', 'Payment failed')))
    assert.equal(
      defaultDuration(content('error', 'Payment failed'), { persistentErrors: false }),
      5000
    )
    assert.isNull(defaultDuration(content('error', 'Payment failed'), { defaultDuration: 4000 }))
    assert.isNull(defaultDuration(content('loading', 'Uploading'), { defaultDuration: 4000 }))
    assert.isNull(
      defaultDuration(
        { ...content('success', 'Archived'), actions: [action()] },
        { defaultDuration: 4000 }
      )
    )
    assert.equal(defaultDuration(content('success', 'Saved'), { defaultDuration: 4000 }), 4000)

    // An action that tells where else to do the same does not keep the toast
    // open, but one without among them does.
    const view = action({ label: 'View', altText: 'Also in your notifications.' })
    assert.equal(
      defaultDuration(
        { ...content('info', 'Sam mentioned you'), actions: [view] },
        { defaultDuration: 4000 }
      ),
      4000
    )
    assert.isNull(
      defaultDuration(
        { ...content('info', 'Sam mentioned you'), actions: [view, action()] },
        { defaultDuration: 4000 }
      )
    )
    assert.isNull(defaultDuration({ ...content('error', 'Deploy failed'), actions: [view] }))
    assert.equal(
      defaultDuration(content('error', 'Payment failed'), { defaultDuration: () => 7000 }),
      7000
    )
  })

  test('a defaultDuration function returning an unusable value falls back to the rule', ({
    assert,
  }) => {
    for (const value of [undefined, Number.NaN, -1, Number.POSITIVE_INFINITY, '3000']) {
      const fn = () => value as unknown as number
      assert.equal(defaultDuration(content('success', 'Saved'), { defaultDuration: fn }), 5000)
      assert.isNull(defaultDuration(content('error', 'Failed'), { defaultDuration: fn }))
    }
    assert.isNull(defaultDuration(content('success', 'Saved'), { defaultDuration: () => null }))
    assert.equal(defaultDuration(content('success', 'Saved'), { defaultDuration: () => 0 }), 0)
    const { api } = setup({ defaultDuration: () => Number.NaN })
    api.success('Saved')
    assert.equal(api.store.getSnapshot().toasts[0].duration, 5000)
  })

  test('the store applies the rule: actions keep a toast open unless all have altText', ({
    assert,
  }) => {
    const { api } = setup()
    api.success('Kept', { actions: [{ label: 'Undo', url: '/undo', method: 'post' }] })
    api.success('Timed', { actions: [{ label: 'View', url: '/v', altText: 'In the inbox' }] })
    api.success('Explicit', { duration: 3000, actions: [{ label: 'Undo', url: '/u' }] })
    api.error('Error')
    assert.deepEqual(
      api.store.getSnapshot().toasts.map((t) => t.duration),
      [null, 5000, 3000, null]
    )
    const loose = setup({ persistentErrors: false }).api
    loose.error('Error')
    assert.equal(loose.store.getSnapshot().toasts[0].duration, 5000)
  })

  test('ranks errors, then warnings, then the rest, with actions before none', ({ assert }) => {
    const act = [action()]
    const ranked = [
      { type: 'info', actions: [] },
      { type: 'error', actions: [] },
      { type: 'warning', actions: act },
      { type: 'success', actions: act },
      { type: 'error', actions: act },
      { type: 'warning', actions: [] },
    ]
    assert.deepEqual(
      [...ranked].sort((a, b) => toastPriority(a) - toastPriority(b)),
      [
        { type: 'error', actions: act },
        { type: 'error', actions: [] },
        { type: 'warning', actions: act },
        { type: 'warning', actions: [] },
        { type: 'success', actions: act },
        { type: 'info', actions: [] },
      ]
    )
  })
})

test.group('toast store: server sources', () => {
  test('flash from the server shows up in the store', ({ assert }) => {
    const { api } = setup()
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    bindings.emitFlash({ notifications: { toasts: [fixture] } })
    const [toast] = api.store.getSnapshot().toasts
    assert.deepEqual(
      {
        id: toast.id,
        explicitId: toast.explicitId,
        type: toast.type,
        title: toast.title,
        description: toast.description,
        duration: toast.duration,
        actions: toast.actions,
        icon: toast.icon,
        image: toast.image,
        progress: toast.progress,
        dismissible: toast.dismissible,
        position: toast.position,
        toaster: toast.toaster,
        data: toast.data,
      },
      fixture
    )
  })

  test('the same toast from flash and header is shown once, by id', ({ assert }) => {
    const { api } = setup()
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    bindings.emitFlash({ notifications: { toasts: [fixture] } })
    bindings.emitHttpResponse({
      status: 200,
      headers: { [TOASTS_HEADER.toLowerCase()]: header([fixture]) },
      data: null,
    })
    assert.lengthOf(api.store.getSnapshot().toasts, 1)
    assert.equal(api.store.getSnapshot().toasts[0].revision, 1)
  })

  test('identical server toasts without an explicit id are counted (×2)', ({ assert }) => {
    const { api } = setup()
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    const saved = (id: string) => ({
      id,
      explicitId: false,
      type: 'success',
      title: 'Saved',
      actions: [{ label: 'View', url: '/items/1' }],
    })
    bindings.emitFlash({ notifications: { toasts: [saved('d1')] } })
    bindings.emitFlash({ notifications: { toasts: [saved('d2')] } })
    const toasts = api.store.getSnapshot().toasts
    assert.lengthOf(toasts, 1)
    assert.include(toasts[0], { id: 'd1', count: 2, explicitId: false })
    // The server leaves `data` out when empty; the client still renders `{}`.
    assert.deepEqual(toasts[0].data, {})

    // Different actions are another toast.
    bindings.emitFlash({
      notifications: {
        toasts: [{ ...saved('d3'), actions: [{ label: 'View', url: '/items/2' }] }],
      },
    })
    assert.lengthOf(api.store.getSnapshot().toasts, 2)
  })

  test('two identical toasts the server queued in one request show once, counted (×2)', ({
    assert,
  }) => {
    const { api } = setup()
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    // As ctx.toast emits them: a generated delivery id each, and an empty `data`.
    const saved = () => Toast.success('Saved').serialize()
    bindings.emitFlash({ notifications: { toasts: [saved(), saved()] } })
    const toasts = api.store.getSnapshot().toasts
    assert.lengthOf(toasts, 1)
    assert.equal(toasts[0].count, 2)

    // Data that is really there still keeps a toast apart.
    bindings.emitFlash({
      notifications: { toasts: [Toast.success('Saved').with({ team: 'Acme' }).serialize()] },
    })
    assert.lengthOf(api.store.getSnapshot().toasts, 2)
  })

  test('a server toast is not counted into an open toast with an explicit id', ({ assert }) => {
    const { api } = setup()
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    api.success('Saved', { id: 'mine' })
    bindings.emitFlash({
      notifications: { toasts: [{ id: 'd1', explicitId: false, type: 'success', title: 'Saved' }] },
    })
    assert.deepEqual(
      api.store.getSnapshot().toasts.map((t) => [t.id, t.count]),
      [
        ['mine', 1],
        ['d1', 1],
      ]
    )
  })

  test('a toast the user dismissed is not shown again when the same delivery id arrives again', ({
    assert,
  }) => {
    const { clock, api } = setup({ removeDelay: 200 })
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    const toast = { id: 'd1', explicitId: false, type: 'success', title: 'Saved' }
    bindings.emitFlash({ notifications: { toasts: [toast] } })
    api.dismiss('d1', 'dismiss')
    // While it plays its exit animation, and once it is gone.
    bindings.emitFlash({ notifications: { toasts: [toast] } })
    assert.deepEqual(open(api), [])
    clock.advance(200)
    assert.lengthOf(api.store.getSnapshot().toasts, 0)
    bindings.emitHttpResponse({
      status: 200,
      headers: { [TOASTS_HEADER.toLowerCase()]: header([toast]) },
      data: null,
    })
    assert.lengthOf(api.store.getSnapshot().toasts, 0)
  })

  test('one delivery arriving twice (flash and header) is one toast, not counted', ({ assert }) => {
    const { api } = setup()
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    const toast = { id: 'd1', explicitId: false, type: 'success', title: 'Saved' }
    bindings.emitFlash({ notifications: { toasts: [toast] } })
    bindings.emitHttpResponse({
      status: 200,
      headers: { [TOASTS_HEADER.toLowerCase()]: header([toast]) },
      data: null,
    })
    api.fromHeaders({ [TOASTS_HEADER]: header([toast]) })
    const toasts = api.store.getSnapshot().toasts
    assert.lengthOf(toasts, 1)
    assert.include(toasts[0], { count: 1, revision: 1 })
  })

  test('explicit ids replace in place; a payload without the flag counts as explicit', ({
    assert,
  }) => {
    const { api } = setup()
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    const upload = (progress: number, explicitId?: boolean) => ({
      id: 'upload',
      ...(explicitId === undefined ? {} : { explicitId }),
      type: 'loading',
      title: 'Uploading',
      progress,
    })
    bindings.emitFlash({ notifications: { toasts: [upload(0.2, true)] } })
    bindings.emitFlash({ notifications: { toasts: [upload(0.6, true)] } })
    bindings.emitFlash({ notifications: { toasts: [upload(0.9)] } })
    const toasts = api.store.getSnapshot().toasts
    assert.lengthOf(toasts, 1)
    assert.include(toasts[0], { id: 'upload', progress: 0.9, count: 1, explicitId: true })

    // Browser toasts: an id is explicit, none is not.
    assert.isTrue(api.store.getSnapshot().toasts[0].explicitId)
    const plain = api.info('Plain')
    assert.isFalse(api.store.getSnapshot().toasts.find((t) => t.id === plain)!.explicitId)
  })

  test('header with accents is decoded', ({ assert }) => {
    const { api } = setup()
    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    const toast = { ...fixture, title: 'Ação concluída', description: 'não é útil' }
    bindings.emitHttpResponse({
      status: 200,
      headers: { [TOASTS_HEADER.toLowerCase()]: header([toast]) },
      data: null,
    })
    assert.equal(api.store.getSnapshot().toasts[0].title, 'Ação concluída')
    assert.equal(api.store.getSnapshot().toasts[0].description, 'não é útil')
  })

  test('fromHeaders reads the toasts header of a fetch response', ({ assert }) => {
    const { api } = setup()
    api.fromHeaders(new Headers({ [TOASTS_HEADER]: header([{ id: 'f1', title: 'Copied' }]) }))
    api.fromHeaders({ 'x-notifications-toasts': header([{ id: 'f2', title: 'Pasted' }]) })
    api.fromHeaders({ [TOASTS_HEADER]: header([{ id: 'f3', title: 'Cut' }]) })
    api.fromHeaders({})
    assert.deepEqual(open(api), ['Copied', 'Pasted', 'Cut'])
  })

  test('malformed payloads are ignored and warn once', ({ assert }) => {
    const { api } = setup()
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
    const { api } = setup()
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
            actions: [{ x: 1 }, { label: 'ok', url: '/ok' }],
          },
          { id: 'b', title: 'b', duration: null, actions: 'no' },
          { id: 'c', title: 'c', type: 'deployment' },
          {
            id: 'd',
            title: 'd',
            icon: 3,
            image: false,
            progress: 7,
            dismissible: 'no',
            position: 'middle',
            toaster: {},
            data: [1],
          },
          { id: 'e', title: 'e', progress: -1, data: null },
        ],
      },
    })
    const [a, b, c, d, e] = api.store.getSnapshot().toasts
    assert.equal(a.type, 'info')
    assert.isNull(a.description)
    // Omitted or unusable durations get the client default.
    assert.equal(a.duration, null) // it has an action without altText
    assert.deepEqual(
      a.actions.map((x) => x.label),
      ['ok']
    )
    assert.isNull(b.duration)
    assert.deepEqual(b.actions, [])
    assert.equal(c.type, 'deployment')
    assert.equal(c.duration, 5000)
    assert.include(d, {
      type: 'info',
      description: null,
      duration: 5000,
      icon: null,
      image: null,
      progress: 1,
      dismissible: true,
      position: null,
      toaster: null,
    })
    assert.deepEqual(d.data, {})
    assert.equal(e.progress, 0)
    assert.deepEqual(e.data, {})
  })

  test('hand-made header actions get every field, preserve flags left unset', ({ assert }) => {
    const { api } = setup()
    api.fromHeaders({
      [TOASTS_HEADER]: header([
        { id: 'h', title: 'h', actions: [{ label: 'Undo', url: '/undo', method: 'post' }] },
      ]),
    })
    assert.deepEqual(api.store.getSnapshot().toasts[0].actions[0], {
      label: 'Undo',
      url: '/undo',
      method: 'post',
      data: null,
      external: false,
      newTab: false,
      event: null,
      payload: null,
      preserveScroll: null,
      preserveState: null,
      only: null,
      keepOpen: false,
      altText: null,
      result: null,
    })
  })

  test('flash payloads keep only rooted and http(s) images', ({ assert }) => {
    const { api } = setup()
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
})

function captureWarnings() {
  const warnings: string[] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
  return { warnings, restore: () => (console.warn = original) }
}

test.group('toast store: icons, dropped actions and toaster names', () => {
  test('icon false means no icon, from the browser and from the server', ({ assert }) => {
    const { api } = setup()
    const id = api.show('No icon', { icon: false })
    assert.isFalse(find(api, 'No icon').icon)
    api.update(id, { icon: 'bell' })
    assert.equal(find(api, 'No icon').icon, 'bell')
    api.update(id, { icon: false })
    assert.isFalse(find(api, 'No icon').icon)

    const bindings = fakeBindings()
    connectToastSources(api, bindings, 'notifications')
    bindings.emitFlash({
      notifications: { toasts: [Toast.success('Server').icon(false).serialize()] },
    })
    assert.isFalse(find(api, 'Server').icon)
    // Anything else that is not a name is the type's icon.
    bindings.emitFlash({
      notifications: { toasts: [{ ...Toast.info('Odd').serialize(), icon: 42 }] },
    })
    assert.isNull(find(api, 'Odd').icon)
  })

  test('an action with nothing to run is dropped with one warning', ({ assert }) => {
    const { api } = setup()
    const { warnings, restore } = captureWarnings()
    try {
      api.show('A', { action: { label: 'Nothing' } })
      api.show('B', { actions: [{ label: 'Still nothing' }, { label: 'Go', url: '/go' }] })
    } finally {
      restore()
    }
    assert.deepEqual(find(api, 'A').actions, [])
    assert.deepEqual(
      find(api, 'B').actions.map((a) => a.label),
      ['Go']
    )
    assert.lengthOf(warnings, 1)
    assert.match(warnings[0], /action "Nothing".*no url, event or onClick/)
  })

  test('runAction(id, index, event) honours modified clicks and pending actions', ({ assert }) => {
    const bindings = fakeBindings()
    const store = createToastApi({ ...fakeClock(), bindings })
    const id = store.show('Open', { action: { label: 'Open', url: '/x' } })
    const click = (extra: Partial<MouseEvent> = {}) => {
      let prevented = false
      return {
        event: {
          button: 0,
          metaKey: false,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          preventDefault: () => void (prevented = true),
          ...extra,
        },
        prevented: () => prevented,
      }
    }
    // A modified click is left to the browser: nothing runs, the toast stays.
    const modified = click({ ctrlKey: true })
    store.runAction(id, 0, modified.event)
    assert.isFalse(modified.prevented())
    assert.lengthOf(bindings.visits, 0)
    // A plain click is prevented and runs the action.
    const plain = click()
    store.runAction(id, 0, plain.event)
    assert.isTrue(plain.prevented())
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/x']
    )
  })

  test('warns once per name when a toast targets a Toaster that is not mounted', ({ assert }) => {
    const { clock, api } = setup()
    const { warnings, restore } = captureWarnings()
    try {
      // No Toaster mounted at all yet (the first page's toasts arrive
      // before React mounts): nothing to warn about yet.
      api.show('Early', { toaster: 'sidebar' })
      clock.advance(0)
      assert.lengthOf(warnings, 0)

      const detachDefault = attachToaster(api, null)
      clock.advance(0)
      assert.lengthOf(warnings, 1)
      assert.match(warnings[0], /"sidebar"/)

      api.show('Again', { toaster: 'sidebar' })
      api.show('Other', { toaster: 'board' })
      clock.advance(0)
      assert.lengthOf(warnings, 2)
      assert.match(warnings[1], /"board"/)

      // A named Toaster mounted in the same render is not warned about.
      api.show('Panel', { toaster: 'panel' })
      const detachPanel = attachToaster(api, 'panel')
      clock.advance(0)
      assert.lengthOf(warnings, 2)

      // Toasts for the default Toaster never warn while it is mounted.
      api.show('Plain')
      clock.advance(0)
      assert.lengthOf(warnings, 2)
      detachPanel()
      detachDefault()
    } finally {
      restore()
    }
  })
})
