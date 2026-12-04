// Adapted from inertiaui/notifications (src/Listeners/ApplyDeliveryRules.php), MIT, © Protone Media B.V.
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
   * `false`: this class's channels are never held (Stage 6): its mail goes
   * out at once, whatever the person's digest frequency, pause or hours.
   * The other rules still apply (mute, `once()`, preferences, the quiet
   * arrival). For a class sent with its own mail target through
   * `.via({ mail: {...} })`: the hold cannot see that target, and a held
   * mail goes to the owner's own address in their digest.
   */
  hold?: boolean
}

/** Any Facteur notification class, abstract ones included (an app's own base). */
type NotificationBase = abstract new (...args: any[]) => Notification<any, any>

/** What the mixin reads off an instance: Facteur's own fields, protected there. */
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
 * Makes a Facteur notification follow the inbox's rules on every channel:
 * a send the `inbox` channel would skip (a muted thread, a `once()` key
 * already sent, a `key()` held by a row stored with `once()` alone) is
 * skipped whole, mail and the others included; and a channel the
 * recipient switched off for the notification's category (preferences) is
 * skipped alone, the others still sent. The
 * reference does this with global listeners on Laravel's
 * `NotificationSending`; Facteur has no such hook, so it goes through each
 * class's `shouldSend()`. Without the mixin only the inbox channel skips.
 *
 * ```ts
 * export default class ReplyPosted extends withInboxRules(Notification<User, Params>) {
 *   asInboxMessage() { ... }
 *   asMailMessage() { ... }
 * }
 * ```
 *
 * - The base's own `shouldSend()` runs first, and its `false` wins. A
 *   class that defines `shouldSend()` itself must call `super.shouldSend()`.
 * - `asInboxMessage()` is called once per send: the message built here is
 *   kept on the instance (Facteur makes one per recipient and send) and
 *   handed to the `inbox` channel, so the builder must not depend on being
 *   called again.
 * - It is a check before the write (`manager.wouldStore()`): two sends
 *   racing can both pass it while the inbox keeps one, so the other
 *   channels may then send twice.
 * - The recipient is the one the channel would store for (the notifiable's
 *   `inbox` targets and the send's tenant, through the channel's own
 *   `inboxTargetOf`); a notifiable without one, or a class without
 *   `asInboxMessage()`, is sent as usual. Facteur calls `shouldSend()`
 *   before it resolves the channels, so a target given only through
 *   `.via({ inbox: {...} })` is not seen: such a send goes out on every
 *   channel, and only the inbox channel applies the rules.
 * - A class with Facteur's `critical` goes through a muted thread, whether
 *   or not its builder calls `.from(this)`; so does a category the config
 *   marks `locked`, taken as below (the message is marked locked even when
 *   it carries no category itself), with or without preferences: a locked
 *   category also goes through a pause. The category is resolved only
 *   when the config has preferences or at least one locked category; with
 *   neither, nothing is resolved and nothing is marked.
 * - Preferences (when the config has them), after the mute and `once()`
 *   checks: one read of the recipient's choices per send, then each
 *   `as<Channel>Message()` of a channel switched off for the category is
 *   replaced, on this instance only, by one that answers `null`, which
 *   Facteur takes as "skip this channel" (plain sends, `.via()` and
 *   `useDriverBatching()` alike).
 *   - The inbox builder is never replaced: the inbox channel decides for
 *     the target it really stores for, which may be a `.via()` inbox of
 *     another owner. The recipient's verdict travels on the message, and
 *     the inbox channel reuses it only for that same owner (type, id and
 *     tenant); for any other it reads that owner's own choice.
 *   - `shouldSend()` never answers `false` on preference grounds (only the
 *     mute and `once()` rules do): the mixin cannot see `.via()`, which may
 *     name another inbox or channels outside `deliverBy`, so no count of
 *     the send's channels is safe. When every channel of a send is
 *     switched off, each builder answers `null` and nothing goes out, but
 *     Facteur still runs `afterSend()` (and emits its "sent" event) for
 *     that send in which every channel was skipped.
 *   - The category is the class's `notificationCategory()` (awaited when
 *     async; called only while the config has preferences or a locked
 *     category, so never with neither; one that throws is logged and the
 *     preferences are not applied to that send, while the mute and
 *     `once()` verdict, decided without it, stands; the locked rule then
 *     takes the message's or the options' category, as below); `null` or `undefined` there means "no opinion", never
 *     "uncategorized", and falls back to the inbox message's category, then
 *     to Facteur's `static options.category`. To always send, use a locked
 *     category or `critical`. A class without an inbox (mail only) names
 *     its category either way.
 *   - The class's category wins over the message's for the recipient's own
 *     inbox: a message whose own category the recipient switched off is
 *     still stored when the class's category is on (one decision per
 *     send, the same on every channel). An inbox the mixin did not decide
 *     for (a `.via()` inbox of another owner) is decided by the message's
 *     own category, and so is every inbox without the mixin. Keep the two
 *     the same.
 *   - Only categories of the preferences table are checked: no category, or
 *     one outside the config, always sends; so do a locked category and a
 *     class with Facteur's `critical`. Such a send reads nothing.
 *   - The recipient is the inbox target above; without one (a send whose
 *     inbox target comes only from `.via()`, or a class with no inbox), it
 *     is the notifiable's `id` with the configured `notifiableType`, in the
 *     send's tenant. The channels other than the inbox follow that
 *     recipient's choices, whatever `.via()` names.
 *   - A `once()` send whose category is switched off for the inbox still
 *     uses up its key when the class has another channel (an
 *     `as<Channel>Message` other than `asInboxMessage`): `store()` keeps a
 *     hidden row (read and archived), so the same send again is skipped on
 *     every channel. An inbox-only class keeps nothing.
 *   - The read runs in the inbox message's transaction (a savepoint of it).
 *     A class with no inbox message has no way to hand its transaction
 *     over: send it after the commit, not inside an open transaction (on
 *     SQLite, whose pool has one connection, the read would wait forever).
 *   - While preferences are off nothing is read.
 * - Holding (while the config has `digests`, Stage 6): the same one read
 *   (`manager.holdPlan()`) also says which channels to hold: a channel of
 *   `digests.channels` that is on, for a message that is neither locked nor
 *   `critical`, when the person gets the category in a digest (a category
 *   of the table that offers it) or is paused or outside their
 *   notification hours now (any category: none, or one outside the table,
 *   included). Only with an inbox message and the notifiable's own inbox target
 *   (a class without an inbox, or a send whose inbox comes only from
 *   `.via()`, mails at once). The mixin then mints the send's id, marks it
 *   on the message, and turns each held builder into one that writes the
 *   held item (`manager.hold()`, in the message's transaction) and answers
 *   `null`. A write that fails sends the channel at once and is logged
 *   with identifiers only. Without `digests` nothing new is read or written.
 *   `withInboxRules(Base, { hold: false })` never holds the class's
 *   channels. A send that names its own target for a held channel
 *   (`.via({ mail: {...} })`) sends that channel at once, not held: the
 *   held builder reads the targets from Facteur's
 *   `facteur:notification:sending` event on the app's emitter (as
 *   `@facteurjs/adonisjs` wires it). Where that event does not reach the
 *   app's emitter (another emitter, or the event faked) the target is not
 *   seen and the mail is held for the owner's own address: use
 *   `{ hold: false }` for such a class.
 * - Waiting (`InboxMessage.unlessReadWithin(minutes, channels)`, Task 8
 *   of Stage 6, decision 8): with `digests`, a waiting channel that is on
 *   is held like the others, marked `unlessRead`: in the category's digest
 *   (the first one after the wait ends) when the person gets it in one,
 *   else as a `redeliver` item due at the end of the wait (past a pause
 *   and into the hours), when `inbox.digests.sendDue()` sends this class
 *   again, by its `options.name` in `digests.redeliver` and with its params,
 *   through that channel only, unless the row was read, removed or replaced
 *   by a later send of its key. Inside that send (`redeliveryScope`) the
 *   mixin applies no rule. The channel goes out at once, logged with the
 *   class's and the channel's names, without `digests`, for a class not
 *   listed there or whose params JSON changes, for a critical message or a
 *   locked category, for `{ hold: false }`, and without an inbox target of
 *   the notifiable's own. A push waits on its own (`InboxManager.store()`).
 * - It fails open: if a check throws (database down, the builder
 *   throws), the error is logged through the app's logger and the send
 *   goes on, on every channel; the inbox channel then fails, or checks, on
 *   its own.
 */
export function withInboxRules<T extends NotificationBase>(
  Base: T,
  options: InboxRulesOptions = {}
): T {
  const holds = options.hold !== false
  abstract class WithInboxRules extends Base {
    static readonly [RULES_CLASS] = true

    async afterSend(): Promise<void> {
      // Facteur runs it only for a send `shouldSend()` let through: the
      // sender then knows a send again that ran no channel was not refused.
      const scope = redeliveryScope.getStore()
      if (scope !== undefined && this.constructor === scope.notification) scope.reached = true
      await super.afterSend()
    }

    async shouldSend(): Promise<boolean> {
      // Sent again once its `unlessReadWithin()` wait ended: decided then.
      // Only that instance (Task 8 review m-5): the first of the class.
      const scope = redeliveryScope.getStore()
      const again =
        scope !== undefined && !scope.used && this.constructor === scope.notification ? scope : null
      if (again !== null) again.used = true
      if ((await super.shouldSend()) === false) {
        // The app's own decision: the sender forgets the item (Task 8 review m-7).
        if (again !== null) again.refused = true
        return false
      }
      if (again !== null) return true
      const seen: Seen = { target: null }
      try {
        return await applyRules(this, seen, holds)
      } catch (error) {
        // Fail open (the stage's ruling): losing a critical notification to
        // a database hiccup is worse than one mail too many in a muted
        // thread. The inbox channel then runs, and fails, on its own.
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
 * The getters `manager.wouldStore()` and the preference check read. With
 * two copies of the package installed (an app and a library each with its
 * own), the builder's `InboxMessage` is another class and `instanceof` is
 * false: such a message is taken by its shape, so the mute still holds on
 * every channel.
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

/**
 * The rules for one send: `false` when the inbox would skip it whole (mute,
 * `once()`), else the preferences, which switch channels off one by one.
 */
async function applyRules(notification: object, seen: Seen, holds: boolean): Promise<boolean> {
  const self = notification as unknown as SendContext
  const options = (notification.constructor as NotificationOptions).options
  const critical = options?.critical === true
  // Read lazily: tests boot several apps, and the manager comes with the
  // app's inbox config.
  const manager = await app.container.make('inbox.manager')
  const { preferences, categories } = manager.config
  // The target the channel takes when the send has no `.via()`: Facteur
  // calls `shouldSend()` before it resolves the channels and never hands
  // `.via()` to the notification, so a via target is out of sight here.
  const target = inboxTargetOf(
    manager,
    self.notifiable?.notificationTargets?.()?.inbox,
    self.tenantId
  )
  const hasInbox = typeof self.asInboxMessage === 'function'
  // The class's own say on the category, asked only when something depends
  // on it: preferences, or a locked category (which passes a mute and a
  // pause). Neither = zero cost. One that throws fails open for the
  // preferences alone: the mute and `once()` verdict below never depends on it.
  const resolves = preferences !== null || hasLockedCategory(categories)
  let named: string | null = null
  let categoryFailed = false
  if (resolves && !critical) {
    try {
      named = await namedCategory(self)
    } catch (error) {
      categoryFailed = true
      // Without preferences only the locked rule was asking: say so.
      await report(notification, target, error, preferences ? 'category' : 'locked category')
    }
  }
  const checksPreferences = preferences !== null && !critical && !categoryFailed

  // The message is built once: for the inbox rules when there is a target,
  // and for its category when the preferences need it.
  let message: InboxMessage | null = null
  const needed = target !== null || (checksPreferences && named === null)
  if (needed && hasInbox) message = await buildOnce(notification, self, critical)
  const category =
    named ??
    message?.getCategory() ??
    (typeof options?.category === 'string' ? options.category : null)
  // Locked belongs to the category, with or without preferences.
  const locked = resolves && isLockedCategory(categories, category)
  // Like critical: the inbox channel gets a message that passes the mute,
  // whether or not the category is on the message itself.
  if (message && locked && typeof message[MARK_LOCKED] === 'function') message[MARK_LOCKED]()
  // `{ hold: false }`: the inbox's push does not wait either (Task 8 review m-6).
  if (message && !holds && typeof message[MARK_NO_HOLD] === 'function') message[MARK_NO_HOLD]()

  let builders: string[] | null = null
  if (target && message) {
    seen.target = target
    if (!(await manager.wouldStore(target, message))) return false
    // The builders this send may run: candidates to take over a waiting
    // mail of its key, on evidence only (Task 11 review I-1).
    builders = await sendBuilders(notification)
    markBuilders(message, target, builders)
  }
  // A wait asked for that cannot be kept: the channel goes at once, said so.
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
  // Holding needs the inbox message of the owner the mixin sees (decision 9):
  // the item links to that owner's row. A send whose inbox target comes only
  // from `.via()` (no target here) is never held.
  const holdable = target !== null && holds ? message : null
  const plan = await manager.holdPlan(owner, category, holdable, trx)
  switchOff(notification, plan.verdicts, message, owner, builders)
  if (holdable !== null) {
    await holdChannels(notification, manager, plan, holdable, owner, category)
  }
  // Never `false` on preference grounds: the mixin cannot see `.via()`
  // (another inbox, channels outside `deliverBy`), so no count of channels
  // is safe. A switched-off channel's builder answers `null` instead.
  return true
}

/** Whether the config marks any category `locked`. */
function hasLockedCategory(categories: Record<string, { locked?: boolean }>): boolean {
  return Object.values(categories).some((category) => category?.locked === true)
}

/**
 * What `notificationCategory()` answers (awaited), when the class defines
 * it and it names a category; `null` or `undefined` is no opinion.
 */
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

/**
 * Calls `asInboxMessage()` and keeps its answer on the instance, so the
 * channel gets this same message and the builder runs once per send.
 */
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
  // Facteur's `critical` read off the class itself, so the bypass holds
  // whether or not the builder called `.from(this)`; the inbox channel
  // gets the marked message too.
  if (message !== null && message !== undefined && !isInboxMessage(message)) {
    // Left to the inbox channel, which fails on it; said plainly here
    // rather than as a TypeError from the lines below.
    throw new NotAnInboxMessage(typeof message)
  }
  // A message of another copy of the package has the mark under the same
  // registered symbol; one without it (an older copy) is left unmarked.
  if (message && critical && typeof message[MARK_CRITICAL] === 'function') {
    message[MARK_CRITICAL]()
  }
  // The channel gets this same message: Facteur calls `asInboxMessage()`
  // on the instance, which now answers with it.
  replaceBuilder(notification, 'asInboxMessage', () => message)
  return message ?? null
}

function replaceBuilder(notification: object, name: string, value: () => unknown) {
  Object.defineProperty(notification, name, { value, configurable: true, writable: true })
}

/**
 * Turns each builder whose channels are all off into one answering `null`
 * (Facteur then skips that channel alone), except the inbox builder: the
 * inbox channel decides for its real target, and gets the owner's verdict
 * on the message so it does not read again for that same owner.
 */
function switchOff(
  notification: object,
  verdicts: Record<string, boolean>,
  message: InboxMessage | null,
  owner: NotifiableRef,
  builders: string[] | null
): void {
  // Two channels may build through one method (`sms`, `Sms`): it is off
  // only when every channel of it is.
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
  // An older copy of the package's message has no such mark: its inbox
  // channel then reads on its own.
  if (message && typeof message[MARK_INBOX_VERDICT] === 'function') {
    message[MARK_INBOX_VERDICT](
      owner,
      on.get('asInboxMessage') !== false,
      hasOtherBuilder(notification),
      // Web push is no Facteur channel: its column's verdict travels on the
      // message, for the push the inbox sends once the row is committed.
      verdicts[PUSH_CHANNEL]
    )
  }
}

/**
 * Holds the channels `holdPlan()` decided to hold (Task 5 of Stage 6):
 * mints the send's id (a v7, as late as possible: the inbox row takes it,
 * and ids sort by it) and marks it on the message, next to the inbox
 * verdict marked for the same owner; then turns each held channel's
 * builder into one that writes the held item, in the message's
 * transaction, and answers `null` (Facteur skips that channel alone). A
 * write that fails runs the class's own builder (the mail goes out at
 * once) and is logged with identifiers only. A builder shared by several
 * channels (`sms`, `Sms`) is held only when every channel of it that is on
 * is held.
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
  // The channels that are on, and those only a wait names (outside the preferences).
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
      // Sent again by its name and params once the wait ends (decision 8):
      // a class that cannot be found again, or params JSON would change,
      // goes out at once, and the logger says how to fix it.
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
  // An older copy of the package's message cannot carry a send id: sent as usual.
  if (held.length === 0 || typeof message[MARK_SEND_ID] !== 'function') return
  const sendId = v7()
  message[MARK_SEND_ID](sendId)
  const inInbox = inboxAllowed(plan.verdicts)
  await watchSending(notification)
  for (const [name, channel, decision, again] of held) {
    const original = (notification as Record<string, (...args: unknown[]) => unknown>)[name]
    replaceBuilder(notification, name, async (...args: unknown[]) => {
      // A target of the send's own (`.via({ mail: {...} })`) is not the
      // owner's: held, it would go to the owner's address in their digest
      // and the address named would get nothing (final review, ruling on
      // Task 5 I-2). Sent at once instead.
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
        // Sending at once is right for an outage, not when the database
        // rolled the app's whole transaction back (a MySQL deadlock, final
        // review I-3): the channel fails and the app hears it, as it would
        // from any write in its transaction.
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
 * Watches the send for Facteur's "sending" event (final review, ruling on
 * Task 5 I-2): `shouldSend()` runs before Facteur resolves the channels and
 * never sees `.via()`, but the event, emitted on the app's emitter (as
 * `@facteurjs/adonisjs` wires it) before any builder runs, carries each
 * channel's target. The listener is added again whenever the emitter no
 * longer has it (an app or a test that cleared its listeners, re-review
 * Minor 2): AdonisJS's emitter lists its listeners (`eventsListeners`).
 * Without the app's emitter (or with the event faked) nothing is seen and
 * the hold is as before.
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
    // No emitter: the targets are not seen, the hold is as before.
  }
}

/**
 * Whether Facteur resolved `channel` of this send to a target other than
 * the notifiable's own (a `.via({ [channel]: {...} })`). The builder runs
 * before the event's listeners (they wait a tick), so one turn of the
 * event loop is let go first. Not seen, or not comparable: `false`.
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

/**
 * Why a wait the message asks for (`unlessReadWithin()` on a Facteur
 * channel) cannot be kept, or `null`: no `digests` (decision 8), a
 * critical message or a locked category (never held), a class with
 * `{ hold: false }`, or no inbox target of the notifiable's own (the item
 * could not find its row).
 */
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

/** A wait that is not kept: the channel goes out now. Identifiers only, never the params. */
/**
 * Why the entry of `digests.redeliver` under the class's name does not
 * load this very class (Task 8 review I-2), or `null` when it does:
 * `options.name` is a label a subclass inherits, so the sender would build
 * the parent with this class's params. A loader that throws counts too,
 * with its own text.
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
    // Its own text (Task 9 review m-7): the error's name and code only,
    // never its message (it may hold a path or the app's data).
    const { name: errorName, code } = (error ?? {}) as { name?: unknown; code?: unknown }
    const what = [errorName, code].filter((part) => typeof part === 'string').join(' ')
    return `the loader of "digests.redeliver["${name}"]" failed${what ? ` (${what})` : ''}: fix that entry, so the class can be sent again after its wait`
  }
  if (loaded?.default === Class) return null
  return `"digests.redeliver" loads another class under "${name}" (a subclass inherits its parent's "options.name"): give this class a name of its own and list it there`
}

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

/** An older copy of the package's message has no such mark: its store records no channel. */
function markBuilders(message: InboxMessage, owner: NotifiableRef, builders: string[]): void {
  if (typeof message[MARK_SEND_BUILDERS] === 'function')
    message[MARK_SEND_BUILDERS](owner, builders)
}

/**
 * The builders this send may run (Task 10 review m-3): of the class's
 * builders other than the inbox's, those of a channel `deliverBy` does not
 * turn off outright (`true`, or an `if`, never evaluated here: Facteur
 * asks it, without awaiting it). Without `deliverBy` (channels given by
 * `.via()` only) every builder counts. It only names candidates: a later
 * send takes over a waiting mail only when its own mail is held too
 * (Task 11 review I-1), so a candidate that never mailed costs nothing.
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

/**
 * Whether the class builds for a channel other than the inbox (any
 * `as<Channel>Message` method but `asInboxMessage`, own or inherited): only
 * then does a `once()` key protect another channel from a repeat, so only
 * then does `store()` keep it in a hidden row when the inbox is off.
 */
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
    // Identifiers only (Task 5 review m-3): the error's message may quote
    // the send's params (an app's builder) or the values of its SQL.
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
