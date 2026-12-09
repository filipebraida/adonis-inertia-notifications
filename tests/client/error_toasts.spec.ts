// Adapted from inertiaui/notifications (js/toast.test.ts, "error toasts"), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { getNotificationsClient } from '../../src/client/core/init.ts'
import {
  setTranslations,
  registerDefaults,
  resetTranslations,
} from '../../src/client/ui/translations.ts'
import { DEFAULT_TRANSLATIONS } from '../../src/client/ui/translations/all.ts'
import { TOASTS_HEADER } from '../../src/wire.ts'
import { fakeBindings, initAll, type AllOptions } from './helpers.ts'
import { BASE, prop, tick } from './inbox_setup.ts'

/** Error toasts are opt-in: on here unless a test says otherwise. */
function init(opts: AllOptions = {}) {
  const bindings = fakeBindings()
  const client = initAll(bindings, { crossTab: false, errorToasts: true, ...opts })
  const shown = () =>
    client.toast.store
      .getSnapshot()
      .toasts.filter((t) => t.state !== 'closing')
      .map((t) => ({ type: t.type, title: t.title, description: t.description }))
  return { bindings, client, shown }
}

/** A failed visit whose answer is not an Inertia page (an HTML error page, say). */
const failure = (status: number, headers: Record<string, string> = {}): HttpResponseLike => ({
  status,
  headers,
  data: '<h1>Server Error</h1>',
})

type Bindings = ReturnType<typeof fakeBindings>

/**
 * A failed visit as Inertia 3.11 runs it: the http client reports the
 * failure to its error handlers, then the router decides on its dialog.
 * Returns `false` when the dialog was cancelled.
 */
function visit(bindings: Bindings, response: HttpResponseLike) {
  bindings.emitRequestFailure({ type: 'response', url: '/reports', response })
  return bindings.emitHttpException(response)
}

/** A failed `useHttp`/`http` request: no router event, no dialog. */
function request(bindings: Bindings, response: HttpResponseLike) {
  bindings.emitRequestFailure({ type: 'response', url: '/api/reports', response })
}

function offline(bindings: Bindings) {
  bindings.emitRequestFailure({ type: 'network', url: '/reports' })
}

test.group('error toasts', (group) => {
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
    resetTranslations()
    registerDefaults(DEFAULT_TRANSLATIONS)
  })

  test('off by default: nothing shows and Inertia keeps its dialog', ({ assert }) => {
    for (const errorToasts of [undefined, false] as const) {
      const { bindings, shown } = init({ errorToasts })
      assert.isTrue(visit(bindings, failure(500)))
      request(bindings, failure(503))
      offline(bindings)
      assert.deepEqual(shown(), [])
      assert.equal(bindings.listenerCount(), 3) // flash, response, page: nothing else
      getNotificationsClient()!.destroy()
    }
  })

  test('a 500 from a visit shows one error toast with the default text, instead of the dialog', ({
    assert,
  }) => {
    const { bindings, shown } = init()
    // `false`: the default was prevented, Inertia shows no error dialog.
    assert.isFalse(visit(bindings, failure(500)))
    assert.deepEqual(shown(), [
      { type: 'error', title: 'Something went wrong.', description: 'Try again later.' },
    ])
  })

  test('a failed useHttp or http request shows the toast too', ({ assert }) => {
    const { bindings, shown } = init()
    request(bindings, failure(419))
    assert.deepEqual(shown(), [
      {
        type: 'error',
        title: 'This page has expired.',
        description: 'Refresh the page and try again.',
      },
    ])
  })

  test('each covered status has its own text', ({ assert }) => {
    const { bindings, shown } = init()
    for (const status of [419, 403, 429, 503]) visit(bindings, failure(status))
    request(bindings, failure(502))
    assert.deepEqual(shown(), [
      {
        type: 'error',
        title: 'This page has expired.',
        description: 'Refresh the page and try again.',
      },
      { type: 'error', title: 'This action is unauthorized.', description: null },
      { type: 'error', title: 'Too many requests.', description: 'Wait a moment and try again.' },
      { type: 'error', title: 'Something went wrong.', description: 'Try again later.' },
    ])
    // 503 and 502 are different kinds with the same text.
    assert.lengthOf(
      shown().filter((t) => t.title === 'Something went wrong.'),
      1
    )
  })

  test('a network failure shows a toast', ({ assert }) => {
    const { bindings, shown } = init()
    offline(bindings)
    assert.deepEqual(shown(), [
      {
        type: 'error',
        title: 'You appear to be offline.',
        description: 'Check your connection and try again.',
      },
    ])
  })

  test('failures of the inbox routes show no error toast: the store exposes them', async ({
    assert,
  }) => {
    // The bindings leave the inbox requests out of onRequestFailure (see
    // inertia.spec); here the store side: the failure lands in `error`.
    const { bindings, client, shown } = init()
    let status = 500
    bindings.respond(() => ({ status, headers: {}, data: {} }))
    bindings.emitPage({ inbox: prop() })

    await client.inbox.view().load()
    assert.deepEqual(shown(), [])
    assert.isNotNull(client.inbox.view().store.getSnapshot().error)
    status = 419
    await client.inbox.read('x')
    await tick()
    // Not "This page has expired." (the error toast of a 419): the failed
    // action is the inbox's to tell, once, with no list on screen to do it.
    assert.deepEqual(shown(), [
      { type: 'error', title: 'The notification could not be updated.', description: null },
    ])
    assert.isNotNull(client.inbox.store.getSnapshot().actionError)
    assert.isTrue(bindings.requests.every((r) => r.url.startsWith(BASE)))
  })

  test('a string replaces the text of a status; false leaves that status to Inertia', ({
    assert,
  }) => {
    const { bindings, shown } = init({ errorToasts: { 419: 'Session expired', 403: false } })
    assert.isFalse(visit(bindings, failure(419)))
    assert.isTrue(visit(bindings, failure(403)))
    request(bindings, failure(403))
    assert.deepEqual(shown(), [{ type: 'error', title: 'Session expired', description: null }])
  })

  test('default covers the other server errors; 500 and 503 fall back to it', ({ assert }) => {
    const { bindings, shown } = init({
      errorToasts: { default: false, 503: 'Down for maintenance' },
    })
    assert.isTrue(visit(bindings, failure(500)))
    assert.isTrue(visit(bindings, failure(502)))
    assert.isFalse(visit(bindings, failure(503)))
    assert.deepEqual(shown(), [{ type: 'error', title: 'Down for maintenance', description: null }])

    getNotificationsClient()!.destroy()
    const other = init({ errorToasts: { default: 'Server error', network: 'Offline' } })
    visit(other.bindings, failure(500))
    offline(other.bindings)
    assert.deepEqual(
      other.shown().map((t) => t.title),
      ['Server error', 'Offline']
    )
  })

  test('a status takes a title with a description, and any status can be added', ({ assert }) => {
    const { bindings, shown } = init({
      errorToasts: {
        403: { title: 'Not allowed', description: 'Ask an admin for access.' },
        404: 'Not found',
        410: { title: 'Gone' },
        502: { title: 'Bad gateway', description: 'Try again in a minute.' },
      },
    })
    assert.isFalse(visit(bindings, failure(403)))
    assert.isFalse(visit(bindings, failure(404)))
    request(bindings, failure(410))
    assert.isFalse(visit(bindings, failure(502)))
    // Statuses without a key keep the built-in rule: 400 is left alone.
    assert.isTrue(visit(bindings, failure(400)))
    assert.deepEqual(shown(), [
      { type: 'error', title: 'Not allowed', description: 'Ask an admin for access.' },
      { type: 'error', title: 'Not found', description: null },
      { type: 'error', title: 'Gone', description: null },
      { type: 'error', title: 'Bad gateway', description: 'Try again in a minute.' },
    ])
  })

  test('false on a server status leaves it to Inertia even though default covers it', ({
    assert,
  }) => {
    const { bindings, shown } = init({ errorToasts: { 502: false, default: 'Server error' } })
    assert.isTrue(visit(bindings, failure(502)))
    assert.isFalse(visit(bindings, failure(504)))
    assert.deepEqual(
      shown().map((t) => t.title),
      ['Server error']
    )
  })

  test('validation errors, uncovered statuses and 409 never toast', ({ assert }) => {
    const { bindings, shown } = init()
    // A 422 with a JSON body, as a non-Inertia validation answer would carry.
    assert.isTrue(visit(bindings, { status: 422, headers: {}, data: { errors: {} } }))
    request(bindings, { status: 422, headers: {}, data: { errors: {} } })
    assert.isTrue(visit(bindings, failure(404)))
    // A 409 asset-version mismatch carries x-inertia-location and Inertia
    // follows it without firing httpException; a bare 409 is not covered.
    request(bindings, failure(409, { 'x-inertia-location': '/x' }))
    assert.isTrue(visit(bindings, failure(409)))
    // httpException also fires for a non-Inertia 200 (an HTML page).
    assert.isTrue(bindings.emitHttpException(failure(200)))
    assert.deepEqual(shown(), [])
  })

  test('an Inertia page with an error status renders the app error page instead', ({ assert }) => {
    const { bindings, shown } = init()
    // Cancelling would stop Inertia from rendering the page.
    assert.isTrue(visit(bindings, failure(500, { 'x-inertia': 'true' })))
    assert.deepEqual(shown(), [])
  })

  test('toasts the server sent with the failure take the place of the error toast', ({
    assert,
  }) => {
    const { bindings, shown } = init()
    const toasts = Buffer.from(
      JSON.stringify([{ id: 'd1', explicitId: false, type: 'error', title: 'Report not saved' }])
    ).toString('base64')
    const response = failure(500, { [TOASTS_HEADER.toLowerCase()]: toasts })
    // Inertia's http client hands the response to the response listeners
    // before the router decides on its dialog.
    bindings.emitHttpResponse(response)
    assert.isFalse(visit(bindings, response))
    assert.deepEqual(
      shown().map((t) => t.title),
      ['Report not saved']
    )
  })

  test('repeated failures update one toast per kind instead of stacking', ({ assert }) => {
    const { bindings, client, shown } = init()
    visit(bindings, failure(500))
    request(bindings, failure(500))
    visit(bindings, failure(419))
    offline(bindings)
    offline(bindings)
    assert.deepEqual(
      shown().map((t) => t.title),
      ['Something went wrong.', 'This page has expired.', 'You appear to be offline.']
    )
    // Explicit ids: a plain toast with the same text is never counted into them.
    assert.isTrue(client.toast.store.getSnapshot().toasts.every((t) => t.explicitId))
  })

  test('the texts come from the translations at the time of the failure', ({ assert }) => {
    const { bindings, shown } = init()
    setTranslations({
      error_toast_network: 'Je bent offline.',
      error_toast_network_description: '',
    })
    offline(bindings)
    assert.deepEqual(shown(), [{ type: 'error', title: 'Je bent offline.', description: null }])
  })

  test('destroy() removes the error listeners', ({ assert }) => {
    const { bindings, client } = init()
    client.destroy()
    assert.equal(bindings.listenerCount(), 0)
    assert.isTrue(bindings.emitHttpException(failure(500)))
  })

  test('configure() turns error toasts on and off at runtime, never twice', ({ assert }) => {
    const { bindings, client, shown } = init({ errorToasts: false })
    const base = bindings.listenerCount()
    visit(bindings, failure(500))
    assert.deepEqual(shown(), [])

    client.configure({ errorToasts: true })
    client.configure({ errorToasts: true })
    assert.equal(bindings.listenerCount(), base + 2)
    assert.isFalse(visit(bindings, failure(500)))
    assert.lengthOf(shown(), 1)

    client.configure({ errorToasts: { 500: 'Custom' } })
    assert.equal(bindings.listenerCount(), base + 2)
    client.toast.dismiss()
    visit(bindings, failure(500))
    assert.include(
      shown().map((t) => t.title),
      'Custom'
    )

    client.configure({ errorToasts: false })
    assert.equal(bindings.listenerCount(), base)
    assert.isTrue(visit(bindings, failure(500)))

    client.configure({ errorToasts: true })
    client.destroy()
    assert.equal(bindings.listenerCount(), 0)
  })

  test('configure() leaves other options alone and is a no-op after destroy', ({ assert }) => {
    const { bindings, client } = init({ errorToasts: false })
    client.configure({})
    const base = bindings.listenerCount()
    client.destroy()
    client.configure({ errorToasts: true })
    assert.isBelow(bindings.listenerCount(), base)
    assert.equal(bindings.listenerCount(), 0)
  })
})
