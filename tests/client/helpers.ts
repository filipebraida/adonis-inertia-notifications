import type {
  HttpResponseLike,
  InertiaBindings,
  PageSource,
  RequestFailure,
} from '../../src/client/core/inertia.ts'
import { initNotifications, type NotificationsClient } from '../../src/client/core/init.ts'
import { allParts, type AllPartsOptions } from '../../src/client/parts/all.ts'
import { inbox } from '../../src/client/parts/inbox.ts'
import { preferences } from '../../src/client/parts/preferences.ts'

/** The options of `initAll`: every part's, and the flash key. */
export type AllOptions = AllPartsOptions & { flashKey?: string }

/** A client of every part: every store is there. */
export type FullClient = NotificationsClient &
  Required<
    Pick<NotificationsClient, 'toast' | 'counts' | 'item' | 'inbox' | 'preferences' | 'push'>
  >

/** The whole client on `bindings`, every part (`allParts`). */
export function initAll(bindings: InertiaBindings, opts: AllOptions = {}): FullClient {
  const { flashKey, ...options } = opts
  // Listed again: the tests read the lists and the preferences from the client.
  return initNotifications(bindings, {
    flashKey,
    parts: [...allParts(options), inbox(), preferences()],
  }) as FullClient
}

export interface RecordedRequest {
  method: 'get' | 'post' | 'delete'
  url: string
  data: Record<string, unknown> | undefined
  headers: Record<string, string>
}

export type FakeBindings = InertiaBindings & {
  emitFlash(flash: Record<string, unknown>): void
  emitPage(props: Record<string, unknown>, source?: PageSource): void
  emitHttpResponse(res: HttpResponseLike): void
  /** Like Inertia's dispatch: `false` when a listener cancelled the default (the error dialog). */
  emitHttpException(res: HttpResponseLike): boolean
  /** A request through Inertia's http client failed (not one of ours). */
  emitRequestFailure(failure: RequestFailure): void
  requests: RecordedRequest[]
  visits: Array<{ url: string } & Parameters<InertiaBindings['visit']>[1]>
  respond(fn: (req: RecordedRequest) => HttpResponseLike | Promise<HttpResponseLike>): void
  /** Live flash, page, response and error listeners, to check that disposers ran. */
  listenerCount(): number
}

/**
 * In-memory stand-in for the Inertia bindings: records every request and
 * visit, and lets a test push flash, page and response events by hand.
 * Requests answer 200 with an empty object until `respond` says otherwise.
 */
export function fakeBindings(): FakeBindings {
  const flash = new Set<(flash: Record<string, unknown>) => void>()
  const page = new Set<(props: Record<string, unknown>, source: PageSource) => void>()
  const responses = new Set<(res: HttpResponseLike) => void>()
  const exceptions = new Set<(res: HttpResponseLike) => boolean | void>()
  const failures = new Set<(failure: RequestFailure) => void>()
  let responder: (req: RecordedRequest) => HttpResponseLike | Promise<HttpResponseLike> = () => ({
    status: 200,
    headers: {},
    data: {},
  })

  function subscribe<T>(set: Set<T>, listener: T) {
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  const fake: FakeBindings = {
    requests: [],
    visits: [],
    onFlash: (listener) => subscribe(flash, listener),
    onPage: (listener) => subscribe(page, listener),
    onHttpResponse: (listener) => subscribe(responses, listener),
    onHttpException: (listener) => subscribe(exceptions, listener),
    onRequestFailure: (listener) => subscribe(failures, listener),
    visit(url, opts) {
      fake.visits.push({ url, ...opts })
    },
    async request(method, url, data, headers = {}) {
      const req = { method, url, data, headers }
      fake.requests.push(req)
      return responder(req)
    },
    emitFlash: (value) => flash.forEach((listener) => listener(value)),
    emitPage: (props, source = 'server') => page.forEach((listener) => listener(props, source)),
    emitHttpResponse: (res) => responses.forEach((listener) => listener(res)),
    emitHttpException: (res) => ![...exceptions].map((listener) => listener(res)).includes(false),
    emitRequestFailure: (failure) => failures.forEach((listener) => listener(failure)),
    respond(fn) {
      responder = fn
    },
    listenerCount: () => flash.size + page.size + responses.size + exceptions.size + failures.size,
  }
  return fake
}

/**
 * Manual clock and timers for the toast store: `advance` fires due timers in
 * order, and `pending()` tells whether any timer is left behind.
 */
export function fakeClock() {
  let time = 0
  let next = 1
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => time,
    setTimer: (fn: () => void, ms: number) => {
      const id = next++
      timers.set(id, { at: time + ms, fn })
      return id
    },
    clearTimer: (h: unknown) => void timers.delete(h as number),
    advance(ms: number) {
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
    pending: () => timers.size,
  }
}
