import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

import { E_INBOX_INVALID_MESSAGE } from '../errors.js'
import { resolveRouteUrl, type RouteArguments, type RouteName } from '../registry.js'
import { checkFieldLengths } from './inbox_query.js'
import {
  INBOX_VERDICT,
  IS_MARKED_LOCKED,
  IS_MARKED_NO_HOLD,
  MARK_CRITICAL,
  MARK_INBOX_VERDICT,
  MARK_LOCKED,
  MARK_NO_HOLD,
  MARK_SEND_BUILDERS,
  MARK_SEND_ID,
  SEND_BUILDERS,
  type InboxVerdict,
} from './internal.js'
import type { InboxData, NotifiableRef, ToastType } from '../types.js'
import type { ToastAction } from '../toast/toast_action.js'

/** The longest window of `collapse()`: 366 days, as the snooze. */
const MAX_COLLAPSE_MINUTES = 366 * 24 * 60

/** The longest wait of `unlessReadWithin()`: a week, in minutes. */
export const MAX_READ_WITHIN_MINUTES = 7 * 24 * 60

/**
 * Who is behind a notification. `key` tells two actors apart when
 * notifications collapse (a user id, say); without it the name does.
 */
type Actor = { name: string; avatar?: string | null; key?: string | null }
type ActorSource = Actor | { toInboxActor(): Actor }

/**
 * Describes the content of an inbox notification. A pure builder: the
 * Facteur channel reads the getters and writes the row. Category, group and
 * type are columns of the row, so they stay out of `InboxData`.
 */
export class InboxMessage {
  #data: InboxData
  #type: string | null = null
  #category: string | null = null
  #group: string | null = null
  #key: string | null = null
  #once: string | null = null
  #quiet = false
  #mention = false
  #critical = false
  #push = false
  #inboxVerdict: InboxVerdict | null = null
  #locked = false
  #noHold = false
  #sendId: string | null = null
  #sendBuilders: { target: NotifiableRef; builders: string[] } | null = null
  #actorKey: string | null = null
  #collapseMinutes: number | null = null
  #readWithin: number | null = null
  #waiting: string[] = []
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
   * Like `url()`, from a route name. Resolved now and stored as a link, so it
   * survives a rename of the route but keeps the old path if the pattern changes.
   */
  toRoute<Name extends RouteName>(...args: RouteArguments<Name>): this {
    return this.url(resolveRouteUrl(args))
  }

  action(a: ToastAction): this {
    // Texts stay untranslated: they are translated on read, in the reader's locale.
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

  /**
   * `{ name, avatar?, key? }`, or any object with `toInboxActor()`. The key
   * (`name:<name>` by default) only tells actors apart when notifications
   * collapse; it is not stored.
   */
  actor(a: ActorSource): this {
    const actor = 'toInboxActor' in a ? a.toInboxActor() : a
    this.#data.actor = { name: actor.name, avatar: actor.avatar ?? null }
    this.#actorKey = actor.key ?? `name:${actor.name}`
    return this
  }

  category(c: string): this {
    this.#category = c
    return this
  }

  /**
   * The thread the notification belongs to (muting, collapsing). At most 255
   * characters; a longer one throws `E_INBOX_FIELD_TOO_LONG`.
   */
  group(g: string): this {
    checkFieldLengths({ group: g })
    this.#group = g
    return this
  }

  /**
   * Replaces the recipient's notification with the same key: it comes back
   * on top, unread, under a new id. A row stored with `once()` alone under
   * the same string is not replaced (the send is skipped). To edit in
   * place, use `inbox.update(target, key, ...)`.
   */
  key(k: string): this {
    this.#key = k
    return this
  }

  /**
   * Sends this only once per recipient. Alone: skipped when any of the
   * recipient's notifications has this key. With `key()`: skipped when the
   * keyed notification was already replaced by a send with this once key.
   * The key is used up even when the recipient switched the inbox off for
   * the category (a hidden row holds it).
   */
  once(k: string): this {
    this.#once = k
    return this
  }

  /**
   * Collapses the recipient's notifications of the same `group()` sent
   * within `minutes` of the first into one item ("Sophie and 3 others"),
   * which comes back on top, unread, under a new id with each delivery.
   * The window is not extended by later ones. At most 366 days. Needs
   * `group()` and cannot be combined with `key()` or `once()`
   * (`store()` throws `E_INBOX_INVALID_MESSAGE`).
   */
  collapse(minutes: number = 60): this {
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > MAX_COLLAPSE_MINUTES) {
      throw new RangeError(
        `collapse: \`minutes\` must be a positive number of at most ${MAX_COLLAPSE_MINUTES} (366 days)`
      )
    }
    this.#collapseMinutes = minutes
    return this
  }

  /**
   * Sends `channels` (Facteur channel names, `'push'` for the web push of
   * `push()`) only if the recipient has not read the notification after
   * `minutes` (1 to 10 080): the inbox stores it at once, the channels wait.
   * Needs `digests` in the config, `withInboxRules()` on the class and its
   * name in `digests.redeliver`; without them the channel goes out at once
   * and the logger says why. A critical message or a locked category never
   * waits, and neither can the inbox itself (`E_INBOX_INVALID_MESSAGE`).
   * A second call replaces the first.
   */
  unlessReadWithin(minutes: number, channels: string[]): this {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_READ_WITHIN_MINUTES) {
      throw new E_INBOX_INVALID_MESSAGE([
        `unlessReadWithin: \`minutes\` must be a whole number from 1 to ${MAX_READ_WITHIN_MINUTES} (a week)`,
      ])
    }
    if (
      !Array.isArray(channels) ||
      channels.length === 0 ||
      !channels.every((channel) => typeof channel === 'string' && channel !== '')
    ) {
      throw new E_INBOX_INVALID_MESSAGE([
        'unlessReadWithin: `channels` must be a non-empty list of channel names',
      ])
    }
    if (channels.includes('inbox')) {
      throw new E_INBOX_INVALID_MESSAGE([
        'unlessReadWithin: the inbox channel cannot wait for the notification to be read',
      ])
    }
    this.#readWithin = minutes
    this.#waiting = [...new Set(channels)]
    return this
  }

  /** The minutes `channel` waits for the notification to be read, `null` when it sends at once. */
  getReadDelay(channel: string): number | null {
    return this.#waiting.includes(channel) ? this.#readWithin : null
  }

  /** The channels that wait for the notification to be read (`unlessReadWithin()`). */
  getWaitingChannels(): string[] {
    return [...this.#waiting]
  }

  with(meta: Record<string, unknown>): this {
    this.#data.meta = { ...this.#data.meta, ...meta }
    return this
  }

  toast(t: ToastType): this {
    this.#data.toast = t
    return this
  }

  /**
   * Stores the item and announces it quietly: the bell counts it and the
   * list shows it, with no toast and no `onArrival`.
   */
  quiet(): this {
    this.#quiet = true
    return this
  }

  /** The notification is about the recipient themselves (a mention, a reply): it reaches them in a muted thread. */
  mention(flag: boolean = true): this {
    this.#mention = flag
    return this
  }

  type(id: string): this {
    this.#type = id
    return this
  }

  /**
   * Also sends a web push to the recipient's devices, once the item is stored
   * and committed. Not sent when it arrives quietly, when the recipient
   * switched the category off for push, or while `push` is not configured.
   * A critical message or a locked category pushes during a pause.
   */
  push(on: boolean = true): this {
    this.#push = on
    return this
  }

  /**
   * Derives type and category from the Facteur notification class. An
   * explicit `.type()` or `.category()` wins, in any order. Facteur's
   * `critical` is read too: a critical notification also goes through a
   * muted thread.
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

  /** The window of `collapse()` in minutes, or `null` when the message does not collapse. */
  getCollapseMinutes(): number | null {
    return this.#collapseMinutes
  }

  /** What tells the actor apart from others: its `key`, else `name:<name>`; `null` without one. */
  getActorKey(): string | null {
    return this.#data.actor === null ? null : this.#actorKey
  }

  getKey(): string | null {
    return this.#key
  }

  getOnce(): string | null {
    return this.#once
  }

  isQuiet(): boolean {
    return this.#quiet
  }

  /** Whether `push()` asked for a web push. */
  wantsPush(): boolean {
    return this.#push
  }

  isMention(): boolean {
    return this.#mention
  }

  /** Read from Facteur's `static options.critical` by `from()` (and by `withInboxRules()`). */
  isCritical(): boolean {
    return this.#critical
  }

  /** @internal `withInboxRules()` marks a critical class's message (never unsets). */
  [MARK_CRITICAL](): this {
    this.#critical = true
    return this
  }

  /** @internal The owner's `inbox` verdict recorded by `withInboxRules()` (see {@link InboxVerdict}). */
  [MARK_INBOX_VERDICT](
    target: NotifiableRef,
    allowed: boolean,
    holdsOnce = false,
    push?: boolean
  ): this {
    this.#inboxVerdict = {
      target: { ...target },
      allowed,
      holdsOnce,
      ...(push === undefined ? {} : { push }),
    }
    return this
  }

  /** @internal What {@link MARK_INBOX_VERDICT} recorded, or `null`. */
  [INBOX_VERDICT](): InboxVerdict | null {
    return this.#inboxVerdict
  }

  /** @internal `withInboxRules()` resolved a locked category for this send. */
  [MARK_LOCKED](): this {
    this.#locked = true
    return this
  }

  /** @internal Whether {@link MARK_LOCKED} was set. */
  [IS_MARKED_LOCKED](): boolean {
    return this.#locked
  }

  /** @internal Sent by a `withInboxRules(Base, { hold: false })` class: nothing waits. */
  [MARK_NO_HOLD](): this {
    this.#noHold = true
    return this
  }

  /** @internal Whether {@link MARK_NO_HOLD} was set. */
  [IS_MARKED_NO_HOLD](): boolean {
    return this.#noHold
  }

  /** @internal `withInboxRules()` minted this send's id (see {@link MARK_SEND_ID}). */
  [MARK_SEND_ID](id: string): this {
    this.#sendId = id
    return this
  }

  /** @internal `withInboxRules()` named the builders this send runs for `target` (see {@link MARK_SEND_BUILDERS}). */
  [MARK_SEND_BUILDERS](target: NotifiableRef, builders: readonly string[]): this {
    this.#sendBuilders = { target: { ...target }, builders: [...builders] }
    return this
  }

  /** @internal What {@link MARK_SEND_BUILDERS} recorded, or `null`. */
  [SEND_BUILDERS](): { target: NotifiableRef; builders: readonly string[] } | null {
    return this.#sendBuilders
  }

  /** @internal The id {@link MARK_SEND_ID} recorded, or `null`. */
  getSendId(): string | null {
    return this.#sendId
  }

  getTransaction(): TransactionClientContract | null {
    return this.#trx
  }

  toData(): InboxData {
    // JSON round trip, as the destination is a JSON column: toJSON is honoured, functions dropped.
    return JSON.parse(JSON.stringify(this.#data))
  }
}
