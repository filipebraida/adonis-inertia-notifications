// Adapted from inertiaui/notifications (src/Listeners/ApplyDeliveryRules.php), MIT, © Protone Media
// B.V.
import app from '@adonisjs/core/services/app'
import type { Notification } from '@facteurjs/core/types'

import type { InboxTargets } from './inbox_channel.js'
import { inboxTargetOf } from './inbox_channel.js'
import { v7 } from 'uuid'

import { errorIds, whoOf, type HoldDecision } from '../digests/hold.js'
import { redeliveryProblem, redeliveryScope, type RedeliveryData } from '../digests/redelivery.js'
import {
  MARK_CRITICAL,
  MARK_INBOX_VERDICT,
  MARK_LOCKED,
  MARK_NO_HOLD,
  MARK_SEND_BUILDERS,
  MARK_SEND_ID,
  RULES_CLASS,
  builderOf,
  endsTransaction,
} from './internal.js'
import { isLockedCategory } from './preferences.js'
import { PUSH_CHANNEL } from '../define_config.js'
import type { NotifiableRef } from '../types.js'
import type { InboxManager } from './inbox_manager.js'
import { InboxMessage } from './inbox_message.js'

/** The options of {@link withInboxRules}. */
export interface InboxRulesOptions {
  /**
   * `false`: this class's channels are never held: its mail goes out at once,
   * whatever the person's digest frequency, pause or hours. The other rules
   * still apply (mute, `once()`, preferences, the quiet arrival). For a class
   * sent with its own mail target through `.via({ mail: {...} })`: the hold
   * cannot see that target, and a held mail goes to the owner's own address in
   * their digest.
   */
  hold?: boolean
}

/** Any Facteur notification class, abstract ones included (an app's own base). */
type NotificationBase = abstract new (...args: any[]) => Notification<any, any>

/** What the mixin reads off an instance: Facteur's fields, protected there. */
interface SendContext {
  notifiable:
    { id?: unknown; notificationTargets?(): { inbox?: Partial<InboxTargets> } } | undefined
  params: unknown
  tenantId: unknown
  asInboxMessage?: (ctx: unknown) => InboxMessage | null | Promise<InboxMessage | null>
  notificationCategory?: () => unknown
}

/** Facteur's static options the mixin reads. */
type NotificationOptions = { options?: { critical?: unknown; category?: unknown; name?: unknown } }

/**
 * Makes a Facteur notification follow the inbox's rules on every channel. A
 * send the inbox channel would skip (a muted thread, a `once()` key already
 * sent, a `key()` held by a `once()` row) is skipped whole, mail included; a
 * channel the recipient switched off for the category (preferences) is
 * skipped alone. Facteur has no hook for this, so it goes through the
 * class's `shouldSend()`.
 *
 * ```ts
 * export default class ReplyPosted extends withInboxRules(Notification<User, Params>) {
 *   asInboxMessage() { ... }
 *   asMailMessage() { ... }
 * }
 * ```
 *
 * - The base's `shouldSend()` runs first and its `false` wins; a class that
 *   defines its own must call `super.shouldSend()`.
 * - `asInboxMessage()` is called once per send, and the message is handed
 *   to the inbox channel.
 * - The check runs before the write (`manager.wouldStore()`), so two racing
 *   sends can both pass it while the inbox keeps one: other channels may
 *   send twice.
 * - The recipient is the notifiable's `inbox` target in the send's tenant.
 *   Facteur calls `shouldSend()` before it resolves channels, so a target
 *   given only through `.via({ inbox: {...} })` is not seen: only the inbox
 *   channel applies the rules then.
 * - A class with Facteur's `critical`, or a category the config marks
 *   `locked`, goes through a mute (and a pause) and reads no preferences.
 * - Preferences, after the mute and `once()` checks: one read of the
 *   recipient's choices per send, then each `as<Channel>Message()` of a
 *   channel switched off is replaced, on this instance, by one answering
 *   `null` (Facteur skips that channel). The inbox builder is never
 *   replaced: the inbox channel decides for the target it really stores for,
 *   reusing the recipient's verdict only for that same owner.
 *   - `shouldSend()` never answers `false` on preference grounds, because
 *     the mixin cannot see `.via()`. With every channel off nothing goes
 *     out, but Facteur still runs `afterSend()`.
 *   - The category is the class's `notificationCategory()`; `null` or
 *     `undefined` means no opinion and falls back to the inbox message's
 *     category, then to `static options.category`. One that throws is logged
 *     and preferences are skipped for that send. The class's category wins
 *     over the message's for the recipient's own inbox, so keep them equal.
 *   - Only categories of the preferences table are checked: no category, an
 *     unknown one, a locked one or `critical` always sends and reads nothing.
 *   - A `once()` send whose category is off for the inbox still uses up its
 *     key when the class has another channel: `store()` keeps a hidden row.
 *   - The read runs in the inbox message's transaction. A class with no
 *     inbox message cannot hand its transaction over: send it after the
 *     commit (on SQLite the read would wait forever).
 * - Holding, with `digests` in the config: the same read (`manager.holdPlan()`)
 *   says which channels of `digests.channels` to hold, for a message that is
 *   neither locked nor `critical`, when the person gets the category in a
 *   digest or is paused or outside their notification hours. Needs an inbox
 *   message and the notifiable's own inbox target, else it mails at once.
 *   Each held builder writes the held item (`manager.hold()`, in the
 *   message's transaction) and answers `null`; if the write fails the channel
 *   goes out at once and is logged. `withInboxRules(Base, { hold: false })`
 *   never holds. A send naming its own target for a held channel
 *   (`.via({ mail: {...} })`) goes out at once; this reads Facteur's
 *   `facteur:notification:sending` event on the app's emitter (as
 *   `@facteurjs/adonisjs` wires it), so where the event does not arrive use
 *   `{ hold: false }`.
 * - Waiting (`InboxMessage.unlessReadWithin()`): a waiting channel is held
 *   like the others, in the category's digest when the person gets one, else
 *   as a `redeliver` item that `inbox.digests.sendDue()` sends again when the
 *   wait ends, by `options.name` in `digests.redeliver`, through that channel
 *   only, unless the row was read, removed or replaced. It goes out at once
 *   (and is logged) without `digests`, for a class not listed there or whose
 *   params JSON changes, for a critical message or a locked category, for
 *   `{ hold: false }`, and without the notifiable's own inbox target.
 * - It fails open: if a check throws, the error is logged and the send goes
 *   on, on every channel.
 */
export function withInboxRules<T extends NotificationBase>(
  Base: T,
  options: InboxRulesOptions = {}
): T {
  const holds = options.hold !== false
  abstract class WithInboxRules extends Base {
    static readonly [RULES_CLASS] = true

    async afterSend(): Promise<void> {
      // Runs only for a send `shouldSend()` let through, which tells the
      // redelivery sender it was not refused.
      const scope = redeliveryScope.getStore()
      if (scope !== undefined && this.constructor === scope.notification) scope.reached = true
      await super.afterSend()
    }

    async shouldSend(): Promise<boolean> {
      // A redelivery after an `unlessReadWithin()` wait: decided already, and
      // only the first instance of the class counts.
      const scope = redeliveryScope.getStore()
      const again =
        scope !== undefined && !scope.used && this.constructor === scope.notification ? scope : null
      if (again !== null) again.used = true
      if ((await super.shouldSend()) === false) {
        // The app's own decision: the sender drops the item.
        if (again !== null) again.refused = true
        return false
      }
      if (again !== null) return true
      const seen: Seen = { target: null }
      try {
        return await applyRules(this, seen, holds)
      } catch (error) {
        // Fail open: losing a critical notification to a database hiccup is
        // worse than one mail too many in a muted thread.
        await report(this, seen.target, error)
        return true
      }
    }
  }
  return WithInboxRules
}

/** A builder that answered with something else than an `InboxMessage` (or null). */
class NotAnInboxMessage extends Error {
  constructor(got: string) {
    super(`asInboxMessage() must return an InboxMessage or null, it returned: ${got}`)
    this.name = 'NotAnInboxMessage'
  }
}

/**
 * The getters `manager.wouldStore()` and the preference check read. With two
 * copies of the package installed, `instanceof` is false for the other
 * copy's `InboxMessage`, so it is recognised by shape.
 */
const INBOX_MESSAGE_GETTERS = [
  'getCategory',
  'getCollapseMinutes',
  'toData',
  'getGroup',
  'getKey',
  'getOnce',
  'isMention',
  'isCritical',
  'getTransaction',
] as const

function isInboxMessage(value: unknown): value is InboxMessage {
  if (value instanceof InboxMessage) return true
  if (typeof value !== 'object' || value === null) return false
  const shape = value as Record<string, unknown>
  return INBOX_MESSAGE_GETTERS.every((name) => typeof shape[name] === 'function')
}

/** What the check got to before failing, for its log. */
type Seen = { target: NotifiableRef | null }

/** The rules for one send: `false` when the inbox would skip it whole (mute, `once()`), else the preferences. */
async function applyRules(notification: object, seen: Seen, holds: boolean): Promise<boolean> {
  const self = notification as unknown as SendContext
  const options = (notification.constructor as NotificationOptions).options
  const critical = options?.critical === true
  const manager = await app.container.make('inbox.manager')
  const { preferences, categories } = manager.config
  // The target the channel takes without `.via()`; a via target is out of sight here.
  const target = inboxTargetOf(
    manager,
    self.notifiable?.notificationTargets?.()?.inbox,
    self.tenantId
  )
  const hasInbox = typeof self.asInboxMessage === 'function'
  // Asked only when something depends on the category: preferences or a
  // locked category. One that throws fails open for the preferences alone;
  // the mute and `once()` verdict never depends on it.
  const resolves = preferences !== null || hasLockedCategory(categories)
  let named: string | null = null
  let categoryFailed = false
  if (resolves && !critical) {
    try {
      named = await namedCategory(self)
    } catch (error) {
      categoryFailed = true
      await report(notification, target, error, preferences ? 'category' : 'locked category')
    }
  }
  const checksPreferences = preferences !== null && !critical && !categoryFailed

  // Built once, for the inbox rules and for the category the preferences need.
  let message: InboxMessage | null = null
  const needed = target !== null || (checksPreferences && named === null)
  if (needed && hasInbox) message = await buildOnce(notification, self, critical)
  const category =
    named ??
    message?.getCategory() ??
    (typeof options?.category === 'string' ? options.category : null)
  const locked = resolves && isLockedCategory(categories, category)
  // The marks below are checked with `typeof`: a message built by another
  // copy of the package (a duplicate install) may not have them.
  // Like critical: the inbox channel gets a message that passes the mute.
  if (message && locked && typeof message[MARK_LOCKED] === 'function') message[MARK_LOCKED]()
  // With `{ hold: false }` the inbox's push does not wait either.
  if (message && !holds && typeof message[MARK_NO_HOLD] === 'function') message[MARK_NO_HOLD]()

  let builders: string[] | null = null
  if (target && message) {
    seen.target = target
    if (!(await manager.wouldStore(target, message))) return false
    builders = await sendBuilders(notification)
    markBuilders(message, target, builders)
  }
  const unkept = message === null ? null : unkeptWait(manager, message, target, holds, locked)
  if (unkept !== null) {
    for (const channel of waitingChannels(notification, message!)) {
      await reportWait(notification, target, channel, unkept)
    }
  }
  if (!checksPreferences || locked || message?.isCritical()) return true

  const id = idOf(self)
  const owner =
    target ?? (id === null ? null : inboxTargetOf(manager, { notifiableId: id }, self.tenantId))
  if (!owner) return true
  seen.target = owner
  const trx = message?.getTransaction() ?? null
  if (manager.config.digests === null) {
    const verdicts = await manager.channelVerdicts(owner, category, trx)
    switchOff(notification, verdicts, message, owner, builders)
    return true
  }
  // The held item links to the row of the owner the mixin sees, so a send
  // whose inbox target comes only from `.via()` is never held.
  const holdable = target !== null && holds ? message : null
  const plan = await manager.holdPlan(owner, category, holdable, trx)
  switchOff(notification, plan.verdicts, message, owner, builders)
  if (holdable !== null) {
    await holdChannels(notification, manager, plan, holdable, owner, category)
  }
  // Never `false` on preference grounds: the mixin cannot see `.via()`.
  return true
}

/** Whether the config marks any category `locked`. */
function hasLockedCategory(categories: Record<string, { locked?: boolean }>): boolean {
  return Object.values(categories).some((category) => category?.locked === true)
}

/** What `notificationCategory()` answers, if the class defines it and names a category. */
async function namedCategory(self: SendContext): Promise<string | null> {
  if (typeof self.notificationCategory !== 'function') return null
  const category = await self.notificationCategory()
  return typeof category === 'string' ? category : null
}

/** The notifiable's `id`, or `null` (an anonymous send, or no id). */
function idOf(self: SendContext): string | null {
  const id = self.notifiable?.id
  return typeof id === 'string' || typeof id === 'number' || typeof id === 'bigint'
    ? String(id)
    : null
}

/** Calls `asInboxMessage()` and keeps its answer on the instance, so the builder runs once per send. */
async function buildOnce(
  notification: object,
  self: SendContext,
  critical: boolean
): Promise<InboxMessage | null> {
  const message = await self.asInboxMessage!.call(notification, {
    to: self.notifiable,
    params: self.params,
    tenantId: self.tenantId,
  })
  if (message !== null && message !== undefined && !isInboxMessage(message)) {
    // Named here rather than as a TypeError from the lines below.
    throw new NotAnInboxMessage(typeof message)
  }
  // Facteur's `critical` read off the class, so the bypass holds even when
  // the builder skipped `.from(this)`.
  if (message && critical && typeof message[MARK_CRITICAL] === 'function') {
    message[MARK_CRITICAL]()
  }
  // Facteur calls the builder again for the channel: it now answers with this message.
  replaceBuilder(notification, 'asInboxMessage', () => message)
  return message ?? null
}

function replaceBuilder(notification: object, name: string, value: () => unknown) {
  Object.defineProperty(notification, name, { value, configurable: true, writable: true })
}

/**
 * Turns each builder whose channels are all off into one answering `null`,
 * except the inbox builder: the inbox channel decides for its real target
 * and gets the owner's verdict on the message.
 */
function switchOff(
  notification: object,
  verdicts: Record<string, boolean>,
  message: InboxMessage | null,
  owner: NotifiableRef,
  builders: string[] | null
): void {
  // Two channels may share one builder (`sms`, `Sms`): off only when both are.
  const on = new Map<string, boolean>()
  for (const [channel, allowed] of Object.entries(verdicts)) {
    const name = builderOf(channel)
    on.set(name, (on.get(name) ?? false) || allowed)
  }
  for (const [name, allowed] of on) {
    if (allowed || name === 'asInboxMessage') continue
    if (typeof (notification as Record<string, unknown>)[name] !== 'function') continue
    replaceBuilder(notification, name, () => null)
  }
  if (message) {
    markBuilders(
      message,
      owner,
      (builders ?? otherBuilders(notification)).filter((name) => on.get(name) !== false)
    )
  }
  if (message && typeof message[MARK_INBOX_VERDICT] === 'function') {
    message[MARK_INBOX_VERDICT](
      owner,
      on.get('asInboxMessage') !== false,
      hasOtherBuilder(notification),
      // Web push is no Facteur channel: its verdict travels on the message.
      verdicts[PUSH_CHANNEL]
    )
  }
}

/**
 * Holds the channels `holdPlan()` decided to hold: mints the send's id (as
 * late as possible, since the inbox row takes it and ids sort by it) and marks
 * it on the message; then turns each held builder into one that writes the
 * held item in the message's transaction and answers `null`. If the write
 * fails the class's own builder runs and the failure is logged. A builder
 * shared by several channels is held only when all its channels that are on
 * are held.
 */
async function holdChannels(
  notification: object,
  manager: InboxManager,
  plan: { verdicts: Record<string, boolean>; hold: Record<string, HoldDecision> },
  message: InboxMessage,
  owner: NotifiableRef,
  category: string | null
): Promise<void> {
  const byBuilder = new Map<string, string[]>()
  // The channels that are on, plus those only a wait names (outside the preferences).
  const on = new Set(Object.keys(plan.hold))
  for (const [channel, allowed] of Object.entries(plan.verdicts)) {
    if (allowed) on.add(channel)
    else on.delete(channel)
  }
  for (const channel of on) {
    const name = builderOf(channel)
    byBuilder.set(name, [...(byBuilder.get(name) ?? []), channel])
  }
  const self = notification as unknown as SendContext
  const options = (notification.constructor as NotificationOptions).options
  const held: Array<[string, string, HoldDecision, RedeliveryData | null]> = []
  for (const [name, channels] of byBuilder) {
    if (name === 'asInboxMessage' || !channels.every((channel) => plan.hold[channel])) continue
    if (typeof (notification as Record<string, unknown>)[name] !== 'function') continue
    const decision = plan.hold[channels[0]]
    let again: RedeliveryData | null = null
    if (decision.kind === 'redeliver') {
      // Sent again by name and params after the wait: a class that cannot be
      // found again, or whose params JSON would change, goes out at once.
      const registry = manager.config.digests?.redeliver ?? {}
      const problem =
        redeliveryProblem(options?.name, self.params, registry) ??
        (await registeredElsewhere(registry, options!.name as string, notification.constructor))
      if (problem !== null) {
        await reportWait(notification, owner, channels[0], problem)
        continue
      }
      again = {
        notification: options!.name as string,
        params: self.params === undefined ? null : self.params,
        tenantId: self.tenantId ?? null,
      }
    }
    held.push([name, channels[0], decision, again])
  }
  if (held.length === 0 || typeof message[MARK_SEND_ID] !== 'function') return
  const sendId = v7()
  message[MARK_SEND_ID](sendId)
  const inInbox = inboxAllowed(plan.verdicts)
  await watchSending(notification)
  for (const [name, channel, decision, again] of held) {
    const original = (notification as Record<string, (...args: unknown[]) => unknown>)[name]
    replaceBuilder(notification, name, async (...args: unknown[]) => {
      // A target of the send's own (`.via({ mail: {...} })`) is not the
      // owner's: held, it would go to the owner's digest instead. Send at once.
      if (await namedOtherTarget(notification, channel)) {
        return original.apply(notification, args)
      }
      try {
        await manager.hold(
          owner,
          {
            sendId,
            kind: decision.kind,
            channel,
            category,
            data: again ?? message.toData(),
            key: message.getKey(),
            // linkHeld() matches a group against collapse windows only.
            group: message.getCollapseMinutes() !== null ? message.getGroup() : null,
            unlessRead: decision.kind === 'redeliver' || decision.unlessRead === true,
            inInbox,
            mention: message.isMention(),
            digestAt: decision.digestAt,
            sendAt: decision.sendAt,
            waitUntil: decision.waitUntil ?? null,
          },
          message.getTransaction()
        )
        return null
      } catch (error) {
        // Sending at once suits an outage, not a MySQL deadlock that rolled
        // the app's whole transaction back: rethrow so the app hears it.
        if (message.getTransaction() !== null && endsTransaction(error)) throw error
        await reportHold(owner, sendId, channel, error)
        return original.apply(notification, args)
      }
    })
  }
}

/** Facteur's "sending" event: the channels it resolved for a send, targets included. */
const SENDING_EVENT = 'facteur:notification:sending'
type ResolvedChannels = Record<string, { target?: unknown } | undefined>
/** The sends whose held builders ask for their resolved targets. */
const watched = new WeakSet<object>()
/** What Facteur's "sending" event said of each watched send. */
const resolvedOf = new WeakMap<object, ResolvedChannels>()
/** The emitters listened to, for an emitter that cannot say whether it still has the listener. */
const listening = new WeakSet<object>()

/** Records what Facteur's "sending" event said of a watched send. */
function onSending(data: unknown): void {
  const event = data as { notification?: unknown; resolvedChannels?: unknown } | undefined
  const sent = event?.notification
  if (typeof sent !== 'object' || sent === null || !watched.has(sent)) return
  if (typeof event?.resolvedChannels !== 'object' || event.resolvedChannels === null) return
  resolvedOf.set(sent, event.resolvedChannels as ResolvedChannels)
}

/**
 * Watches the send for Facteur's "sending" event, which carries each
 * channel's target (`.via()` included) before any builder runs. The listener
 * is added again when the emitter no longer has it (cleared listeners). Without
 * the app's emitter nothing is seen and the mail is held for the owner.
 */
async function watchSending(notification: object): Promise<void> {
  watched.add(notification)
  try {
    const emitter = (await app.container.make('emitter')) as unknown as {
      on(event: string, listener: (data: unknown) => void): unknown
      eventsListeners?: Map<unknown, Map<unknown, unknown>>
    }
    const listed = emitter.eventsListeners
    if (listed instanceof Map) {
      if (listed.get(SENDING_EVENT)?.has(onSending)) return
    } else {
      if (listening.has(emitter)) return
      listening.add(emitter)
    }
    emitter.on(SENDING_EVENT, onSending)
  } catch {
    // No emitter: the targets are not seen.
  }
}

/**
 * Whether Facteur resolved `channel` to a target other than the notifiable's
 * own (`.via({ [channel]: {...} })`). The builder runs before the event's
 * listeners, which wait a tick, so one event loop turn is let go first.
 * Not seen, or not comparable: `false`.
 */
async function namedOtherTarget(notification: object, channel: string): Promise<boolean> {
  if (!resolvedOf.has(notification)) await new Promise((resolve) => setImmediate(resolve))
  const resolved = resolvedOf.get(notification)
  if (resolved === undefined) return false
  const target = resolved[channel]?.target
  const self = notification as unknown as {
    notifiable?: { notificationTargets?(): Record<string, unknown> | undefined }
  }
  try {
    const own = self.notifiable?.notificationTargets?.()?.[channel] ?? null
    if (target === own) return false
    return JSON.stringify(target ?? null) !== JSON.stringify(own)
  } catch {
    return false
  }
}

/** Why a wait the message asks for (`unlessReadWithin()` on a Facteur channel) cannot be kept, or `null`. */
function unkeptWait(
  manager: InboxManager,
  message: InboxMessage,
  target: NotifiableRef | null,
  holds: boolean,
  locked: boolean
): string | null {
  if (typeof message.getWaitingChannels !== 'function') return null
  if (message.getWaitingChannels().every((channel) => channel === PUSH_CHANNEL)) return null
  if (manager.config.digests === null) {
    return 'waiting needs "digests" in the inbox config and its sender (inbox.digests.sendDue())'
  }
  if (locked || message.isCritical()) return 'a critical message or a locked category never waits'
  if (!holds) return 'the class is never held (withInboxRules(Base, { hold: false }))'
  if (target === null)
    return "waiting needs the notifiable's own inbox target (notificationTargets().inbox)"
  return null
}

/** The Facteur channels of `message` that wait and that the class builds. */
function waitingChannels(notification: object, message: InboxMessage): string[] {
  return message
    .getWaitingChannels()
    .filter(
      (channel) =>
        channel !== PUSH_CHANNEL &&
        typeof (notification as Record<string, unknown>)[builderOf(channel)] === 'function'
    )
}

/**
 * Why the `digests.redeliver` entry under the class's name does not load this
 * very class, or `null` when it does: a subclass inherits `options.name`, so
 * the sender would build the parent with this class's params. A loader that
 * throws counts too.
 */
async function registeredElsewhere(
  registry: Record<string, () => Promise<{ default: unknown }>>,
  name: string,
  Class: unknown
): Promise<string | null> {
  let loaded: { default: unknown } | undefined
  try {
    loaded = await registry[name]()
  } catch (error) {
    // Name and code only: the message may hold a path or the app's data.
    const { name: errorName, code } = (error ?? {}) as { name?: unknown; code?: unknown }
    const what = [errorName, code].filter((part) => typeof part === 'string').join(' ')
    return `the loader of "digests.redeliver["${name}"]" failed${what ? ` (${what})` : ''}: fix that entry, so the class can be sent again after its wait`
  }
  if (loaded?.default === Class) return null
  return `"digests.redeliver" loads another class under "${name}" (a subclass inherits its parent's "options.name"): give this class a name of its own and list it there`
}

/** A wait that is not kept: the channel goes out now. Identifiers only, never the params. */
async function reportWait(
  notification: object,
  owner: NotifiableRef | null,
  channel: string,
  fix: string
) {
  try {
    const logger = await app.container.make('logger')
    logger.warn(
      {
        notification: notification.constructor.name,
        channel,
        owner: owner === null ? null : whoOf(owner),
      },
      `adonis-inertia-notifications: unlessReadWithin() on "${channel}" cannot wait: ${fix}; sending it now`
    )
  } catch {
    // No logger either: the channel goes out.
  }
}

/** Whether the owner's verdict lets the inbox store this send (no verdict: it does). */
function inboxAllowed(verdicts: Record<string, boolean>): boolean {
  const inbox = Object.entries(verdicts).filter(
    ([channel]) => builderOf(channel) === 'asInboxMessage'
  )
  return inbox.length === 0 || inbox.some(([, allowed]) => allowed)
}

/** A hold that failed: the channel was sent at once. Identifiers only. */
async function reportHold(owner: NotifiableRef, sendId: string, channel: string, error: unknown) {
  try {
    const logger = await app.container.make('logger')
    logger.error(
      { owner: whoOf(owner), item: sendId, channel, err: errorIds(error) },
      'adonis-inertia-notifications: withInboxRules() holding the channel failed, sending it now'
    )
  } catch {
    // No logger either: the channel goes out.
  }
}

/** The builders of the class's channels other than the inbox (`asMailMessage`, …). */
function otherBuilders(notification: object): string[] {
  const names = new Set<string>()
  for (
    let proto: object | null = notification;
    proto !== null && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  ) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'asInboxMessage' || !/^as[A-Z]\w*Message$/.test(name)) continue
      if (typeof (notification as Record<string, unknown>)[name] === 'function') names.add(name)
    }
  }
  return [...names]
}

function markBuilders(message: InboxMessage, owner: NotifiableRef, builders: string[]): void {
  if (typeof message[MARK_SEND_BUILDERS] === 'function')
    message[MARK_SEND_BUILDERS](owner, builders)
}

/**
 * The builders this send may run: the non-inbox builders whose channel
 * `deliverBy` does not turn off (`true` or an `if`, which is not evaluated
 * here). Without `deliverBy` every builder counts. Only candidates: a later
 * send takes over a waiting mail only when its own mail is held too.
 */
async function sendBuilders(notification: object): Promise<string[]> {
  const all = otherBuilders(notification)
  const deliverBy = (notification.constructor as { options?: { deliverBy?: unknown } }).options
    ?.deliverBy
  if (deliverBy === null || typeof deliverBy !== 'object') return all
  const sends = new Set<string>()
  for (const [channel, rule] of Object.entries(deliverBy as Record<string, unknown>)) {
    if (rule === true || (rule !== null && typeof rule === 'object')) sends.add(builderOf(channel))
  }
  return all.filter((name) => sends.has(name))
}

/** Whether the class builds for a channel other than the inbox: only then does `store()` keep a `once()` key in a hidden row when the inbox is off. */
function hasOtherBuilder(notification: object): boolean {
  for (
    let proto: object | null = notification;
    proto !== null && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  ) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'asInboxMessage' || !/^as[A-Z]\w*Message$/.test(name)) continue
      if (typeof (notification as Record<string, unknown>)[name] === 'function') return true
    }
  }
  return false
}

async function report(
  notification: object,
  target: NotifiableRef | null,
  error: unknown,
  what: 'check' | 'category' | 'locked category' = 'check'
) {
  try {
    const logger = await app.container.make('logger')
    const message =
      what === 'category'
        ? 'adonis-inertia-notifications: withInboxRules() notificationCategory() failed, preferences not applied (mute and once() still are)'
        : what === 'locked category'
          ? "adonis-inertia-notifications: withInboxRules() notificationCategory() failed, the locked rule used the inbox message's or the class options' category; sending anyway"
          : error instanceof NotAnInboxMessage
            ? `adonis-inertia-notifications: withInboxRules() check skipped, ${error.message}; sending anyway`
            : 'adonis-inertia-notifications: withInboxRules() check failed, sending anyway'
    // Identifiers only: the error's message may quote params or SQL values.
    logger.error(
      {
        err: errorIds(error),
        notification: notification.constructor.name,
        target: target === null ? null : whoOf(target),
      },
      message
    )
  } catch {
    // No logger either: nothing more to do, the send goes on.
  }
}
