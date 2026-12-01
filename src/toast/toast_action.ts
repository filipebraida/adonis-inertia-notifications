import { sanitizeUrl } from '../http/safe_url.js'
import { routeUrl, type RouteUrlBuilder } from '../registry.js'
import type { ActionData } from '../types.js'

type Method = ActionData['method']

/**
 * A button or link attached to an inbox item or a toast. It serializes to the
 * same `ActionData` shape the frontend receives, so both reuse `toJSON()`
 * without any conversion.
 */
export class ToastAction {
  #data: ActionData

  private constructor(label: string) {
    this.#data = {
      label,
      url: null,
      method: 'get',
      data: null,
      external: false,
      newTab: false,
      event: null,
      payload: null,
    }
  }

  static make(label: string): ToastAction {
    return new ToastAction(label)
  }

  #request(method: Method, href: string, data?: Record<string, unknown>): this {
    this.#data.method = method
    this.#data.url = href
    this.#data.data = data ?? null
    return this
  }

  url(href: string): this {
    return this.#request('get', href)
  }

  /** Like `url()`, from a route name, resolved when the action is built. */
  toRoute(...args: Parameters<RouteUrlBuilder>): this {
    return this.url(routeUrl(...args))
  }

  post(href: string, data?: Record<string, unknown>): this {
    return this.#request('post', href, data)
  }

  put(href: string, data?: Record<string, unknown>): this {
    return this.#request('put', href, data)
  }

  patch(href: string, data?: Record<string, unknown>): this {
    return this.#request('patch', href, data)
  }

  delete(href: string, data?: Record<string, unknown>): this {
    return this.#request('delete', href, data)
  }

  /** A full browser navigation instead of an Inertia visit. */
  external(): this {
    this.#data.external = true
    return this
  }

  openUrlInNewTab(): this {
    this.#data.newTab = true
    return this
  }

  /** Handled on the client: dispatches an event instead of navigating. */
  event(name: string, payload?: Record<string, unknown>): this {
    this.#data.event = name
    this.#data.payload = payload ?? null
    return this
  }

  /**
   * An unsafe url (`javascript:`, `//host`, ...) is dropped here, so neither
   * a toast nor a stored inbox action can ever carry one to the client.
   */
  toJSON(): ActionData {
    return { ...this.#data, url: sanitizeUrl(this.#data.url) }
  }
}
