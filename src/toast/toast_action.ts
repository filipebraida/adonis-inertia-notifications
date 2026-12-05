// Adapted from inertiaui/notifications (src/ToastAction.php), MIT, © Protone Media B.V.

import { sanitizeUrl } from '../http/safe_url.js'
import { translate, type Translator } from '../i18n.js'
import { resolveRouteUrl, type RouteArguments, type RouteName } from '../registry.js'
import type { ActionData, JsonObject, StoredActionData } from '../types.js'

type Method = ActionData['method']

/**
 * Every field of an action with its default. Actions stored by older
 * versions lack the newer fields, so the inbox serializer fills them from
 * here and the client always receives the same shape.
 */
export const ACTION_DEFAULTS: Omit<ActionData, 'label'> = Object.freeze({
  url: null,
  method: 'get',
  data: null,
  external: false,
  newTab: false,
  event: null,
  payload: null,
  preserveScroll: null,
  preserveState: null,
  only: null,
  keepOpen: false,
  altText: null,
  result: null,
})

type Values = Record<string, unknown>

/**
 * A button or link attached to an inbox item or a toast. Its texts (label,
 * altText, result) are translation keys or literals with `{placeholders}`,
 * like titles: a toast translates them when it is delivered (`serialize`),
 * an inbox item stores them raw with their values (`toStored`) and the
 * serializer translates them when the item is read.
 */
export class ToastAction {
  #data: ActionData
  #values: { label: Values; altText: Values; result: Values }

  private constructor(label: string, values: Values) {
    this.#data = { label, ...ACTION_DEFAULTS }
    this.#values = { label: { ...values }, altText: {}, result: {} }
  }

  static make(label: string, values: Values = {}): ToastAction {
    return new ToastAction(label, values)
  }

  #request(method: Method, href: string, data?: Record<string, unknown>): this {
    this.#data.method = method
    this.#data.url = href
    // Stored and sent as JSON, whatever the caller's object type says.
    this.#data.data = (data as JsonObject | undefined) ?? null
    return this
  }

  url(href: string): this {
    return this.#request('get', href)
  }

  /** Like `url()`, from a route name, resolved when the action is built. */
  toRoute<Name extends RouteName>(...args: RouteArguments<Name>): this {
    return this.url(resolveRouteUrl(args))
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
    this.#data.payload = (payload as JsonObject | undefined) ?? null
    return this
  }

  /**
   * Keeps the page's scroll position after the Inertia visit. Unset, the
   * client picks the default for the method; `false` overrides it.
   */
  preserveScroll(flag = true): this {
    this.#data.preserveScroll = flag
    return this
  }

  /** Keeps the page's local state (form input) after the Inertia visit; see `preserveScroll`. */
  preserveState(flag = true): this {
    this.#data.preserveState = flag
    return this
  }

  /** A partial reload: the visit fetches only these props. */
  only(props: string[]): this {
    this.#data.only = [...props]
    return this
  }

  /** The toast stays open after the action ran, instead of closing. */
  keepOpen(flag = true): this {
    this.#data.keepOpen = flag
    return this
  }

  /**
   * Tells screen reader users how to do the same without the toast, such
   * as "Undo from the Trash page": a toast may close before they reach it.
   */
  altText(text: string | null, values: Values = {}): this {
    this.#data.altText = text
    this.#values.altText = text === null ? {} : { ...values }
    return this
  }

  /**
   * What a notification shows in place of its actions once this action
   * succeeds, such as "Approved".
   */
  result(text: string | null, values: Values = {}): this {
    this.#data.result = text
    this.#values.result = text === null ? {} : { ...values }
    return this
  }

  /**
   * The wire shape, with the texts resolved by the translator (`ctx.i18n`);
   * without one, placeholders are only filled in. An unsafe url
   * (`javascript:`, `//host`, ...) is dropped here, so neither a toast nor
   * a stored inbox action can ever carry one to the client.
   */
  serialize(translator: Translator = null): ActionData {
    const { label, altText, result } = this.#data
    return {
      ...this.#data,
      label: translate(label, this.#values.label, translator),
      altText: altText === null ? null : translate(altText, this.#values.altText, translator),
      result: result === null ? null : translate(result, this.#values.result, translator),
      url: sanitizeUrl(this.#data.url),
      only: this.#data.only ? [...this.#data.only] : null,
    }
  }

  /**
   * What an inbox item stores: the texts untranslated, with their values,
   * so each reader gets them in their own locale. The url is vetted here
   * and again when the item is read.
   */
  toStored(): StoredActionData {
    return {
      ...this.#data,
      url: sanitizeUrl(this.#data.url),
      only: this.#data.only ? [...this.#data.only] : null,
      values: {
        label: { ...this.#values.label },
        altText: { ...this.#values.altText },
        result: { ...this.#values.result },
      },
    }
  }

  /** Without a translator; no argument, since `JSON.stringify` passes the key. */
  toJSON(): ActionData {
    return this.serialize(null)
  }
}
