import { test } from '@japa/runner'

import { InboxHttp } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { createInboxCounts, onInboxReset } from '../../src/client/core/inbox_counts.ts'
import { createInboxItems } from '../../src/client/core/inbox_items.ts'
import { createInboxList } from '../../src/client/core/inbox_list.ts'
import { composeInboxApi } from '../../src/client/core/inbox_store.ts'
import type { InboxItem } from '../../src/wire.ts'
import { fakeBindings, type RecordedRequest } from './helpers.ts'
import { BASE, ID1, ID2, counts, item, ok, prop } from './inbox_setup.ts'

/** The lists built by hand over counts and item, without the compose layer. */

type Route = HttpResponseLike | ((req: RecordedRequest) => HttpResponseLike)

function parts(routes: Record<string, Route> = {}) {
  const bindings = fakeBindings()
  bindings.respond((req) => {
    const route = routes[`${req.method} ${req.url}`]
    if (!route) return { status: 404, headers: {}, data: {} }
    return typeof route === 'function' ? route(req) : route
  })
  const http = new InboxHttp(bindings, { baseUrl: () => BASE, uid: () => null })
  const c = createInboxCounts(http, { bindings })
  const i = createInboxItems(c, http, { bindings })
  const l = createInboxList(c, i, http, { bindings })
  return { counts: c, items: i, list: l }
}

const page = (items: InboxItem[]) => ok({ items, nextCursor: null, counts: counts(2, 2) })

test.group('Inbox list', () => {
  test('loads a view and takes the item actions on its rows', async ({ assert }) => {
    const {
      counts: c,
      items,
      list,
    } = parts({
      [`get ${BASE}`]: page([item(ID1), item(ID2)]),
      [`post ${BASE}/${ID1}/read`]: ok({
        change: { action: 'read', ids: [ID1] },
        counts: counts(1, 1),
      }),
    })
    c.api.hydrate(prop({ counts: counts(2, 2) }))
    await list.api.view().load()
    const rows = () => list.api.view().store.getSnapshot().items
    assert.deepEqual(
      rows().map((r) => r.id),
      [ID1, ID2]
    )

    const reading = items.api.read(ID1)
    // The row changes before the answer: the item reached the list directly.
    assert.isNotNull(rows().find((r) => r.id === ID1)!.readAt)
    await reading
    assert.isNotNull(rows().find((r) => r.id === ID1)!.readAt)
  })

  test('the composed store and its counts share one reset', ({ assert }) => {
    const { counts: c, items, list } = parts()
    const composed = composeInboxApi(c, items, list)
    const heard: string[] = []
    onInboxReset(composed, () => heard.push('composed'))
    onInboxReset(c.api, () => heard.push('counts'))
    composed.hydrate(prop({ channel: 'notifications/users/1' }))
    composed.hydrate(prop({ channel: 'notifications/users/2' }))
    assert.deepEqual(heard, ['composed', 'counts'])
  })
})
