import type {
  HttpResponseLike,
  InertiaBindings,
  PageSource,
} from '../../src/client/core/inertia.ts'

export interface RecordedRequest {
  method: 'get' | 'post'
  url: string
  data: Record<string, unknown> | undefined
  headers: Record<string, string>
}

export type FakeBindings = InertiaBindings & {
  emitFlash(flash: Record<string, unknown>): void
  emitPage(props: Record<string, unknown>, source?: PageSource): void
  emitHttpResponse(res: HttpResponseLike): void
  requests: RecordedRequest[]
  visits: Array<{ url: string; method?: string; data?: Record<string, unknown> | null }>
  respond(fn: (req: RecordedRequest) => HttpResponseLike | Promise<HttpResponseLike>): void
  /** Live flash, page and response listeners, to check that disposers ran. */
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
    respond(fn) {
      responder = fn
    },
    listenerCount: () => flash.size + page.size + responses.size,
  }
  return fake
}
