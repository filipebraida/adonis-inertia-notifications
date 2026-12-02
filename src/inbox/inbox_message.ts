import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

import { routeUrl, type RouteUrlBuilder } from '../registry.js'
import type { InboxData, ToastType } from '../types.js'
import type { ToastAction } from '../toast/toast_action.js'

type Actor = { name: string; avatar?: string | null }
type ActorSource = Actor | { toInboxActor(): Actor }

/**
 * Describes the content of an inbox notification. It is a pure builder: the
 * Facteur channel reads the getters and writes the row, so nothing here
 * touches the database or the container. Category, group and type stay out
 * of `InboxData` because they are columns of the row, not part of the payload.
 */
export class InboxMessage {
  #data: InboxData
  #type: string | null = null
  #category: string | null = null
  #group: string | null = null
  #unique: { key: string; mode: 'key' | 'once' } | null = null
  #quiet = false
  #mention = false
  #critical = false
  #trx: TransactionClientContract | null = null

  private constructor(title: string, values: Record<string, unknown>) {
    this.#data = {
      title,
      titleValues: values,
      body: null,
      bodyValues: {},
      icon: null,
      image: null,
      url: null,
      actions: [],
      actor: null,
      toast: null,
      meta: {},
    }
  }

  static make(title: string, values: Record<string, unknown> = {}): InboxMessage {
    return new InboxMessage(title, values)
  }

  body(text: string, values: Record<string, unknown> = {}): this {
    this.#data.body = text
    this.#data.bodyValues = values
    return this
  }

  url(href: string): this {
    this.#data.url = href
    return this
  }

  /**
   * Like `url()`, from a route name. Resolved now and stored as a link, so
   * an old notification still opens after the route is renamed; the price
   * is that it keeps the old path if the route's pattern changes.
   */
  toRoute(...args: Parameters<RouteUrlBuilder>): this {
    return this.url(routeUrl(...args))
  }

  action(a: ToastAction): this {
    // Texts stay untranslated, with their values: they are translated when
    // the item is read, in the reader's locale.
    this.#data.actions.push(a.toStored())
    return this
  }

  actions(list: ToastAction[]): this {
    for (const a of list) this.action(a)
    return this
  }

  icon(name: string): this {
    this.#data.icon = name
    return this
  }

  image(src: string): this {
    this.#data.image = src
    return this
  }

  actor(a: ActorSource): this {
    const actor = 'toInboxActor' in a ? a.toInboxActor() : a
    this.#data.actor = { name: actor.name, avatar: actor.avatar ?? null }
    return this
  }

  category(c: string): this {
    this.#category = c
    return this
  }

  group(g: string): this {
    this.#group = g
    return this
  }

  /** Replaces the recipient's existing notification with the same key. */
  key(k: string): this {
    this.#unique = { key: k, mode: 'key' }
    return this
  }

  /** Skips the send when a notification with the same key already exists. */
  once(k: string): this {
    this.#unique = { key: k, mode: 'once' }
    return this
  }

  with(meta: Record<string, unknown>): this {
    this.#data.meta = { ...this.#data.meta, ...meta }
    return this
  }

  toast(t: ToastType): this {
    this.#data.toast = t
    return this
  }

  quiet(): this {
    this.#quiet = true
    return this
  }

  /**
   * The notification is about the recipient themselves (someone mentioned
   * them, replied to them): it reaches them in a thread they muted.
   */
  mention(flag: boolean = true): this {
    this.#mention = flag
    return this
  }

  type(id: string): this {
    this.#type = id
    return this
  }

  /**
   * Derives type and category from the Facteur notification class. Whatever
   * `.type()` or `.category()` already set is not overwritten, so the
   * explicit call always wins, in any order. Facteur's `critical` (which
   * bypasses the user's channel preferences) is read too: a critical
   * notification also goes through a muted thread.
   */
  from(notification: object): this {
    const ctor = notification.constructor as { name: string; options?: Record<string, any> }
    const options = ctor.options
    this.#type ??= options?.identifier ?? ctor.name
    this.#category ??= options?.category ?? null
    this.#critical ||= options?.critical === true
    return this
  }

  useTransaction(trx: TransactionClientContract): this {
    this.#trx = trx
    return this
  }

  getType(): string | null {
    return this.#type
  }

  getCategory(): string | null {
    return this.#category
  }

  getGroup(): string | null {
    return this.#group
  }

  getUniqueKey(): { key: string; mode: 'key' | 'once' } | null {
    return this.#unique
  }

  isQuiet(): boolean {
    return this.#quiet
  }

  isMention(): boolean {
    return this.#mention
  }

  /** Read from Facteur's `static options.critical` by `from()`. */
  isCritical(): boolean {
    return this.#critical
  }

  getTransaction(): TransactionClientContract | null {
    return this.#trx
  }

  toData(): InboxData {
    // The destination is a JSON column, so the copy follows JSON semantics:
    // it honours toJSON (a DateTime becomes ISO) and drops functions.
    return JSON.parse(JSON.stringify(this.#data))
  }
}
