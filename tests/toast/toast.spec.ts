import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'

import { Toast } from '../../src/toast/toast.js'
import { ToastQueue } from '../../src/toast/toast_queue.js'
import { ToastAction } from '../../src/toast/toast_action.js'

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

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

const fixture = JSON.parse(readFileSync(new URL('../fixtures/toast.json', import.meta.url), 'utf8'))

const fullToast = () =>
  Toast.success('Salvo')
    .description('ok')
    .duration(8000)
    .action(
      ToastAction.make('Desfazer')
        .post('/undo', { id: 1 })
        .preserveScroll()
        .preserveState()
        .only(['items'])
        .keepOpen()
        .altText('Desfaça pela lixeira')
        .result('Desfeito')
    )
    .icon('check')
    .image('/avatar.png')
    .progress(0.5)
    .dismissible(false)
    .position('top-center')
    .toaster('sidebar')
    .with({ team: 'Acme' })

/** A fake `ctx.i18n`: only the listed keys exist, as in the ICU formatter. */
const translator = (messages: Record<string, string>) => ({
  hasMessage: (key: string) => Object.hasOwn(messages, key),
  formatMessage: (key: string, values?: object) =>
    messages[key].replace(/\{(\w+)\}/g, (_, n) => String((values as any)?.[n])),
  formatRawMessage: (msg: string, values?: object) =>
    msg.replace(/\{(\w+)\}/g, (_, n) => String((values as any)?.[n])),
})

test.group('Toast', (group) => {
  group.each.teardown(() => Toast.configureUsing(null))

  test('serializes every option to the fixture shape', ({ assert }) => {
    // The fixture is exactly what the server emits for this toast; the client
    // tests read the same file.
    assert.deepEqual(fullToast().id(fixture.id).toJSON(), fixture)
    // JSON.stringify goes through toJSON too.
    assert.deepEqual(JSON.parse(JSON.stringify(fullToast().id(fixture.id))), fixture)
    // Without `.id()` the generated id is a delivery id only.
    const generated = fullToast().toJSON()
    assert.match(generated.id, UUID_V7)
    assert.isFalse(generated.explicitId)
  })

  test('defaults: duration left to the client, dismissible, no extras', ({ assert }) => {
    const json = Toast.success('x').toJSON()
    assert.notProperty(json, 'duration')
    assert.notProperty(JSON.parse(JSON.stringify(Toast.success('x'))), 'duration')
    // No data, no key: an always-present empty object made every server
    // toast look like one with data, which defeated the "×2" dedupe.
    assert.notProperty(json, 'data')
    assert.notProperty(Toast.success('x').with({}).toJSON(), 'data')
    assert.containsSubset(json, {
      description: null,
      actions: [],
      icon: null,
      image: null,
      progress: null,
      dismissible: true,
      position: null,
      toaster: null,
    })
  })

  test('persistent() clears the duration', ({ assert }) => {
    assert.isNull(Toast.info('x').persistent().toJSON().duration)
    assert.equal(Toast.info('x').duration(1000).toJSON().duration, 1000)
    assert.equal(Toast.info('x').persistent().duration(1000).toJSON().duration, 1000)
  })

  test('make defaults to info, typed factories, id and actions', ({ assert }) => {
    assert.equal(Toast.make('x').toJSON().type, 'info')
    assert.equal(Toast.make('x', 'error').toJSON().type, 'error')
    assert.equal(Toast.warning('x').toJSON().type, 'warning')
    assert.equal(Toast.error('x').toJSON().type, 'error')
    assert.equal(Toast.default('x').toJSON().type, 'default')
    assert.equal(Toast.info('x').id('fixed').toJSON().id, 'fixed')
    assert.isTrue(Toast.info('x').id('fixed').toJSON().explicitId)
    assert.isFalse(Toast.info('x').toJSON().explicitId)
    assert.notEqual(Toast.info('x').toJSON().id, Toast.info('x').toJSON().id)
    const json = Toast.info('x').action(ToastAction.make('Ver').url('/a')).toJSON()
    assert.deepEqual(json.actions, [ToastAction.make('Ver').url('/a').toJSON()])
  })

  test("icon(false) asks for no icon at all, null for the type's icon", ({ assert }) => {
    assert.isFalse(Toast.info('x').icon(false).toJSON().icon)
    assert.isFalse(JSON.parse(JSON.stringify(Toast.info('x').icon(false))).icon)
    assert.isNull(Toast.info('x').icon(false).icon(null).toJSON().icon)
    assert.equal(Toast.info('x').icon('bell').toJSON().icon, 'bell')
  })

  test('action(label, url) is a shorthand for a GET action', ({ assert }) => {
    const json = Toast.info('x').action('Ver', '/invoices/1').toJSON()
    assert.deepEqual(json.actions, [ToastAction.make('Ver').url('/invoices/1').toJSON()])
    // Mixed with full actions, in the order given.
    const mixed = Toast.info('x')
      .action(ToastAction.make('Undo').post('/undo'))
      .action('Open', '/open')
      .toJSON()
    assert.deepEqual(
      mixed.actions.map((a) => [a.label, a.method, a.url]),
      [
        ['Undo', 'post', '/undo'],
        ['Open', 'get', '/open'],
      ]
    )
  })

  test('loading is persistent unless given a duration', ({ assert }) => {
    const json = Toast.loading('Importing').toJSON()
    assert.equal(json.type, 'loading')
    assert.property(json, 'duration')
    assert.isNull(json.duration)
    assert.isNull(Toast.make('x', 'loading').toJSON().duration)
    assert.equal(Toast.loading('x').duration(3000).toJSON().duration, 3000)
  })

  test('accepts custom types and refuses malformed ones', ({ assert }) => {
    assert.equal(Toast.make('x', 'deployment').toJSON().type, 'deployment')
    assert.equal(Toast.make('x', 'team-invite2').toJSON().type, 'team-invite2')
    for (const bad of ['', 'Deploy', '1x', 'a b', 'a"b']) {
      assert.throws(() => Toast.make('x', bad), /not a valid toast type/, bad)
    }
  })

  test('position is validated', ({ assert }) => {
    assert.equal(Toast.info('x').position('bottom-left').toJSON().position, 'bottom-left')
    assert.throws(() => Toast.info('x').position('middle' as any), /not a valid toast position/)
  })

  test('progress is clamped to 0..1 and null clears it', ({ assert }) => {
    assert.equal(Toast.info('x').progress(1.5).toJSON().progress, 1)
    assert.equal(Toast.info('x').progress(-0.2).toJSON().progress, 0)
    assert.equal(Toast.info('x').progress(0.25).toJSON().progress, 0.25)
    assert.isNull(Toast.info('x').progress(Number.NaN).toJSON().progress)
    assert.isNull(Toast.info('x').progress(0.5).progress(null).toJSON().progress)
  })

  test('with() merges data across calls', ({ assert }) => {
    const json = Toast.info('x').with({ a: 1, b: 1 }).with({ b: 2 }).toJSON()
    assert.deepEqual(json.data, { a: 1, b: 2 })
  })

  test('dismissible() defaults to true when called without a flag', ({ assert }) => {
    assert.isTrue(Toast.info('x').dismissible(false).dismissible().toJSON().dismissible)
  })

  test('configureUsing applies defaults to new toasts, null removes them', ({ assert }) => {
    Toast.configureUsing((toast) => toast.position('top-right').toaster('main'))
    const configured = Toast.success('x').toJSON()
    assert.equal(configured.position, 'top-right')
    assert.equal(configured.toaster, 'main')
    // A toast's own options still win over the defaults.
    assert.equal(Toast.success('x').position('bottom-left').toJSON().position, 'bottom-left')
    // The defaults run after the type's own: a loading toast can get a duration.
    Toast.configureUsing((toast) => toast.duration(9000))
    assert.equal(Toast.loading('x').toJSON().duration, 9000)
    assert.equal(new ToastQueue().info('x').toJSON().duration, 9000)

    Toast.configureUsing(null)
    const plain = Toast.success('x').toJSON()
    assert.isNull(plain.position)
    assert.notProperty(plain, 'duration')
  })

  test('title and description interpolate their values', ({ assert }) => {
    const json = Toast.success('Saved {name}')
      .values({ name: 'Invoice' })
      .description('{count} lines', { count: 3 })
      .toJSON()
    assert.equal(json.title, 'Saved Invoice')
    assert.equal(json.description, '3 lines')
    // Placeholders without a value stay as they are.
    assert.equal(Toast.info('Hi {who}').toJSON().title, 'Hi {who}')
  })

  test('serialize() translates the action texts too', ({ assert }) => {
    const t = translator({ 'actions.undo': 'Desfazer {n}', 'actions.undone': 'Desfeito' })
    const json = Toast.success('x')
      .action(ToastAction.make('actions.undo', { n: 1 }).post('/u').result('actions.undone'))
      .serialize(t)
    assert.equal(json.actions[0].label, 'Desfazer 1')
    assert.equal(json.actions[0].result, 'Desfeito')
    assert.notProperty(json.actions[0], 'values')
  })

  test('image keeps rooted paths and http(s) urls only', ({ assert }) => {
    for (const src of ['/avatar.png', 'https://cdn.x/a.png', 'http://cdn.x/a.png']) {
      assert.equal(Toast.info('x').image(src).toJSON().image, src)
    }
    for (const src of [
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      '//evil.com/a.png',
      '/\\evil.com/a.png',
      'mailto:a@b.c',
      'avatar.png',
      '/a b.png',
    ]) {
      assert.isNull(Toast.info('x').image(src).toJSON().image, src)
    }
    assert.isNull(Toast.info('x').image('/a.png').image(null).toJSON().image)
  })

  test('duration ignores negative, NaN and infinite values', ({ assert }) => {
    for (const ms of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.notProperty(Toast.info('x').duration(ms).toJSON(), 'duration', String(ms))
      assert.equal(Toast.info('x').duration(2000).duration(ms).toJSON().duration, 2000)
    }
    assert.equal(Toast.info('x').duration(0).toJSON().duration, 0)
  })

  test('a throwing configureUsing callback propagates', ({ assert }) => {
    Toast.configureUsing(() => {
      throw new Error('bad defaults')
    })
    assert.throws(() => Toast.info('x'), 'bad defaults')
  })

  test('serialize() translates keys with the translator, else formats raw', ({ assert }) => {
    const t = translator({ 'toasts.saved': 'Salvo: {name}', 'toasts.lines': '{count} linhas' })
    const json = Toast.success('toasts.saved')
      .values({ name: 'Fatura' })
      .description('toasts.lines', { count: 2 })
      .serialize(t)
    assert.equal(json.title, 'Salvo: Fatura')
    assert.equal(json.description, '2 linhas')
    assert.equal(Toast.info('Literal {x}').values({ x: 1 }).serialize(t).title, 'Literal 1')

    // A translator that throws never breaks the toast.
    const broken = {
      hasMessage: () => true,
      formatMessage: () => {
        throw new Error('bad message')
      },
      formatRawMessage: () => '',
    }
    assert.equal(Toast.info('Hi {n}').values({ n: 'x' }).serialize(broken).title, 'Hi x')
  })
})

test.group('ToastQueue', () => {
  test('queues, drains in order and empties', ({ assert }) => {
    const queue = new ToastQueue()
    assert.isTrue(queue.isEmpty())
    queue.success('A', { description: 'd' })
    queue.info('B')
    queue.warning('C')
    queue.error('D').persistent()
    queue.push(Toast.make('E'))
    queue.default('F')
    queue.loading('G', { description: 'g' })
    assert.isFalse(queue.isEmpty())

    const drained = queue.drain()
    assert.deepEqual(
      drained.map((t) => [t.title, t.type]),
      [
        ['A', 'success'],
        ['B', 'info'],
        ['C', 'warning'],
        ['D', 'error'],
        ['E', 'info'],
        ['F', 'default'],
        ['G', 'loading'],
      ]
    )
    assert.equal(drained[0].description, 'd')
    assert.isNull(drained[3].duration)
    assert.isNull(drained[6].duration)
    assert.equal(drained[6].description, 'g')
    assert.isTrue(queue.isEmpty())
    assert.deepEqual(queue.drain(), [])
  })

  test('drain() translates with the translator it is given', ({ assert }) => {
    const queue = new ToastQueue()
    queue.success('toasts.saved')
    const [toast] = queue.drain(translator({ 'toasts.saved': 'Salvo' }))
    assert.equal(toast.title, 'Salvo')
  })
})

test.group('Toast | urls', () => {
  test('unsafe action urls become null in the toast JSON', ({ assert }) => {
    for (const url of UNSAFE) {
      const json = Toast.info('x').action(ToastAction.make('Go').url(url)).toJSON()
      assert.isNull(json.actions[0].url, url)
      assert.isNull(ToastAction.make('Go').post(url).toJSON().url, url)
    }
    for (const url of SAFE) {
      const json = Toast.info('x').action(ToastAction.make('Go').url(url)).toJSON()
      assert.equal(json.actions[0].url, url)
    }
  })
})
