import type { http as InertiaHttp, router as InertiaRouter } from '@inertiajs/core'

/**
 * A response as the rest of the client sees it: header names lowercased
 * and the body parsed (on first read), whatever HTTP client Inertia is using.
 */
export interface HttpResponseLike {
  status: number
  headers: Record<string, string>
  data: unknown
}

/**
 * The few things the client core needs from Inertia. Going through this
 * interface keeps the core testable without a browser router and keeps
 * every Inertia-specific detail in one file.
 */
/**
 * Where a page's props came from. Only a `server` page is a fresh answer:
 * a `client` visit (`router.push`/`replace`, `replaceProp`) reuses the props
 * already in memory, and a `history` entry or a prefetch `cached` page was
 * rendered some time ago.
 */
export type PageSource = 'server' | 'client' | 'history' | 'cached'

/** A failed request: an error status, or no answer at all. `url` as the client reported it. */
export type RequestFailure =
  | { type: 'response'; url: string | null; response: HttpResponseLike }
  | { type: 'network'; url: string | null }

/** `true`/`false`, or decided per page once the visit's answer is known. */
export type PreserveOption = boolean | ((page: { url: string }) => boolean)

/** The slice of Inertia's visit options the client uses (`@inertiajs/core` 3.11 names). */
export interface VisitOptions {
  method?: string
  data?: Record<string, unknown> | null
  preserveScroll?: PreserveOption
  preserveState?: PreserveOption
  /** Partial reload: only these props are fetched again. */
  only?: string[]
  onSuccess?: (page: unknown) => void
  /** Runs after every visit, also a failed or cancelled one. */
  onFinish?: () => void
}

export interface InertiaBindings {
  onFlash(listener: (flash: Record<string, unknown>) => void): () => void
  /**
   * Fires with the page props after every navigation (including the
   * initial one, when subscribed before Inertia fires it) and after every
   * successful visit, partial reloads included.
   */
  onPage(listener: (props: Record<string, unknown>, source: PageSource) => void): () => void
  /** Every response that goes through Inertia's http client, errors included. */
  onHttpResponse(listener: (res: HttpResponseLike) => void): () => void
  /**
   * A visit got an answer Inertia would show in its error dialog: an error
   * status, or a response that is not an Inertia page. Return `false` to
   * cancel the default (the dialog, or rendering an Inertia error page).
   * Router event: requests made with `request()` never fire it.
   */
  onHttpException(listener: (res: HttpResponseLike) => boolean | void): () => void
  /**
   * A request through Inertia's http client failed: visits, `useHttp` and
   * the `http` helpers alike, but never the requests made with `request()`
   * (the inbox's own). Cancellations and errors other than an error status
   * or a real network failure are left out. Reported a macrotask after the
   * failure, once `request()` has had the chance to claim it.
   */
  onRequestFailure(listener: (failure: RequestFailure) => void): () => void
  visit(url: string, opts: VisitOptions): void
  request(
    method: 'get' | 'post',
    url: string,
    data?: Record<string, unknown>,
    headers?: Record<string, string>
  ): Promise<HttpResponseLike>
}

type VisitMethod = 'get' | 'post' | 'put' | 'patch' | 'delete'

interface RawResponse {
  status: number
  headers: Record<string, string>
  data: unknown
}

interface PageLike {
  props: Record<string, unknown>
}

/** Inertia's cancelable events: `defaultPrevented` once a listener returned `false`. */
interface CancelableEvent<D> {
  detail: D
  defaultPrevented: boolean
}

/**
 * The slices of Inertia 3's `router` and `http` we use, as declared in
 * `@inertiajs/core/types/{router,http,types}.d.ts`. Inertia's own `.d.ts`
 * files use extensionless relative imports, which this package's NodeNext
 * resolution cannot follow (they degrade to `any`), so we narrow to these
 * shapes to keep the adapter type-checked. Apps resolving with `bundler`
 * still see the real types on the public signature.
 */
interface RouterLike {
  on(type: 'flash', cb: (event: { detail: { flash: unknown } }) => void): () => void
  // A callback returning `false` makes Inertia call preventDefault()
  // (`onGlobalEvent` in @inertiajs/core 3.11).
  on(
    type: 'httpException',
    cb: (event: CancelableEvent<{ response: RawResponse }>) => boolean | void
  ): () => void
  on(
    type: 'navigate' | 'success' | 'clientVisit',
    cb: (event: { detail: { page: PageLike; type?: string; cached?: boolean } }) => void
  ): () => void
  visit(
    url: string,
    options: {
      method: VisitMethod
      data?: Record<string, unknown>
      preserveScroll?: PreserveOption
      preserveState?: PreserveOption
      only?: string[]
      onSuccess?: (page: unknown) => void
      onFinish?: () => void
    }
  ): void
}

interface HttpLike {
  getClient(): {
    request(config: {
      method: 'get' | 'post'
      url: string
      data?: unknown
      params?: Record<string, unknown>
      headers?: Record<string, unknown>
    }): Promise<RawResponse>
  }
  onResponse(handler: (response: RawResponse) => RawResponse | Promise<RawResponse>): () => void
  onError(handler: (error: unknown) => void | Promise<void>): () => void
}

/**
 * Inertia's XHR client already lowercases header names, but a custom
 * client (the axios adapter, an app's own) may not, so we do it again.
 *
 * The body is parsed on first read and cached: every Inertia response
 * (whole pages included) reaches the response listeners, and the toast
 * listener only needs the headers.
 */
function normalize(res: RawResponse): HttpResponseLike {
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(res.headers ?? {})) {
    headers[name.toLowerCase()] = value
  }
  let parsed = false
  let body: unknown
  return {
    status: res.status,
    headers,
    get data() {
      if (!parsed) {
        body = parseBody(res.data)
        parsed = true
      }
      return body
    },
  }
}

/** Inertia 3 hands the body over as text; non-JSON text is kept as is. */
function parseBody(data: unknown): unknown {
  if (typeof data !== 'string') return data ?? null
  if (data.trim() === '') return null
  try {
    return JSON.parse(data)
  } catch {
    return data
  }
}

/**
 * Inertia's client rejects with `HttpResponseError` on >= 400. We check its
 * shape rather than `instanceof`, so a second copy of @inertiajs/core in the
 * app's bundle does not break the check.
 */
function responseOf(error: unknown): RawResponse | null {
  if (typeof error !== 'object' || error === null || !('response' in error)) return null
  const response = (error as { response: unknown }).response
  if (typeof response !== 'object' || response === null || !('status' in response)) return null
  return response as RawResponse
}

/**
 * What a client error says about the request, or null for what is not a
 * failed request: a cancellation (`ERR_CANCELLED`) or any other error.
 * Checked by shape (`HttpResponseError` and `HttpNetworkError` in Inertia
 * 3.11 carry `code`, `url` and, for a response, `response`).
 */
function failureOf(error: unknown): RequestFailure | null {
  if (typeof error !== 'object' || error === null) return null
  const { code, url } = error as { code?: unknown; url?: unknown }
  if (code === 'ERR_CANCELLED') return null
  const where = typeof url === 'string' ? url : null
  const response = responseOf(error)
  if (response) return { type: 'response', url: where, response: normalize(response) }
  if (code === 'ERR_NETWORK') return { type: 'network', url: where }
  return null
}

/**
 * A listener bug must not break Inertia's own request pipeline, so its
 * error is reported (as an uncaught error would be) instead of thrown.
 */
function safely(fn: () => void) {
  try {
    fn()
  } catch (error) {
    if (typeof globalThis.reportError === 'function') globalThis.reportError(error)
    else console.error(error)
  }
}

/**
 * Adapts Inertia 3's `router` and `http` to `InertiaBindings`. Nothing is
 * touched until a method is called, so this is safe to call during SSR.
 *
 * Inertia 3 has no public getter for the current page: the initial page
 * arrives through the `navigate` event (`type: 'initial'`), fired after
 * `createInertiaApp` mounts. Subscribers registered after that must read
 * the initial props from the app (`usePage`) themselves.
 */
export function createInertiaBindings(
  inertiaRouter: typeof InertiaRouter,
  inertiaHttp: typeof InertiaHttp
): InertiaBindings {
  const router = inertiaRouter as unknown as RouterLike
  const http = inertiaHttp as unknown as HttpLike
  /** Errors of the requests made with `request()`. */
  const own = new WeakSet<object>()
  return {
    onFlash(listener) {
      return router.on('flash', (event) => {
        listener((event.detail.flash ?? {}) as Record<string, unknown>)
      })
    },

    onPage(listener) {
      // A regular visit fires `navigate` and then `success` with the same
      // page object; reporting it once spares listeners a duplicate. A
      // client-side visit (`router.push`/`replace`, `replaceProp`) fires
      // `clientVisit`, and no `navigate` at all when it replaces.
      let last: PageLike | null = null
      const emit = (page: PageLike, source: PageSource) => {
        if (page === last) return
        last = page
        listener(page.props, source)
      }
      const offNavigate = router.on('navigate', (event) => {
        // `type` exists since Inertia 3.11 (the package's floor). A back or
        // forward restores props saved in the history entry, and a
        // prefetched page comes from a cache: both may be old.
        const { page, type, cached } = event.detail
        emit(page, type === 'history' ? 'history' : cached ? 'cached' : 'server')
      })
      const offSuccess = router.on('success', (event) => emit(event.detail.page, 'server'))
      const offClient = router.on('clientVisit', (event) => emit(event.detail.page, 'client'))
      return () => {
        offNavigate()
        offSuccess()
        offClient()
      }
    },

    onHttpResponse(listener) {
      const offResponse = http.onResponse((response) => {
        safely(() => listener(normalize(response)))
        return response
      })
      // Error statuses skip the response handlers in Inertia 3 and go to
      // the error handlers instead; they can carry toasts too.
      const offError = http.onError((error) => {
        const response = responseOf(error)
        if (response) safely(() => listener(normalize(response)))
      })
      return () => {
        offResponse()
        offError()
      }
    },

    onHttpException(listener) {
      return router.on('httpException', (event) => {
        // An earlier listener (or the app's own) already handled it.
        if (event.defaultPrevented) return
        return listener(normalize(event.detail.response))
      })
    },

    onRequestFailure(listener) {
      const timers = new Set<ReturnType<typeof setTimeout>>()
      const off = http.onError((error) => {
        const failure = failureOf(error)
        if (!failure) return
        // Inertia runs the error handlers inside the client call, before it
        // rethrows the same error object to the caller. A request made with
        // `request()` claims that object in its catch, a few microtasks
        // later; a macrotask later the claim is settled either way. Telling
        // requests apart by error identity rather than by url keeps an app
        // request to the same url, at the same time, reported.
        const timer = setTimeout(() => {
          timers.delete(timer)
          if (!own.has(error as object)) safely(() => listener(failure))
        }, 0)
        timers.add(timer)
      })
      return () => {
        off()
        for (const timer of timers) clearTimeout(timer)
        timers.clear()
      }
    },

    visit(url, opts) {
      const { method, data, ...rest } = opts
      // Only the options that were set: Inertia's defaults apply to the rest.
      const extra = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
      router.visit(url, {
        method: (method ?? 'get').toLowerCase() as VisitMethod,
        data: data ?? undefined,
        ...extra,
      })
    },

    async request(method, url, data, headers = {}) {
      // Inertia's client sends the XSRF cookie back as a header, which is
      // why we use it instead of fetch.
      const config = {
        method,
        url,
        headers: { Accept: 'application/json', ...headers },
        ...(method === 'get' ? { params: data } : { data }),
      }
      try {
        return normalize(await http.getClient().request(config))
      } catch (error) {
        // Ours: kept out of onRequestFailure (the inbox reports its own
        // failures in its state).
        if (typeof error === 'object' && error !== null) own.add(error)
        // An error status is an answer, not a failure: the caller decides
        // what to do with it. Network errors and cancellations propagate.
        const response = responseOf(error)
        if (response) return normalize(response)
        throw error
      }
    },
  }
}
