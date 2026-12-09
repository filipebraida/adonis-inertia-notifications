import { test } from '@japa/runner'

import { InboxHttp } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import {
  createInboxCounts,
  type InboxApiOptions,
  type InboxClock,
} from '../../src/client/core/inbox_counts.ts'
import {
  createInboxItems,
  listedItem,
  onAnnouncementEnd,
  type AnnouncementEnd,
  type ListChangeHandle,
  type ListParticipant,
  type OptimisticChange,
} from '../../src/client/core/inbox_items.ts'
import type { InboxItem } from '../../src/wire.ts'
import { fakeBindings, type RecordedRequest } from './helpers.ts'
import { BASE, ID1, ID2, counts, inboxWith, item, ok, prop } from './inbox_setup.ts'

/**
 * The single-item actions: with the lists behind them (the whole inbox), with a
 * stand-in list, and with no list at all.
 */

type Route = HttpResponseLike | ((req: RecordedRequest) => HttpResponseLike)

const fail: HttpResponseLike = { status: 500, headers: {}, data: {} }
const change = (action: string, ids: string[], unread: number) =>
  ok({ change: { action, ids }, counts: counts(unread, unread) })

/** Counts and item over fake bindings, with no list. */
function itemsOnly(
  routes: Record<string, Route> = {},
  options: Pick<InboxApiOptions, 'clock' | 'random' | 'page'> = {}
) {
  const bindings = fakeBindings()
  bindings.respond((req) => {
    const route = routes[`${req.method} ${req.url}`]
    if (!route) return { status: 404, headers: {}, data: {} }
    return typeof route === 'function' ? route(req) : route
  })
  const http = new InboxHttp(bindings, { baseUrl: () => BASE, uid: () => null })
  const bell = createInboxCounts(http, { bindings, ...options })
  const items = createInboxItems(bell, http, { bindings, ...options })
  const urls = () => bindings.requests.map((r) => `${r.method} ${r.url}`)
  return { counts: bell, items, urls, unread: () => bell.api.store.getSnapshot().counts.unread }
}

/** A list stand-in that shows `rows` and records what the engine asks of it. */
function fakeList(rows: InboxItem[]) {
  const calls: string[] = []
  const changes: OptimisticChange[] = []
  const participant: ListParticipant = {
    known: () => new Map(rows.map((r) => [r.id, r])),
    find: (id) => rows.find((r) => r.id === id),
    apply(c): ListChangeHandle {
      calls.push(`apply ${c.action} ${[...c.ids].join(',')}`)
      changes.push(c)
      return {
        mark: () => calls.push('mark'),
        untouched: () => true,
        deletedMeanwhile: () => false,
        confirm: () => calls.push('confirm'),
        rollback: (originals, whole) =>
          calls.push(`rollback ${originals.map((o) => o.id).join(',')} ${whole}`),
      }
    },
    place: () => {},
    drop: () => false,
    mute: () => {},
    arrived: async () => {},
    refetchLoaded: async () => {},
    reloadLoaded: () => [],
    announcementEnds: () => null,
    dropEnded: () => [],
  }
  return { participant, calls, changes }
}

test.group('Inbox items | with the lists', () => {
  // Fails if an action taken from a toast while the center is open moves the badge
  // and the row in different ticks, or a failure puts back only one of them.
  test('read(id) of a listed item lowers unread at once and restores it when the server fails', async ({
    assert,
  }) => {
    const { api } = inboxWith({
      [`get ${BASE}`]: ok({ items: [item(ID1)], nextCursor: null, counts: counts(3, 3) }),
      [`post ${BASE}/${ID1}/read`]: fail,
    })
    api.hydrate(prop({ counts: counts(3, 3) }))
    await api.view().load()
    const view = () => api.view().store

    const reading = api.read(ID1)
    assert.equal(api.store.getSnapshot().counts.unread, 2)
    assert.isString(view().getSnapshot().items[0].readAt)

    await reading
    assert.equal(api.store.getSnapshot().counts.unread, 3)
    assert.isNull(view().getSnapshot().items[0].readAt)
    assert.isNotNull(api.store.getSnapshot().actionError)
  })
})

test.group('Inbox items | with no list', () => {
  // Fails if the item needs a list to act, or guesses counts for an item no list shows.
  test('read(id) of an unlisted item calls the server and leaves the counts alone', async ({
    assert,
  }) => {
    const {
      counts: c,
      items,
      urls,
      unread,
    } = itemsOnly({
      [`post ${BASE}/${ID1}/read`]: change('read', [ID1], 3),
    })
    c.api.hydrate(prop({ counts: counts(3, 3) }))

    const reading = items.api.read(ID1)
    assert.equal(unread(), 3)
    await reading
    assert.deepEqual(urls(), [`post ${BASE}/${ID1}/read`])
    assert.equal(unread(), 3)
    assert.isNull(c.api.store.getSnapshot().actionError)
    assert.isUndefined(listedItem(items.api, ID1))
  })
})

test.group('Inbox items | with a list stand-in', () => {
  // Fails if the engine reaches the rows any other way than the participant, or does
  // not hand it the rollback.
  test('the engine applies through the participant and rolls it back on failure', async ({
    assert,
  }) => {
    const { counts: c, items, unread } = itemsOnly({ [`post ${BASE}/${ID1}/read`]: fail })
    c.api.hydrate(prop({ counts: counts(3, 3) }))
    const list = fakeList([item(ID1), item(ID2)])
    items.internal.attach(list.participant)

    const reading = items.api.read(ID1)
    // The badge moves with the row the participant shows, in the same tick.
    assert.equal(unread(), 2)
    assert.deepEqual(list.calls, ['apply read ' + ID1, 'mark'])
    assert.deepEqual([...list.changes[0].known.keys()], [ID1, ID2])

    await reading
    assert.deepEqual(list.calls, ['apply read ' + ID1, 'mark', `rollback ${ID1} true`])
    assert.equal(unread(), 3)
    assert.equal(listedItem(items.api, ID2)?.id, ID2)
  })

  // Fails if a detached list still takes the item's changes.
  test('a detached participant hears nothing more', async ({ assert }) => {
    const { counts: c, items } = itemsOnly({
      [`post ${BASE}/${ID1}/read`]: change('read', [ID1], 2),
    })
    c.api.hydrate(prop({ counts: counts(3, 3) }))
    const list = fakeList([item(ID1)])
    const detach = items.internal.attach(list.participant)
    detach()

    await items.api.read(ID1)
    assert.deepEqual(list.calls, [])
  })
})

/** A clock whose timers fire only when the test moves it. */
function manualClock(start: number) {
  let time = start
  let next = 1
  const timers = new Map<number, { at: number; fn: () => void }>()
  const clock: InboxClock & { advance(ms: number): void } = {
    now: () => time,
    setTimer(fn, ms) {
      const id = next++
      timers.set(id, { at: time + ms, fn })
      return id
    },
    clearTimer: (h) => void timers.delete(h as number),
    advance(ms) {
      const target = time + ms
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, t]) => t.at <= target)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
        if (!due) break
        timers.delete(due[0])
        time = due[1].at
        due[1].fn()
      }
      time = target
    },
  }
  return clock
}

test.group('Inbox items | arrivals with no list', () => {
  // Fails if telling the arrival listeners needs the lists.
  test('an arrival message reaches onArrival once, with the item', async ({ assert }) => {
    const { counts: c, items } = itemsOnly({
      [`get ${BASE}/${ID1}`]: ok({ item: item(ID1), counts: counts(4, 4, 1) }),
    })
    c.api.hydrate(prop({ counts: counts(3, 3) }))
    const arrivals: InboxItem[] = []
    items.api.onArrival((i) => arrivals.push(i))

    await c.api.receive({ event: 'arrived', id: ID1, counts: counts(4, 4, 1) })
    assert.deepEqual(
      arrivals.map((i) => i.id),
      [ID1]
    )
  })

  // Fails if an announcement's end is watched only through the rows of a list.
  test('an announcement received with no list still ends', async ({ assert }) => {
    const start = Date.now() - 24 * 3_600_000
    const end = start + 10_000
    const ANN = '0192f1c0-7a3b-7c1e-9d4f-000000000005'
    const clock = manualClock(start)
    const told = { ...counts(4, 4, start + 1), nextExpiry: new Date(end).toISOString() }
    const { counts: c, items } = itemsOnly(
      {
        [`get ${BASE}/${ANN}`]: ok({
          item: item(ANN, {
            type: 'announcement',
            announcement: true,
            expiresAt: new Date(end).toISOString(),
          }),
          counts: told,
        }),
      },
      { clock, random: () => 0, page: null }
    )
    c.api.hydrate(
      prop({
        counts: counts(3, 3, start),
        announcements: { channels: ['notifications/announcements'], spread: 1000 },
      })
    )
    const arrivals: InboxItem[] = []
    items.api.onArrival((i) => arrivals.push(i))
    const ended: AnnouncementEnd[] = []
    onAnnouncementEnd(items.api, (e) => ended.push(e))

    const done = items.api.receiveAnnouncement({
      event: 'announcement',
      id: ANN,
      action: 'published',
    })
    clock.advance(0)
    await done
    assert.deepEqual(
      arrivals.map((i) => i.id),
      [ANN]
    )
    assert.deepEqual(ended, [])

    clock.advance(10_000)
    assert.equal(ended.length, 1)
    assert.deepEqual(ended[0].ids, [])
    assert.isAtLeast(ended[0].through!, end)
  })
})
