import { TOASTS_HEADER, type ToastData } from '../wire.js'

/**
 * What the helpers read from a response. A `@japa/api-client` `ApiResponse`
 * fits (its `headers()` and `body()` are methods), and so does a plain
 * `{ headers, body }` object. Nothing here imports the client or the
 * assertion library: this entry runs in Node test processes only.
 */
export interface ToastResponse {
  headers: (() => Record<string, unknown>) | Record<string, unknown>
  body?: (() => unknown) | unknown
}

/** The only part of `@japa/assert` the helpers use: `assert.fail(message)`. */
export interface ToastAssert {
  fail(message: string): unknown
}

/** A subset of a toast: objects match on the listed keys, arrays element by element. */
export type ToastMatcher = DeepPartial<ToastData>
type DeepPartial<T> = T extends readonly (infer U)[]
  ? readonly DeepPartial<U>[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T

export interface ReadToastsOptions {
  /** The app's `flashKey`, when it changed it. Defaults to `notifications`. */
  flashKey?: string
}

function lookup(headers: Record<string, unknown>, name: string): string | undefined {
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue
    const first = Array.isArray(value) ? value[0] : value
    return typeof first === 'string' ? first : undefined
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Inverse of the middleware: base64 of the UTF-8 JSON of a `ToastData[]`. */
function fromHeader(value: string): ToastData[] {
  const decoded: unknown = JSON.parse(Buffer.from(value, 'base64').toString('utf8'))
  return Array.isArray(decoded) ? (decoded as ToastData[]) : []
}

/**
 * The toasts of an Inertia page object, wherever the app's InertiaMiddleware
 * put them: the page's `flash` (Inertia 3), `props.flash`, or the object
 * itself, which is what `flashToasts(ctx)` returns.
 */
function fromBody(body: unknown, key: string): ToastData[] {
  let value = body
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return []
    }
  }
  if (!isRecord(value)) return []
  const props = isRecord(value.props) ? value.props : undefined
  for (const holder of [value.flash, props?.flash, value]) {
    if (!isRecord(holder)) continue
    const found = holder[key]
    if (isRecord(found) && Array.isArray(found.toasts)) return found.toasts as ToastData[]
  }
  return []
}

/**
 * Every toast a response delivered: the `X-Notifications-Toasts` header of a
 * JSON response, plus the flash of an Inertia page (request it with
 * `X-Inertia: true` so the body is the page object). A toast that was
 * flashed by a redirect shows on the response of the next rendered page.
 */
export function readToasts(response: ToastResponse, options: ReadToastsOptions = {}): ToastData[] {
  const headers =
    (typeof response.headers === 'function' ? response.headers() : response.headers) ?? {}
  const body = typeof response.body === 'function' ? response.body() : response.body
  const header = lookup(headers, TOASTS_HEADER)
  return [
    ...(header ? fromHeader(header) : []),
    ...fromBody(body, options.flashKey ?? 'notifications'),
  ]
}

function matches(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, index) => matches(actual[index], item))
    )
  }
  if (isRecord(expected)) {
    return isRecord(actual) && Object.entries(expected).every(([k, v]) => matches(actual[k], v))
  }
  return Object.is(actual, expected)
}

const describe = (toasts: ToastData[]) =>
  toasts.length === 0 ? 'none' : toasts.map((toast) => JSON.stringify(toast)).join(', ')

/**
 * Fails unless one of the response's toasts matches: a subset of its fields
 * (objects and `actions` compared by the listed keys), or a predicate.
 *
 *   assertToast(assert, response, { type: 'success', title: 'Saved' })
 */
export function assertToast(
  assert: ToastAssert,
  response: ToastResponse,
  expected: ToastMatcher | ((toast: ToastData) => boolean),
  options: ReadToastsOptions = {}
): void {
  const toasts = readToasts(response, options)
  const found = toasts.some((toast) =>
    typeof expected === 'function' ? expected(toast) : matches(toast, expected)
  )
  if (found) return
  const wanted =
    typeof expected === 'function' ? 'a toast accepted by the predicate' : JSON.stringify(expected)
  const message = `Expected a toast matching ${wanted}, got: ${describe(toasts)}`
  assert.fail(message)
  throw new Error(message)
}

/** Fails if the response delivered any toast. */
export function assertNoToasts(
  assert: ToastAssert,
  response: ToastResponse,
  options: ReadToastsOptions = {}
): void {
  const toasts = readToasts(response, options)
  if (toasts.length === 0) return
  const message = `Expected no toasts, got: ${describe(toasts)}`
  assert.fail(message)
  throw new Error(message)
}
