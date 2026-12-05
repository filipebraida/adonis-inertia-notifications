import { test } from '@japa/runner'

import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import {
  fetchInboxItem,
  setInboxRealtime,
  type InboxClock,
} from '../../src/client/core/inbox_store.ts'
import type { AnnouncementMessage, InboxCounts, InboxItem } from '../../src/wire.ts'
import { BASE, counts, inboxWith, item, ok, prop, tick } from './inbox_setup.ts'

/**
 * Announcements in the client store (Stage 7): the message of a shared
 * channel names one; each tab waits a random part of the spread, fetches
 * it (`GET /:id`, a 404 meaning "not for me") and lists it like an
 * arrival; it leaves every list at its end, by a timer.
 */

// UUID v7-like ids that sort as strings: C < B < A < ANN < NEW.
const C = '0192f1c0-7a3b-7c1e-9d4f-000000000001'
const B = '0192f1c0-7a3b-7c1e-9d4f-000000000002'
const A = '0192f1c0-7a3b-7c1e-9d4f-000000000003'
const ANN = '0192f1c0-7a3b-7c1e-9d4f-000000000005'
const ANN2 = '0192f1c0-7a3b-7c1e-9d4f-000000000006'
const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000009'

const SECOND = 1000
const MINUTE = 60 * SECOND
const DAY = 24 * 3_600_000
// A day back, never ahead of the real clock (ids are not minted here, but
// nothing in a spec should run in the future).
const START = Date.now() - DAY

/** A clock whose timers fire only when the test moves it. */
function manualClock(start = START) {
  let time = start
  let next = 1
  const timers = new Map<number, { at: number; fn: () => void }>()
  const clock: InboxClock & {
    advance(ms: number): void
    sleep(ms: number): void
    pending(): number
    delays: number[]
  } = {
    now: () => time,
    delays: [],
    setTimer(fn, ms) {
      clock.delays.push(ms)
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
    // A laptop asleep: the clock moves, the timers' waits do not count it.
    sleep(ms) {
      time += ms
      for (const t of timers.values()) t.at += ms
    },
    pending: () => timers.size,
  }
  return clock
}

const iso = (ms: number) => new Date(ms).toISOString()
const at = (c: InboxCounts, stamp: number): InboxCounts => ({ ...c, at: stamp })
const list = (items: InboxItem[], c: InboxCounts) => ok({ items, nextCursor: null, counts: c })
const notFound: HttpResponseLike = { status: 404, headers: {}, data: {} }
const ids = (items: InboxItem[]) => items.map((i) => i.id)
const announcement = (id: string, over: Partial<InboxItem> = {}): InboxItem =>
  item(id, {
    type: 'announcement',
    group: null,
    toast: null,
    actor: null,
    actors: [],
    actorCount: 0,
    announcement: true,
    expiresAt: null,
    title: 'Maintenance tonight',
    ...over,
  })
const told = (id: string, action: AnnouncementMessage['action']): AnnouncementMessage => ({
  event: 'announcement',
  id,
  action,
})

/** A page whose visibility the test sets. */
function fakePage(initial: DocumentVisibilityState) {
  const listeners = new Set<() => void>()
  const page = {
    visibilityState: initial,
    addEventListener: (_type: 'visibilitychange', fn: () => void) => void listeners.add(fn),
    removeEventListener: (_type: 'visibilitychange', fn: () => void) => void listeners.delete(fn),
    set(next: DocumentVisibilityState) {
      page.visibilityState = next
      for (const fn of [...listeners]) fn()
    },
  }
  return page
}

/** A store with the default list loaded (`A`, `B`), announcements on with a 1 s spread. */
async function loaded(
  routes: Parameters<typeof inboxWith>[0] = {},
  opts: {
    items?: InboxItem[]
    counts?: InboxCounts
    random?: number
    announcements?: boolean
    page?: ReturnType<typeof fakePage>
  } = {}
) {
  const clock = manualClock()
  const c = opts.counts ?? at(counts(2, 2), clock.now())
  const ctx = inboxWith(
    { [`get ${BASE}`]: list(opts.items ?? [item(A), item(B)], c), ...routes },
    { clock, random: () => opts.random ?? 0.5, ...(opts.page ? { page: opts.page } : {}) }
  )
  ctx.api.hydrate(
    prop({
      counts: c,
      ...(opts.announcements === false
        ? {}
        : { announcements: { channels: ['notifications/announcements'], spread: SECOND } }),
    })
  )
  await ctx.api.view().load()
  ctx.bindings.requests.length = 0
  const arrivals: InboxItem[] = []
  ctx.api.onArrival((i) => arrivals.push(i))
  return { ...ctx, clock, arrivals }
}

test.group('Inbox store | announcements told in real time', () => {
  // Fails if the fetch goes out before its random wait (every tab of
  // everyone would fetch at once), or never.
  test('published: fetched after random() * spread, not before', async ({ assert }) => {
    const c = at({ ...counts(3, 3), latest: ANN }, START + 1)
    const { api, state, urls, clock, arrivals } = await loaded({
      [`get ${BASE}/${ANN}`]: ok({ item: announcement(ANN), counts: c }),
    })
    const done = api.receiveAnnouncement(told(ANN, 'published'))
    assert.deepEqual(clock.delays.slice(-1), [500])
    clock.advance(499)
    await tick()
    assert.deepEqual(urls(), [])
    clock.advance(1)
    await done
    assert.deepEqual(urls(), [`get ${BASE}/${ANN}`])
    assert.deepEqual(ids(state().items), [ANN, A, B])
    assert.equal(state().counts.unread, 3)
    assert.deepEqual(ids(arrivals), [ANN])
  })

  // Fails if "not for me" shows as an error, retries, or is remembered so
  // that an edit bringing the person into the audience is not fetched.
  test('a 404 is silent, and nothing of it blocks a later fetch', async ({ assert }) => {
    let answer: HttpResponseLike = notFound
    const { api, state, urls, clock, arrivals } = await loaded({
      [`get ${BASE}/${ANN}`]: () => answer,
    })
    const before = state()
    const done = api.receiveAnnouncement(told(ANN, 'published'))
    clock.advance(SECOND)
    await done
    clock.advance(DAY)
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}/${ANN}`])
    assert.strictEqual(state(), before)
    assert.isNull(state().actionError)
    assert.isNull(state().error)
    assert.deepEqual(arrivals, [])

    // The edit brought me in: it is fetched and listed.
    answer = ok({ item: announcement(ANN), counts: at(counts(3, 3), START + 5) })
    const again = api.receiveAnnouncement(told(ANN, 'updated'))
    clock.advance(SECOND)
    await again
    assert.deepEqual(ids(state().items), [ANN, A, B])
    // An edit is no arrival.
    assert.deepEqual(arrivals, [])
  })

  // Fails if a quiet answer (paused, outside the hours) still alerts.
  test('quiet: listed and counted, onArrival not called', async ({ assert }) => {
    const { api, state, clock, arrivals } = await loaded({
      [`get ${BASE}/${ANN}`]: ok({
        item: announcement(ANN),
        counts: at(counts(3, 3), START + 1),
        quiet: true,
      }),
    })
    const done = api.receiveAnnouncement(told(ANN, 'published'))
    clock.advance(SECOND)
    await done
    assert.deepEqual(ids(state().items), [ANN, A, B])
    assert.deepEqual(arrivals, [])
  })

  // Fails if an edit moves the row, adds a second one, or misses the new text.
  test('updated: replaced in place; a 404 takes it out and reads the counts', async ({
    assert,
  }) => {
    let answer: HttpResponseLike = ok({
      item: announcement(B, { title: 'Corrected' }),
      counts: at(counts(2, 2), START + 1),
    })
    const { api, state, urls, clock } = await loaded(
      {
        [`get ${BASE}/${B}`]: () => answer,
        [`get ${BASE}/counts`]: ok({ counts: at(counts(1, 1), START + 9) }),
      },
      { items: [item(A), announcement(B), item(C)] }
    )
    let done = api.receiveAnnouncement(told(B, 'updated'))
    clock.advance(SECOND)
    await done
    assert.deepEqual(ids(state().items), [A, B, C])
    assert.equal(state().items[1].title, 'Corrected')

    // The edit took it out of my audience (or tenant).
    answer = notFound
    done = api.receiveAnnouncement(told(B, 'updated'))
    clock.advance(SECOND)
    await done
    assert.deepEqual(ids(state().items), [A, C])
    assert.include(urls(), `get ${BASE}/counts`)
    assert.equal(state().counts.unread, 1)
    assert.isNull(state().actionError)

    // Another edit brings me back: nothing of the 404 keeps it out.
    answer = ok({ item: announcement(B), counts: at(counts(2, 2), START + 20) })
    done = api.receiveAnnouncement(told(B, 'updated'))
    clock.advance(SECOND)
    await done
    assert.deepEqual(ids(state().items), [A, B, C])
  })

  // Final review B, m-12. Fails if an edit that brings back someone who had
  // archived the announcement leaves a loaded Archived list without it (a
  // new arrival is never archived; an announcement's state is the person's).
  test('updated: an archived copy enters a loaded Archived list, not the inbox', async ({
    assert,
  }) => {
    const archivedAt = iso(START - DAY)
    const c = at(counts(2, 2), START)
    const { api, state, clock } = await loaded({
      [`get ${BASE}?filter=archived`]: list([item(C, { archivedAt })], c),
      [`get ${BASE}/${ANN}`]: ok({
        item: announcement(ANN, { archivedAt }),
        counts: at(counts(2, 2), START + 1),
      }),
    })
    const archived = api.view('archived')
    await archived.load({ filter: 'archived' })
    const done = api.receiveAnnouncement(told(ANN, 'updated'))
    clock.advance(SECOND)
    await done
    assert.deepEqual(ids(archived.store.getSnapshot().items), [ANN, C])
    assert.deepEqual(ids(state().items), [A, B])
  })

  // Task 5 review m-8. Fails if a 404 seen through an action's re-read (the
  // generic item fetch) leaves a tombstone that keeps the announcement out
  // when a later edit brings the person back into its audience.
  test('a 404 on a generic fetch leaves nothing that hides it after a later edit', async ({
    assert,
  }) => {
    let answer: HttpResponseLike = notFound
    const { api, state, clock } = await loaded(
      {
        [`get ${BASE}/${B}`]: () => answer,
        [`get ${BASE}/counts`]: ok({ counts: at(counts(1, 1), START + 9) }),
      },
      { items: [item(A), announcement(B), item(C)] }
    )
    // An edit took me out of the audience; a reader of the item (an
    // arrival listener, an action's re-read) fetched it then.
    assert.isNull(await fetchInboxItem(api, B))
    assert.notInclude(ids(state().items), B)

    // Another edit brings me back.
    answer = ok({ item: announcement(B), counts: at(counts(2, 2), START + 20) })
    const done = api.receiveAnnouncement(told(B, 'updated'))
    clock.advance(SECOND)
    await done
    assert.deepEqual(ids(state().items), [A, B, C])
  })

  // Fails if a withdrawal waits for a request to leave the lists, or
  // leaves the counts as they were.
  test('withdrawn: out at once, the counts read after the wait', async ({ assert }) => {
    const { api, state, urls, clock } = await loaded(
      { [`get ${BASE}/counts`]: ok({ counts: at(counts(1, 1), START + 9) }) },
      { items: [announcement(ANN), item(A)], counts: at(counts(2, 2), START) }
    )
    const done = api.receiveAnnouncement(told(ANN, 'withdrawn'))
    assert.deepEqual(ids(state().items), [A])
    assert.deepEqual(urls(), [])
    clock.advance(SECOND)
    await done
    assert.deepEqual(urls(), [`get ${BASE}/counts`])
    assert.equal(state().counts.unread, 1)
  })

  // Fails if messages within one wait each start their own wait, fetch the
  // same id twice, or read the counts when a fetch already brought them.
  test('messages within one wait: one fetch per id, no extra counts read', async ({ assert }) => {
    const { api, state, urls, clock, arrivals } = await loaded(
      {
        [`get ${BASE}/${ANN}`]: ok({
          item: announcement(ANN),
          counts: at(counts(3, 3), START + 1),
        }),
        [`get ${BASE}/${ANN2}`]: ok({
          item: announcement(ANN2),
          counts: at(counts(3, 3), START + 2),
        }),
      },
      { items: [announcement(C), item(A)] }
    )
    const waits = [
      api.receiveAnnouncement(told(ANN, 'published')),
      api.receiveAnnouncement(told(ANN, 'updated')),
      api.receiveAnnouncement(told(ANN2, 'published')),
      api.receiveAnnouncement(told(C, 'withdrawn')),
    ]
    assert.lengthOf(
      clock.delays.filter((d) => d === 500),
      1
    )
    clock.advance(SECOND)
    await Promise.all(waits)
    assert.sameMembers(urls(), [`get ${BASE}/${ANN}`, `get ${BASE}/${ANN2}`])
    assert.deepEqual(ids(state().items), [ANN2, ANN, A])
    // `published` then `updated` within the wait is still one arrival.
    assert.sameMembers(ids(arrivals), [ANN, ANN2])
  })

  // Final review B, m-3. Fails if a burst of announcements is fetched all
  // at once when the wait ends (a seed of 20: 20 requests per tab at one
  // instant, each running the audiences): one after the other.
  test('a burst within one wait is fetched one at a time', async ({ assert }) => {
    let inFlight = 0
    let most = 0
    const answer = (id: string, stamp: number) => async () => {
      inFlight++
      most = Math.max(most, inFlight)
      await tick()
      inFlight--
      return ok({ item: announcement(id), counts: at(counts(3, 3), stamp) })
    }
    const { api, state, urls, clock } = await loaded({
      [`get ${BASE}/${ANN}`]: answer(ANN, START + 1),
      [`get ${BASE}/${ANN2}`]: answer(ANN2, START + 2),
      [`get ${BASE}/${NEW}`]: answer(NEW, START + 3),
    })
    const waits = [ANN, ANN2, NEW].map((id) => api.receiveAnnouncement(told(id, 'published')))
    clock.advance(SECOND)
    await Promise.all(waits)
    assert.equal(most, 1)
    assert.sameMembers(urls(), [`get ${BASE}/${ANN}`, `get ${BASE}/${ANN2}`, `get ${BASE}/${NEW}`])
    assert.deepEqual(ids(state().items), [NEW, ANN2, ANN, A, B])
  })

  // Task 5 review m-3. Fails if an edit told before the withdrawal of the
  // same id in one wait is still fetched, or brings it back.
  test('updated then withdrawn, same id, one wait: out, no fetch', async ({ assert }) => {
    const { api, state, urls, clock } = await loaded(
      {
        [`get ${BASE}/${ANN}`]: ok({
          item: announcement(ANN),
          counts: at(counts(2, 2), START + 1),
        }),
        [`get ${BASE}/counts`]: ok({ counts: at(counts(1, 1), START + 9) }),
      },
      { items: [announcement(ANN), item(A)] }
    )
    const waits = [
      api.receiveAnnouncement(told(ANN, 'updated')),
      api.receiveAnnouncement(told(ANN, 'withdrawn')),
    ]
    clock.advance(SECOND)
    await Promise.all(waits)
    assert.deepEqual(urls(), [`get ${BASE}/counts`])
    assert.deepEqual(ids(state().items), [A])
  })

  // Task 5 review m-3. Fails if a fetch in flight when the withdrawal comes
  // puts the announcement back for good.
  test('withdrawn while its fetch is in flight: it ends out', async ({ assert }) => {
    let release!: (res: HttpResponseLike) => void
    let gone = false
    const { api, state, clock } = await loaded({
      [`get ${BASE}/${ANN}`]: () =>
        gone ? notFound : new Promise<HttpResponseLike>((r) => (release = r)),
      [`get ${BASE}/counts`]: ok({ counts: at(counts(2, 2), START + 9) }),
    })
    const first = api.receiveAnnouncement(told(ANN, 'published'))
    clock.advance(SECOND)
    await tick()
    gone = true
    const second = api.receiveAnnouncement(told(ANN, 'withdrawn'))
    release(ok({ item: announcement(ANN), counts: at(counts(3, 3), START + 1) }))
    await first
    clock.advance(SECOND)
    await second
    await tick()
    assert.notInclude(ids(state().items), ANN)
  })

  // Task 5 review m-3. Fails if a server error on the fetch shows as an
  // error, is retried, or places anything.
  test('a 5xx on the fetch is silent: no error, no retry, nothing placed', async ({ assert }) => {
    const { api, state, urls, clock, arrivals } = await loaded({
      [`get ${BASE}/${ANN}`]: { status: 503, headers: {}, data: {} },
    })
    const before = state()
    const done = api.receiveAnnouncement(told(ANN, 'published'))
    clock.advance(SECOND)
    await done
    clock.advance(DAY)
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}/${ANN}`])
    assert.deepEqual(ids(state().items), ids(before.items))
    assert.isNull(state().error)
    assert.isNull(state().actionError)
    assert.deepEqual(arrivals, [])
  })

  // Final review B, m-13. Fails if a malformed 200 (no `item`) rejects the
  // shared fetch and surfaces as an unhandled rejection, or places anything.
  test('a 200 without an item: nothing placed, no unhandled rejection', async ({ assert }) => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      const { api, state, clock, arrivals } = await loaded({
        [`get ${BASE}/${ANN}`]: ok({ counts: at(counts(3, 3), START + 1) }),
      })
      const before = ids(state().items)
      const done = api.receiveAnnouncement(told(ANN, 'published'))
      clock.advance(SECOND)
      await done
      await tick(5)
      assert.deepEqual(ids(state().items), before)
      assert.deepEqual(arrivals, [])
      assert.deepEqual(unhandled, [])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  // Fails if a wait of the previous user's inbox fetches (or places) into
  // the next one.
  test('another user cancels the wait and drops an answer in flight', async ({ assert }) => {
    let release!: (res: HttpResponseLike) => void
    const { api, state, urls, clock, arrivals } = await loaded({
      [`get ${BASE}/${ANN}`]: () => new Promise<HttpResponseLike>((r) => (release = r)),
    })
    const waiting = api.receiveAnnouncement(told(ANN, 'published'))
    api.hydrate(prop({ channel: 'notifications/users/2', identity: 'u2', revision: 'x' }))
    await waiting
    clock.advance(SECOND)
    await tick()
    assert.deepEqual(urls(), [])

    // The second user is told, then the user changes while it is fetched.
    api.hydrate(
      prop({
        channel: 'notifications/users/2',
        identity: 'u2',
        announcements: { channels: ['notifications/announcements'], spread: SECOND },
      })
    )
    const inFlight = api.receiveAnnouncement(told(ANN, 'published'))
    clock.advance(SECOND)
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}/${ANN}`])
    api.hydrate(prop({ channel: 'notifications/users/3', identity: 'u3', revision: 'y' }))
    release(ok({ item: announcement(ANN), counts: at(counts(9, 9), START + 50) }))
    await inFlight
    await tick()
    assert.notInclude(ids(state().items), ANN)
    assert.notEqual(state().counts.unread, 9)
    assert.deepEqual(arrivals, [])
  })
})

// D-1 (browser evidence, A7). Chrome fires a hidden page's timers on
// aligned one-second wake-ups, the same instant in every process: a draw
// under one second puts every hidden tab of everyone on one or two of them.
test.group('Inbox store | the spread of a hidden tab', () => {
  // Fails if a hidden tab draws its wait under the visible spread (its
  // fetch would land on the same wake-up as every other hidden tab's).
  test('hidden: the wait is drawn over max(spread, 5 s)', async ({ assert }) => {
    const c = at({ ...counts(3, 3), latest: ANN }, START + 1)
    const page = fakePage('hidden')
    const { api, urls, clock } = await loaded(
      { [`get ${BASE}/${ANN}`]: ok({ item: announcement(ANN), counts: c }) },
      { page }
    )
    const done = api.receiveAnnouncement(told(ANN, 'published'))
    assert.deepEqual(clock.delays.slice(-1), [2500])
    clock.advance(2499)
    await tick()
    assert.deepEqual(urls(), [])
    clock.advance(1)
    await done
    assert.deepEqual(urls(), [`get ${BASE}/${ANN}`])
  })

  // Fails if a visible tab's wait changes (it keeps `spread`).
  test('visible: the wait stays random() * spread', async ({ assert }) => {
    const { api, clock } = await loaded({}, { page: fakePage('visible'), random: 0.25 })
    void api.receiveAnnouncement(told(ANN, 'published'))
    assert.deepEqual(clock.delays.slice(-1), [250])
  })

  // Fails if the counts re-read at an end is not spread over the wider
  // window in a hidden tab (every hidden tab re-read them within 6 ms).
  test('hidden: the counts re-read at an end waits over the wider window', async ({ assert }) => {
    const end = START + 10 * SECOND
    const c = at({ ...counts(3, 3), nextExpiry: iso(end) }, START)
    const { urls, clock } = await loaded(
      { [`get ${BASE}/counts`]: ok({ counts: at(counts(2, 2), end + 3 * SECOND) }) },
      {
        items: [announcement(ANN, { expiresAt: iso(end) }), item(A)],
        counts: c,
        page: fakePage('hidden'),
      }
    )
    clock.advance(10 * SECOND)
    assert.deepEqual(clock.delays.slice(-1), [2500])
    clock.advance(2499)
    await tick()
    assert.notInclude(urls(), `get ${BASE}/counts`)
    clock.advance(1)
    await tick()
    assert.include(urls(), `get ${BASE}/counts`)
  })

  // Fails if a tab brought to the front keeps waiting out the hidden
  // window (or fetches at once, with every tab brought forward together).
  test('brought to the front while waiting: a fresh short spread', async ({ assert }) => {
    const c = at({ ...counts(3, 3), latest: ANN }, START + 1)
    const page = fakePage('hidden')
    const { api, urls, clock } = await loaded(
      { [`get ${BASE}/${ANN}`]: ok({ item: announcement(ANN), counts: c }) },
      { page }
    )
    const done = api.receiveAnnouncement(told(ANN, 'published'))
    clock.advance(100)
    page.set('visible')
    clock.advance(499)
    await tick()
    assert.deepEqual(urls(), [])
    clock.advance(1)
    await done
    assert.deepEqual(urls(), [`get ${BASE}/${ANN}`])
    // Once: the hidden wait was dropped.
    clock.advance(DAY)
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}/${ANN}`])
  })
})

test.group('Inbox store | announcements without their broadcast', () => {
  /**
   * Realtime live for the notifications, the announcements' broadcast off
   * (the default): no message ever tells an announcement.
   */
  async function silent(routes: Parameters<typeof inboxWith>[0] = {}) {
    const clock = manualClock()
    const c = at({ ...counts(2, 2), latest: A, visible: 2 }, clock.now())
    let listed: InboxItem[] = [item(A), item(B)]
    let listCounts = c
    const ctx = inboxWith(
      { [`get ${BASE}`]: () => list(listed, listCounts), ...routes },
      { clock, random: () => 0.5 }
    )
    ctx.api.hydrate(prop({ counts: c, announcements: { channels: [], spread: SECOND } }))
    await ctx.api.view().load()
    setInboxRealtime(ctx.api, true)
    ctx.bindings.requests.length = 0
    const arrivals: InboxItem[] = []
    ctx.api.onArrival((i) => arrivals.push(i))
    const serve = (items: InboxItem[], next: InboxCounts) => {
      listed = items
      listCounts = next
    }
    return { ...ctx, clock, arrivals, serve }
  }

  // Final review B, I-1. Fails if a counts read whose newest entry is an
  // announcement no list holds raises the bell and leaves the open list
  // without it (decision 10: "on the next page or counts read"), or if it
  // comes with an arrival (alert or toast).
  test('a counts read naming an untold announcement brings it into the open list', async ({
    assert,
  }) => {
    const after = at({ ...counts(2, 3), latest: ANN, visible: 3 }, START + 5)
    const ctx = await silent({
      [`post ${BASE}/${B}/read`]: ok({ change: { action: 'read', ids: [B] }, counts: after }),
    })
    ctx.serve([announcement(ANN), item(A), item(B, { readAt: iso(START) })], after)
    await ctx.api.read(B)
    await tick()
    await tick()
    assert.deepEqual(ids(ctx.state().items), [ANN, A, B])
    assert.equal(ctx.state().counts.unread, 2)
    assert.include(ctx.urls(), `get ${BASE}`)
    assert.deepEqual(ctx.arrivals, [])

    // The same mark again reads no list.
    const before = ctx.urls().length
    await ctx.api.refresh({ list: false })
    await tick()
    assert.deepEqual(ctx.urls().slice(before), [`get ${BASE}/counts`])
  })

  // Final review B, I-1. Fails if the counts of a realtime message (a read
  // made on another device) that name an untold announcement leave the
  // open list without it.
  test("a realtime message's counts naming an untold announcement bring it in", async ({
    assert,
  }) => {
    const after = at({ ...counts(1, 3), latest: ANN, visible: 3 }, START + 5)
    const ctx = await silent()
    ctx.serve([announcement(ANN), item(A, { readAt: iso(START) }), item(B)], after)
    await ctx.api.receive(
      { event: 'changed', change: { action: 'read', ids: [A] }, counts: after },
      'realtime'
    )
    await tick()
    await tick()
    assert.deepEqual(ids(ctx.state().items), [ANN, A, B])
    assert.include(ctx.urls(), `get ${BASE}`)
    assert.deepEqual(ctx.arrivals, [])
  })

  // Final re-review m-6. Fails if an archived or snoozed item newer than
  // the announcement, loaded in another list (Archived, Snoozed), makes it
  // count as known: `latest` never ranges over those, and the open inbox
  // waited for its next page.
  for (const [filter, newer] of [
    ['archived', item(NEW, { archivedAt: iso(START) })],
    ['snoozed', item(NEW, { snoozedUntil: iso(START + DAY) })],
  ] as const) {
    test(`a newer ${filter} item in another list does not hide an untold announcement`, async ({
      assert,
    }) => {
      const after = at({ ...counts(2, 3), latest: ANN, visible: 3 }, START + 5)
      const ctx = await silent({
        [`get ${BASE}?filter=${filter}`]: list([newer], after),
        [`post ${BASE}/${B}/read`]: ok({ change: { action: 'read', ids: [B] }, counts: after }),
      })
      const other = ctx.api.view(filter)
      await other.load({ filter })
      ctx.serve([announcement(ANN), item(A), item(B, { readAt: iso(START) })], after)
      await ctx.api.read(B)
      await tick()
      await tick()
      assert.deepEqual(ids(ctx.state().items), [ANN, A, B])
      assert.deepEqual(ctx.arrivals, [])
    })
  }

  // Fails if a notification told by its own message (whose counts name it
  // as the newest) reloads the list as if nothing had told it.
  test('a notification its message told reloads nothing', async ({ assert }) => {
    const c = at({ ...counts(3, 3), latest: NEW, visible: 3 }, START + 5)
    const ctx = await silent({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW) }),
      [`get ${BASE}/counts`]: ok({ counts: c }),
    })
    await ctx.api.receive({ event: 'arrived', id: NEW, counts: c }, 'realtime')
    await ctx.api.refresh({ list: false })
    await tick()
    assert.deepEqual(ids(ctx.state().items), [NEW, A, B])
    assert.notInclude(ctx.urls(), `get ${BASE}`)
  })
})

test.group('Inbox store | an action on an announcement no longer shown', () => {
  // Final review B, I-2. Fails if an action on an announcement the server
  // no longer shows the person (withdrawn, out of the audience, category
  // off: all a 404) puts the row back with an error instead of letting it
  // go quietly and reading the counts, as a `withdrawn` message does.
  for (const [name, act, url] of [
    ['read', 'read', 'read'],
    ['remove', 'remove', 'delete'],
  ] as const) {
    test(`${name}: a 404 whose re-read is a 404 drops the row, no error`, async ({ assert }) => {
      const { api, state, urls } = await loaded(
        {
          [`post ${BASE}/${ANN}/${url}`]: notFound,
          [`get ${BASE}/counts`]: ok({ counts: at(counts(1, 1), START + 9) }),
        },
        { items: [announcement(ANN), item(A)], counts: at(counts(2, 2), START) }
      )
      await api[act](ANN)
      assert.deepEqual(ids(state().items), [A])
      assert.equal(state().counts.unread, 1)
      assert.isNull(state().actionError)
      assert.includeMembers(urls(), [`get ${BASE}/${ANN}`, `get ${BASE}/counts`])
    })
  }

  // Fails if a 404 of an action the server refuses on a shown announcement
  // (complete, mute: decision 8) drops the row or hides the error.
  test('a 404 whose re-read finds it: put back, the error kept', async ({ assert }) => {
    const { api, state } = await loaded(
      {
        [`post ${BASE}/${ANN}/read`]: notFound,
        [`get ${BASE}/${ANN}`]: ok({ item: announcement(ANN) }),
        [`get ${BASE}/counts`]: ok({ counts: at(counts(2, 2), START + 9) }),
      },
      { items: [announcement(ANN), item(A)], counts: at(counts(2, 2), START) }
    )
    await api.read(ANN)
    assert.deepEqual(ids(state().items), [ANN, A])
    assert.isNull(state().items[0].readAt)
    assert.isNotNull(state().actionError)
  })

  // Final re-review m-5. Fails if an answer that is no "no" (the server
  // could not read the audience: 503, on the action or on its re-read)
  // drops the row as gone, with "Remove" counted as done.
  for (const [name, routes] of [
    ['the action', { [`post ${BASE}/${ANN}/delete`]: { status: 503, headers: {}, data: {} } }],
    [
      'the re-read',
      {
        [`post ${BASE}/${ANN}/delete`]: notFound,
        [`get ${BASE}/${ANN}`]: { status: 503, headers: {}, data: {} },
      },
    ],
  ] as const) {
    test(`a 503 on ${name}: the row stays, the action failed`, async ({ assert }) => {
      const { api, state } = await loaded(routes as Record<string, HttpResponseLike>, {
        items: [announcement(ANN), item(A)],
        counts: at(counts(2, 2), START),
      })
      await api.remove(ANN)
      assert.deepEqual(ids(state().items), [ANN, A])
      assert.equal(state().counts.unread, 2)
      assert.isNotNull(state().actionError)
    })
  }

  // Fails if a 404 on a notification's action changes from what it was.
  test('a 404 on a notification: put back with the error, as before', async ({ assert }) => {
    const { api, state, urls } = await loaded({ [`post ${BASE}/${A}/read`]: notFound })
    await api.read(A)
    assert.deepEqual(ids(state().items), [A, B])
    assert.isNotNull(state().actionError)
    assert.notInclude(urls(), `get ${BASE}/counts`)
  })
})

test.group('Inbox store | announcements end', () => {
  // Fails if an ended announcement stays in a list (the archive and the
  // snoozed list too) or in the counts, or if its end reloads a list.
  test('at its end it leaves every list; the counts are read, no list', async ({ assert }) => {
    const end = START + 10 * SECOND
    const ending = (over: Partial<InboxItem> = {}) =>
      announcement(ANN, { expiresAt: iso(end), ...over })
    const c = at({ ...counts(2, 2), nextExpiry: iso(end) }, START)
    const { api, state, urls, clock } = await loaded(
      {
        [`get ${BASE}?filter=archived`]: list([ending({ archivedAt: iso(START) }), item(C)], c),
        [`get ${BASE}?filter=snoozed`]: list([ending({ snoozedUntil: iso(end + DAY) })], c),
        [`get ${BASE}/counts`]: ok({ counts: at(counts(1, 1), end + 600) }),
      },
      { items: [ending(), item(A)], counts: c }
    )
    const archived = api.view('archived')
    await archived.load({ filter: 'archived' })
    const snoozed = api.view('snoozed')
    await snoozed.load({ filter: 'snoozed' })
    clock.advance(10 * SECOND - 1)
    assert.deepEqual(ids(state().items), [ANN, A])
    const before = urls().length
    clock.advance(1)
    assert.deepEqual(ids(state().items), [A])
    assert.deepEqual(ids(archived.store.getSnapshot().items), [C])
    assert.deepEqual(ids(snoozed.store.getSnapshot().items), [])
    // The counts after the same random wait as a withdrawal (every tab
    // reaches the end at the same instant).
    assert.lengthOf(urls(), before)
    clock.advance(SECOND)
    await tick()
    assert.deepEqual(urls().slice(before), [`get ${BASE}/counts`])
    assert.equal(state().counts.unread, 1)
    // Nothing more: the counts no longer name an end.
    clock.advance(DAY)
    await tick()
    assert.lengthOf(urls(), before + 1)
  })

  // Fails if `nextExpiry` arms nothing while no announcement is loaded (the
  // bell alone would keep counting it).
  test('nextExpiry alone arms the timer', async ({ assert }) => {
    const end = START + 5 * SECOND
    const { state, urls, clock } = await loaded(
      { [`get ${BASE}/counts`]: ok({ counts: at(counts(2, 2), end + 1) }) },
      { counts: at({ ...counts(3, 3), nextExpiry: iso(end) }, START) }
    )
    clock.advance(5 * SECOND)
    clock.advance(SECOND)
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}/counts`])
    assert.equal(state().counts.unread, 2)
  })

  // Final review B, m-4. Fails if a counts read that fails at an end leaves
  // the badge counting the ended announcement with nothing to try again:
  // it is read again after the wake's backoff (5 s, then twice as long).
  test('a counts read that fails at an end is tried again after a backoff', async ({ assert }) => {
    const end = START + 5 * SECOND
    let answer: HttpResponseLike = { status: 503, headers: {}, data: {} }
    const { state, urls, clock } = await loaded(
      { [`get ${BASE}/counts`]: () => answer },
      { counts: at({ ...counts(3, 3), nextExpiry: iso(end) }, START) }
    )
    clock.advance(5 * SECOND + SECOND)
    await tick()
    await tick()
    const asked = () => urls().filter((u) => u === `get ${BASE}/counts`).length
    assert.equal(asked(), 1)
    assert.equal(state().counts.unread, 3)
    answer = ok({ counts: at(counts(2, 2), end + 10 * SECOND) })
    clock.advance(5 * SECOND + SECOND)
    await tick()
    await tick()
    assert.equal(asked(), 2)
    assert.equal(state().counts.unread, 2)
    // Nothing more once it went through.
    clock.advance(DAY)
    await tick()
    assert.equal(asked(), 2)
  })

  // Fails if counts read before the end (an old page, a stale answer) that
  // still name it make the timer fire again and again.
  test('stale counts naming an end already dealt with arm nothing', async ({ assert }) => {
    const end = START + 5 * SECOND
    const stale = at({ ...counts(3, 3), nextExpiry: iso(end) }, START)
    const { urls, clock } = await loaded(
      { [`get ${BASE}/counts`]: ok({ counts: { ...stale, at: end + 10 } }) },
      { counts: stale }
    )
    clock.advance(6 * SECOND)
    await tick()
    clock.advance(DAY)
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}/counts`])
  })

  // Fails if the end is judged by the browser's clock: a server an hour
  // ahead hides it an hour before the browser's clock gets there.
  test("the end is judged by the server's clock", async ({ assert }) => {
    const server = START + 3_600_000
    const end = server + 10 * SECOND
    const { state, clock } = await loaded(
      { [`get ${BASE}/counts`]: ok({ counts: at(counts(1, 1), end + 1) }) },
      {
        items: [announcement(ANN, { expiresAt: iso(end) }), item(A)],
        counts: at({ ...counts(2, 2), nextExpiry: iso(end) }, server),
      }
    )
    clock.advance(10 * SECOND)
    assert.deepEqual(ids(state().items), [A])
  })

  // Task 5 review m-3. Fails if newer counts naming a closer end leave the
  // timer on the later one, or if counts naming none leave it armed.
  test('the timer moves to a closer end, and goes when no end is named', async ({ assert }) => {
    const far = START + DAY
    const near = START + 10 * SECOND
    let c: InboxCounts = at({ ...counts(2, 2), nextExpiry: iso(near) }, START + 1)
    const { api, state, clock } = await loaded(
      { [`get ${BASE}/counts`]: () => ok({ counts: c }) },
      {
        items: [announcement(ANN, { expiresAt: iso(near) }), item(A)],
        counts: at({ ...counts(2, 2), nextExpiry: iso(far) }, START),
      }
    )
    // The item's own end already counts; the counts now name it as well.
    await api.refresh({ list: false })
    clock.advance(10 * SECOND)
    assert.deepEqual(ids(state().items), [A])
    // The counts read after the spread.
    clock.advance(SECOND)
    await tick()

    c = at(counts(1, 1), START + 20 * SECOND)
    await api.refresh({ list: false })
    await tick()
    assert.equal(clock.pending(), 0)
  })

  // Task 5 review m-3. Fails if counts bringing a closer end than the one
  // armed do not move the timer (no item of it is loaded).
  test('counts with a closer nextExpiry re-arm the timer earlier', async ({ assert }) => {
    const far = START + DAY
    const near = START + 10 * SECOND
    let c: InboxCounts = at({ ...counts(1, 1), nextExpiry: iso(near) }, START + 1)
    const { api, urls, clock } = await loaded(
      { [`get ${BASE}/counts`]: () => ok({ counts: c }) },
      { items: [item(A)], counts: at({ ...counts(1, 1), nextExpiry: iso(far) }, START) }
    )
    await api.refresh({ list: false })
    const before = urls().length
    c = at(counts(1, 1), near + 1)
    clock.advance(10 * SECOND + SECOND)
    await tick()
    await tick()
    // The end came (one counts read after the spread), long before the far one.
    assert.isAbove(urls().length, before)
  })

  // Fails if a far end overflows `setTimeout` (fires at once past ~24.8
  // days) instead of arming in steps.
  test('a far end arms in steps, never past the longest timeout', async ({ assert }) => {
    const end = START + 60 * DAY
    const { state, clock } = await loaded(
      { [`get ${BASE}/counts`]: ok({ counts: at(counts(1, 1), end + 1) }) },
      {
        items: [announcement(ANN, { expiresAt: iso(end) }), item(A)],
        counts: at({ ...counts(2, 2), nextExpiry: iso(end) }, START),
      }
    )
    assert.isTrue(clock.delays.every((d) => d <= 2 ** 31 - 1))
    clock.advance(59 * DAY)
    assert.deepEqual(ids(state().items), [ANN, A])
    clock.advance(DAY)
    assert.deepEqual(ids(state().items), [A])
    assert.isTrue(clock.delays.every((d) => d <= 2 ** 31 - 1))
  })

  // Final review B, I-3. Fails if a timer that slept through the end (a
  // laptop asleep, no realtime) is kept as it is: the ended row would stay
  // listed for the rest of the old wait.
  test('a timer that slept through the end is armed again on the next read', async ({ assert }) => {
    const end = START + 3_600_000
    const { api, state, clock } = await loaded(
      { [`get ${BASE}/counts`]: () => ok({ counts: at(counts(1, 1), clock.now()) }) },
      {
        items: [announcement(ANN, { expiresAt: iso(end) }), item(A)],
        counts: at({ ...counts(2, 2), nextExpiry: iso(end) }, START),
      }
    )
    clock.sleep(8 * 3_600_000)
    await api.refresh({ list: false })
    clock.advance(0)
    assert.deepEqual(ids(state().items), [A])
  })

  // Final review B, I-3 (m-14). Fails if the page coming back to the front
  // keeps a timer that slept through the end.
  test('the page coming back to the front arms a timer that slept through the end', async ({
    assert,
  }) => {
    const end = START + 3_600_000
    const { state, clock } = await loaded(
      {},
      {
        items: [announcement(ANN, { expiresAt: iso(end) }), item(A)],
        counts: at({ ...counts(2, 2), nextExpiry: iso(end) }, START),
      }
    )
    clock.sleep(8 * 3_600_000)
    document.dispatchEvent(new Event('visibilitychange'))
    clock.advance(0)
    assert.deepEqual(ids(state().items), [A])
  })

  // Fails if a timer outlives the store (a destroyed or unmounted client).
  test('destroy clears the timers', async ({ assert }) => {
    const end = START + 5 * SECOND
    const { api, clock } = await loaded(
      {},
      {
        items: [announcement(ANN, { expiresAt: iso(end) })],
        counts: at({ ...counts(1, 1), nextExpiry: iso(end) }, START),
      }
    )
    void api.receiveAnnouncement(told(ANN2, 'published'))
    assert.isAbove(clock.pending(), 0)
    api.destroy()
    assert.equal(clock.pending(), 0)
  })

  // Fails if an older server (or announcements off) arms a timer or reads
  // anything: the store must behave as before announcements.
  test('an older server: no timer, no request, items as they came', async ({ assert }) => {
    const plain = item(A)
    delete (plain as Partial<InboxItem>).announcement
    delete (plain as Partial<InboxItem>).expiresAt
    const { state, urls, clock } = await loaded(
      {},
      { items: [plain], counts: at(counts(1, 1), START), announcements: false }
    )
    assert.equal(clock.pending(), 0)
    assert.deepEqual(state().announcementChannels, [])
    assert.equal(state().announcementSpread, 0)
    assert.notProperty(state().items[0], 'announcement')
    assert.notProperty(state().items[0], 'expiresAt')
    clock.advance(DAY)
    await tick()
    assert.deepEqual(urls(), [])
  })

  // Fails if `latest` moving back (the newest entry was an announcement
  // that ended) reloads a list, or makes the store miss an arrival after it.
  test('latest moving back is no arrival, and a later one still is', async ({ assert }) => {
    const end = START + 5 * SECOND
    const items = [announcement(ANN, { expiresAt: iso(end) }), item(A)]
    let c: InboxCounts = at({ ...counts(1, 1), latest: A, visible: 1 }, end + 1)
    const { api, urls, clock } = await loaded(
      { [`get ${BASE}/counts`]: () => ok({ counts: c }) },
      {
        items,
        counts: at({ ...counts(2, 2), latest: ANN, visible: 2, nextExpiry: iso(end) }, START),
      }
    )
    setInboxRealtime(api, false)
    clock.advance(6 * SECOND)
    await tick()
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}/counts`])

    // Something arrived that nothing told: the poll's newer mark reloads.
    c = at({ ...counts(2, 2), latest: NEW, visible: 2 }, end + 2)
    await api.refresh({ list: false })
    await tick()
    assert.include(urls(), `get ${BASE}`)
  })
})

test.group('Inbox store | an announcement snooze ends', () => {
  // Fails if the snooze of an announcement ends "on top as new" (a
  // notification's way) or not at all in an open tab: the server keeps its
  // id and tells nothing, so the store brings it back where it sorts.
  test('back in its own place in the open lists, out of the snoozed one', async ({ assert }) => {
    const until = START + 10 * SECOND
    const snoozedAnn = announcement(C, { snoozedUntil: iso(until) })
    const c = at({ ...counts(2, 2), wakeAt: iso(until), visible: 2 }, START)
    const { api, state, urls, clock } = await loaded(
      {
        [`get ${BASE}?filter=snoozed`]: list([snoozedAnn], c),
        [`get ${BASE}/counts`]: ok({ counts: at({ ...counts(3, 3), visible: 3 }, until + 1) }),
      },
      { counts: c }
    )
    setInboxRealtime(api, true)
    const snoozed = api.view('snoozed')
    await snoozed.load({ filter: 'snoozed' })
    const before = urls().length
    clock.advance(10 * SECOND)
    await tick()
    await tick()
    assert.deepEqual(ids(state().items), [A, B, C])
    assert.isNull(state().items[2].snoozedUntil)
    assert.deepEqual(ids(snoozed.store.getSnapshot().items), [])
    // The counts only: the lists already show it.
    assert.deepEqual(urls().slice(before), [`get ${BASE}/counts`])
    // Nothing is due any more: no wake again.
    clock.advance(DAY)
    await tick()
    assert.lengthOf(urls(), before + 1)
  })

  // Task 5 review m-5. Fails if the snooze ends by the browser's clock: a
  // browser an hour ahead would put it back in the inbox while the server
  // still holds it snoozed (shown, and not counted).
  test("the snooze ends by the server's clock, as the end of an announcement", async ({
    assert,
  }) => {
    const server = START - 3_600_000
    const until = server + 10 * SECOND
    const snoozedAnn = announcement(C, { snoozedUntil: iso(until) })
    const c = at({ ...counts(2, 2), wakeAt: iso(until), visible: 2 }, server)
    let answered = c
    const { api, clock } = await loaded(
      {
        [`get ${BASE}?filter=snoozed`]: list([snoozedAnn], c),
        [`get ${BASE}/counts`]: () => ok({ counts: answered }),
      },
      { counts: c }
    )
    setInboxRealtime(api, true)
    const snoozed = api.view('snoozed')
    await snoozed.load({ filter: 'snoozed' })
    clock.advance(SECOND)
    await tick()
    await tick()
    assert.deepEqual(ids(snoozed.store.getSnapshot().items), [C])
    assert.notInclude(ids(api.view().store.getSnapshot().items), C)

    // The server's clock gets there.
    answered = at({ ...counts(3, 3), visible: 3 }, until + 1)
    clock.advance(10 * SECOND)
    await tick()
    await tick()
    clock.advance(10 * MINUTE)
    await tick()
    await tick()
    assert.include(ids(api.view().store.getSnapshot().items), C)
  })

  // Fails if, with realtime live, a list that never held the snoozed
  // announcement misses its return (no message tells it).
  test('a list that never held it reloads when the counts show it back', async ({ assert }) => {
    const until = START + 10 * SECOND
    const c = at({ ...counts(2, 2), wakeAt: iso(until), visible: 2 }, START)
    const { api, urls, clock } = await loaded(
      { [`get ${BASE}/counts`]: ok({ counts: at({ ...counts(3, 3), visible: 3 }, until + 1) }) },
      { counts: c }
    )
    setInboxRealtime(api, true)
    clock.advance(10 * SECOND)
    await tick()
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}/counts`, `get ${BASE}`])
  })
})

// D-2 (browser evidence, A2d). An unsnooze or an unarchive made outside
// this store (another browser, a script) names an id no list of it holds:
// nothing could put the row back, and with realtime live the rise of
// `visible` reloaded nothing. The same for a notification and an
// announcement.
test.group('Inbox store | a row brought back elsewhere, realtime live', () => {
  async function live(first: InboxItem) {
    const clock = manualClock()
    const c = at({ ...counts(3, 3), latest: A, visible: 3 }, clock.now())
    let listed: InboxItem[] = [first, item(A), item(B)]
    let listCounts = c
    const ctx = inboxWith({ [`get ${BASE}`]: () => list(listed, listCounts) }, { clock })
    ctx.api.hydrate(
      prop({
        counts: c,
        announcements: { channels: ['notifications/announcements'], spread: SECOND },
      })
    )
    await ctx.api.view().load()
    setInboxRealtime(ctx.api, true)
    ctx.bindings.requests.length = 0
    const arrivals: InboxItem[] = []
    ctx.api.onArrival((i) => arrivals.push(i))
    const serve = (items: InboxItem[], next: InboxCounts) => {
      listed = items
      listCounts = next
    }
    return { ...ctx, clock, arrivals, serve }
  }

  for (const [kind, row] of [
    ['notification', item(C)],
    ['announcement', announcement(ANN2)],
  ] as const) {
    for (const [away, back] of [
      ['snooze', 'unsnooze'],
      ['archive', 'unarchive'],
    ] as const) {
      // Fails if the row never comes back into the open list (no request),
      // or if it comes back with an arrival, or reloads more than once.
      test(`${kind === 'announcement' ? 'an' : 'a'} ${kind}: ${back} elsewhere brings it back into the open list`, async ({
        assert,
      }) => {
        const ctx = await live(row)
        const lower = at({ ...counts(2, 2), latest: A, visible: 2 }, START + 5)
        const higher = at({ ...counts(3, 3), latest: A, visible: 3 }, START + 10)
        await ctx.api.receive(
          {
            event: 'changed',
            change: {
              action: away,
              ids: [row.id],
              ...(away === 'snooze' ? { until: iso(START + DAY) } : {}),
            },
            counts: lower,
          },
          'realtime'
        )
        assert.deepEqual(ids(ctx.state().items), [A, B])
        assert.deepEqual(ctx.urls(), [])
        // Newest first, as the server lists them.
        ctx.serve(
          [row, item(A), item(B)].sort((x, y) => (x.id < y.id ? 1 : -1)),
          higher
        )
        await ctx.api.receive(
          { event: 'changed', change: { action: back, ids: [row.id] }, counts: higher },
          'realtime'
        )
        await tick()
        await tick()
        assert.deepEqual(ids(ctx.state().items), [row.id, A, B].sort().reverse())
        assert.deepEqual(ctx.urls(), [`get ${BASE}`])
        assert.deepEqual(ctx.arrivals, [])
        // Once: nothing loops.
        ctx.clock.advance(DAY)
        await tick()
        assert.deepEqual(ctx.urls(), [`get ${BASE}`])
      })
    }
  }

  // Fails if an unsnooze the view already deals with (it holds the row,
  // or another loaded list does) reloads the list anyway.
  test('an unsnooze of a held row reloads nothing', async ({ assert }) => {
    const ctx = await live(item(C, { snoozedUntil: iso(START + DAY) }))
    const snoozed = ctx.api.view('snoozed')
    ctx.table[`get ${BASE}?filter=snoozed`] = list(
      [item(C, { snoozedUntil: iso(START + DAY) })],
      at({ ...counts(3, 3), latest: A, visible: 2 }, START)
    )
    await snoozed.load({ filter: 'snoozed' })
    ctx.bindings.requests.length = 0
    await ctx.api.receive(
      {
        event: 'changed',
        change: { action: 'unsnooze', ids: [C] },
        counts: at({ ...counts(3, 3), latest: A, visible: 3 }, START + 10),
      },
      'realtime'
    )
    await tick()
    assert.deepEqual(ctx.urls(), [])
  })
})
