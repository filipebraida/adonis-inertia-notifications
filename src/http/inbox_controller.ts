// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.: the push
// routes (`src/Http/Controllers/PushController.php`: `subscribe` with its
// `refresh` rule, `unsubscribe`, the device list, removing a device, and the
// worker served uncached) and the `open` route (`InboxController::open`:
// found in any tenant of its owner, marked read, an Inertia visit to another
// origin answered with Inertia's location), and the announcement half of
// the actions (`RunsBatchActions.php`: an announcement acted on for the
// person alone, `delete` removing it from their center).
import type { HttpContext } from '@adonisjs/core/http'
import { errors as vineErrors } from '@vinejs/vine'

import {
  E_INBOX_INVALID_PAUSE,
  E_INBOX_INVALID_PREFERENCES,
  E_INBOX_PREFERENCES_BUSY,
} from '../errors.js'
import type { AnnouncementScope } from '../announcements/visibility.js'
import type { InboxEntry, InboxManager, MarkAction } from '../inbox/inbox_manager.js'
import { translatorOf } from '../i18n.js'
import { isFieldTooLong, wholeSeconds } from '../inbox/inbox_query.js'
import type {
  ChangeResponse,
  CountsResponse,
  InboxChange,
  InboxCounts,
  ItemResponse,
  ListResponse,
  MutesResponse,
  NotifiableRef,
  PreferencesResponse,
  PushDevicesResponse,
  PushSubscribeResponse,
} from '../types.js'
import { PUSH_KEY_CHANGED, TRANSMIT_UID_HEADER, type PushKeyChangedResponse } from '../wire.js'
import { endpointHash } from '../push/push_manager.js'
import { deviceHashOf, forgetDevice, originOf, rememberDevice } from './push_cookie.js'
import { safeUrl } from './safe_url.js'
import {
  type BatchPayload,
  batchValidator,
  bulkValidator,
  completeValidator,
  listValidator,
  pauseValidator,
  preferencesUpdateValidator,
  pushEndpointValidator,
  pushUnsubscribeValidator,
  pushSubscribeValidator,
  seenItemsValidator,
  snoozeValidator,
  unmuteGroupValidator,
} from './validators.js'

/**
 * Thrown inside a handler to end the request with a plain status. Kept
 * internal: the routes answer JSON to `fetch` calls, so they do not go
 * through the app's exception handler (which may render Inertia pages).
 */
class HttpStop extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

type Handler = (ctx: HttpContext, target: NotifiableRef) => Promise<unknown>

/** The answer for an id the announcements' read could not decide on (m-5). */
const UNDECIDED = 'Announcements unavailable, try again'

/** Every action a config switch can turn off, besides `complete`. */
type SwitchedAction = MarkAction | 'snooze' | 'unsnooze' | 'mute' | 'unmute'

/**
 * HTTP side of the inbox. Every handler works on the notifiable of the
 * request, so ownership is never taken from the url: an id that belongs to
 * someone else (or to another tenant) is simply not found.
 */
export class InboxController {
  #listValidator: ReturnType<typeof listValidator>
  #preferencesValidator: ReturnType<typeof preferencesUpdateValidator>
  #bulkValidator: ReturnType<typeof bulkValidator>
  /**
   * The subscribe route's validator, built for the push block it checks
   * against once push is on (`fakePush()` may turn push on after boot).
   */
  #pushSubscribeValidator: {
    push: object
    validator: ReturnType<typeof pushSubscribeValidator>
  } | null = null
  /** The owners (one per request) whose action scope could not be read (m-5). */
  #failedScopes = new WeakSet<NotifiableRef>()

  constructor(protected manager: InboxManager) {
    this.#listValidator = listValidator(manager.config)
    this.#preferencesValidator = preferencesUpdateValidator(manager.config)
    this.#bulkValidator = bulkValidator(manager.config)
  }

  /**
   * The reads (`index`, `counts`, `show`) take the counts first: that
   * statement also tells whether a snooze ended, and `counts()` brings
   * those items back before the rows are read.
   */
  index = this.#handle(async (ctx, target): Promise<ListResponse> => {
    const query = await this.#listValidator.validate(ctx.request.qs())
    // The announcements' scope once for the counts and the rows (decision 19).
    const scope = await this.manager.announcements.scopeFor(target)
    const counts = await this.manager.counts(target, { scope })
    const { entries, nextCursor } = await this.manager.listEntries(
      target,
      {
        filter: query.filter,
        tab: query.tab,
        category: query.category,
        cursor: query.cursor,
        perPage: query.per_page,
      },
      scope
    )
    return {
      items: await this.manager.serializeEntries(target, entries, translatorOf(ctx)),
      nextCursor,
      counts,
    }
  })

  counts = this.#handle(async (_ctx, target): Promise<CountsResponse> => {
    return { counts: await this.manager.counts(target) }
  })

  show = this.#handle(async (ctx, target): Promise<ItemResponse> => {
    // An item that just came back has a new id, maybe given by this very
    // request's wake while the client still knows the old one: the lookup
    // also goes by previous ids, and the item answered carries the new id.
    // An announcement is found when the person sees it (decision 20: any
    // other id is a 404, whether it exists or not).
    //
    // A notification first (its previous ids too), on the default
    // connection; its counts after, on the same connection: their read
    // wakes due snoozes, so a row asked for that was itself due is looked
    // up again, under the new id its wake gave it. Only an id that is none
    // of the person's notifications is looked up as an announcement, on
    // the primary, with its counts read there once (Task 6 review m-8):
    // the fetch a realtime message triggers comes right after the publish,
    // which a lagging replica would answer with a 404 (the tab would drop
    // it for good) or count one too low. Its scope is built there, with
    // the preferences read there too (m-7).
    const announcements = this.manager.announcements
    let entry: InboxEntry | null = await this.manager.findEntry(target, ctx.params.id, null)
    let counts: InboxCounts | null = null
    if (entry) {
      const scope = await announcements.scopeFor(target)
      counts = await this.manager.counts(target, { scope })
      // Only a snooze that was due can have been woken by that read: one
      // still running costs no second lookup (Final review A, m-8).
      if (
        entry.kind === 'notification' &&
        entry.row.snoozedUntil !== null &&
        entry.row.snoozedUntil.toMillis() <= counts.at
      ) {
        entry = await this.manager.findEntry(target, ctx.params.id, null)
      }
    } else {
      const { scope: primary, failed } = await announcements.actionScope(target)
      const write = primary === null ? null : announcements.writeClient()
      const row =
        primary === null || write === null
          ? null
          : await announcements.findVisible(target, ctx.params.id, primary, write)
      if (row && write !== null) {
        entry = { kind: 'announcement', row }
        counts = await this.manager.counts(target, { scope: primary, client: write })
      } else if (failed || (await announcements.undecided(ctx.params.id, primary))) {
        // Not a "no": the scope or the announcement's audience could not
        // be read. A 404 would make the client drop it (m-5).
        throw new HttpStop(503, UNDECIDED)
      }
    }
    if (!entry || counts === null) throw new HttpStop(404, 'Not found')
    const [item] = await this.manager.serializeEntries(target, [entry], translatorOf(ctx))
    // An announcement arrives with no quiet of its own: the person's pause
    // and hours, now, decide whether the client plays its alerts (decision 6).
    if (entry.kind === 'announcement' && (await this.manager.quietNow(target))) {
      return { item, counts, quiet: true }
    }
    return { item, counts }
  })

  /**
   * Single item state changes. The item is looked up first, so an item that
   * is the user's but already in the requested state answers 200 with no
   * ids, while a foreign one answers 404. So does one that moved to the top
   * under a new id between the lookup and the write (`#stillThere`).
   *
   * An announcement the person sees is acted on for them alone (`delete`
   * removes it from their center); one they do not see, or that went
   * between the lookup and the write (withdrawn, expired), is a 404 too.
   * The announcements' scope is read once for the lookup, the write and
   * the counts of the answer.
   */
  mark(action: Exclude<MarkAction, 'seen'>) {
    return this.#handle(async (ctx, target) => {
      this.#ensureEnabled(action)
      const scope = await this.#scope(target)
      const id = await this.#findEntry(ctx, target, scope)
      const ids = await this.manager.mark(target, [id], action, this.#exceptUid(ctx), scope)
      if (ids.length === 0) await this.#stillThere(target, id, scope)
      return this.#changed(target, { action, ids }, scope)
    })
  }

  /**
   * Snoozes the item until `until` (ISO 8601 with a zone, at most a
   * minute in the past and {@link MAX_SNOOZE_DAYS} days ahead). The change
   * carries the time as stored, cut to the second.
   */
  snooze = this.#handle(async (ctx, target) => {
    this.#ensureEnabled('snooze')
    const scope = await this.#scope(target)
    const id = await this.#findEntry(ctx, target, scope)
    const { until } = await snoozeValidator.validate(ctx.request.all())
    const answer = await this.#snooze(ctx, target, [id], until, scope)
    if (answer.change.ids.length === 0) await this.#stillThere(target, id, scope)
    return answer
  })

  unsnooze = this.#handle(async (ctx, target) => {
    this.#ensureEnabled('unsnooze')
    const scope = await this.#scope(target)
    const id = await this.#findEntry(ctx, target, scope)
    const ids = await this.manager.unsnooze(target, [id], this.#exceptUid(ctx), scope)
    if (ids.length === 0) await this.#stillThere(target, id, scope)
    return this.#changed(target, { action: 'unsnooze', ids }, scope)
  })

  /**
   * Mutes or unmutes the thread (the group) of the item, for the user in
   * the current tenant. An item without a group has no thread: 404, as
   * for a disabled action (the reference answers 422). The change names
   * the group and no ids; the counts do not move.
   */
  mute = this.#muting('mute')
  unmute = this.#muting('unmute')

  #muting(action: 'mute' | 'unmute') {
    return this.#handle(async (ctx, target) => {
      this.#ensureEnabled(action)
      const row = await this.#find(ctx, target)
      const group = row.groupKey
      // A group longer than its column (a row SQLite stored before the
      // length checks) can never be muted: no thread either.
      if (group === null || isFieldTooLong(group)) throw new HttpStop(404, 'Not found')
      if (action === 'mute') await this.manager.mute(target, group, this.#exceptUid(ctx))
      else await this.manager.unmute(target, group, this.#exceptUid(ctx))
      return this.#changed(target, { action, ids: [], group })
    })
  }

  /**
   * The threads the user muted in the tenant, newest first (at most 500),
   * whether or not any item of them is left: for a screen of muted threads.
   * Its counts wake ended snoozes, on purpose: it is a GET, and every GET
   * read does (the rule is "reads wake, writes do not", see `#changed`).
   */
  mutes = this.#handle(async (_ctx, target): Promise<MutesResponse> => {
    this.#ensureEnabled('mute')
    const counts = await this.manager.counts(target)
    return { mutes: await this.manager.mutes(target), counts }
  })

  /**
   * Ends the mute of a group named in the body (`{ group }`), with no item
   * of it needed. Idempotent: a group that was not muted answers the same.
   * Announced and answered like `POST /:id/unmute`.
   */
  unmuteGroup = this.#handle(async (ctx, target) => {
    this.#ensureEnabled('unmute')
    const { group } = await unmuteGroupValidator.validate(ctx.request.all())
    await this.manager.unmute(target, group, this.#exceptUid(ctx))
    return this.#changed(target, { action: 'unmute', ids: [], group })
  })

  /**
   * The user's preferences table in the tenant, labels in the request's
   * locale. 404 while preferences are off, like a disabled action.
   */
  preferences = this.#handle(async (ctx, target): Promise<PreferencesResponse> => {
    this.#ensurePreferences()
    return this.manager.preferencesFor(target, translatorOf(ctx))
  })

  /**
   * Saves choices (`{ preferences?, channels?, frequencies?,
   * notificationHours?, timezone? }`, at least one) and answers the table
   * as it now is, so the client shows what was saved, not what it sent.
   * What cannot change (locked, unknown, unoffered) is ignored; a frequency
   * not offered, a zone that is not one, a bad range, more than 4 ranges a
   * day, hours on with no range in the week, or a key of a feature that is
   * off is a 422, and nothing is saved.
   */
  updatePreferences = this.#handle(async (ctx, target): Promise<PreferencesResponse> => {
    this.#ensurePreferences()
    const update = await this.#preferencesValidator.validate(ctx.request.all())
    try {
      return await this.manager.setPreferences(target, update, translatorOf(ctx))
    } catch (error) {
      // Nothing was written: the client tries again. Answered here, as JSON,
      // whatever the app's exception handler does (final review B, m-8).
      if (error instanceof E_INBOX_PREFERENCES_BUSY) throw new HttpStop(503, error.message)
      // The week is checked on the hours as stored, once the row is locked:
      // the client's input, so a 422, never a 500.
      if (!(error instanceof E_INBOX_INVALID_PREFERENCES)) throw error
      const field = error.field ?? 'notificationHours'
      throw new vineErrors.E_VALIDATION_ERROR([
        { field, message: error.message, rule: 'preferences' },
      ])
    }
  })

  /**
   * Pauses notifications for the user until `until` (ISO 8601 with a zone,
   * in the future, at most 366 days ahead), in every tenant: new arrivals
   * are stored and counted but arrive quietly. Answers the change and the
   * counts as they now are, whose `pausedUntil` is the end saved. The
   * user's other tabs in this tenant are told; tabs in another tenant see
   * it on their next read. 404 while pausing is off, before validating.
   */
  pause = this.#handle(async (ctx, target) => {
    this.#ensurePause()
    const { until } = await pauseValidator.validate(ctx.request.all())
    try {
      await this.manager.pause(target, until, this.#exceptUid(ctx))
    } catch (error) {
      // The validator applies the manager's bounds a moment earlier: a time
      // at the very edge can pass it and be refused here. The client's
      // input, so a 422, never a 500.
      if (!(error instanceof E_INBOX_INVALID_PAUSE)) throw error
      throw new vineErrors.E_VALIDATION_ERROR([
        { field: 'until', message: error.message, rule: 'after' },
      ])
    }
    return this.#changed(target, { action: 'pause', ids: [] })
  })

  /**
   * Ends the user's pause. Answered the same with or without a running
   * pause: the counts say the state (`pausedUntil: null`). 404 while
   * pausing is off.
   */
  resume = this.#handle(async (ctx, target) => {
    this.#ensurePause()
    await this.manager.resume(target, this.#exceptUid(ctx))
    return this.#changed(target, { action: 'resume', ids: [] })
  })

  /**
   * Saves this browser as a device of the user (`PushSubscribeRequest`)
   * and remembers it in the device cookie. With `refresh: true` (the
   * page's own re-save) only a device the user still has is saved, found
   * by its endpoint whatever the cookie says (`push.refreshes`), and the
   * cookie is written again: one removed meanwhile, or whose endpoint is
   * another owner's, answers `subscribed: false` and the cookie is
   * forgotten, so a page loaded before the removal does not bring it back
   * and a refresh never moves another owner's row. 409
   * (`PushKeyChangedResponse`) for a subscription made with another VAPID
   * key than the current one, after the refresh rule (a
   * device the user no longer has is released first). 422 for an endpoint
   * outside `push.hosts` or keys it refuses; 404 while push is off, before
   * validating.
   */
  pushSubscribe = this.#handle(async (ctx, target): Promise<PushSubscribeResponse | void> => {
    this.#ensurePush()
    const request = await this.#subscribeValidator().validate(ctx.request.all())
    const current = deviceHashOf(ctx)
    if (
      request.refresh === true &&
      !(await this.manager.push.refreshes(target, request.endpoint, current))
    ) {
      forgetDevice(ctx)
      return { subscribed: false }
    }
    // Made with a key from before the app rotated them: nothing is stored
    // and the device (and its cookie) stay, so the page replaces the
    // subscription and saves it again; a `{ subscribed: false }` would
    // release the device instead.
    const key = request.applicationServerKey
    if (key !== undefined && this.manager.push.keyChanged(key)) {
      const body: PushKeyChangedResponse = {
        message:
          'This push subscription was made with another VAPID public key: subscribe again with the current one',
        reason: PUSH_KEY_CHANGED,
        publicKey: this.manager.config.push!.publicKey,
      }
      return ctx.response.status(409).send(body)
    }
    const subscription = await this.manager.push.subscribe(
      target,
      { ...request, expirationTime: request.expirationTime ?? null },
      {
        origin: originOf(ctx),
        userAgent: ctx.request.header('user-agent') ?? null,
        previous: current,
        refresh: request.refresh === true,
      }
    )
    // Gone between the write and the read back (a concurrent release, or
    // another person's subscribe of the same endpoint): not this user's.
    if (subscription === null) {
      forgetDevice(ctx)
      return { subscribed: false }
    }
    rememberDevice(ctx, subscription.endpointHash)
    return { subscribed: true }
  })

  /**
   * Removes the user's subscription of the endpoint, and forgets the
   * device cookie unless it names another endpoint (the page removing the
   * old endpoint of a key replacement keeps the new one's cookie). With
   * `current: true` (the browser's own subscription, the user turning push
   * off here), the device the cookie names goes too when it is the user's
   * (the endpoint the browser had before its push service renewed it), and
   * the cookie is forgotten; another user's device is never touched.
   */
  pushUnsubscribe = this.#handle(async (ctx, target): Promise<PushSubscribeResponse> => {
    this.#ensurePush()
    const { endpoint, current: isCurrent } = await pushUnsubscribeValidator.validate(
      ctx.request.all()
    )
    await this.manager.push.unsubscribe(target, endpoint)
    const current = deviceHashOf(ctx)
    if (isCurrent === true && current !== null && current !== endpointHash(endpoint)) {
      await this.manager.push.removeByHash(target, current)
      forgetDevice(ctx)
    } else if (current === null || current === endpointHash(endpoint)) {
      forgetDevice(ctx)
    }
    return { subscribed: false }
  })

  /**
   * Removes the subscription of the endpoint whoever owns it (decision 13
   * of Stage 5): the page posts it when the browser holds a subscription
   * the shared prop does not know as this user's. Nothing but that exact
   * endpoint's row can go.
   */
  pushRelease = this.#handle(async (ctx): Promise<PushSubscribeResponse> => {
    this.#ensurePush()
    const { endpoint } = await pushEndpointValidator.validate(ctx.request.all())
    await this.manager.push.release(endpoint)
    if (deviceHashOf(ctx) === endpointHash(endpoint)) forgetDevice(ctx)
    return { subscribed: false }
  })

  /** The user's devices, this browser marked `current`. */
  pushDevices = this.#handle(async (ctx, target): Promise<PushDevicesResponse> => {
    this.#ensurePush()
    return { devices: await this.manager.push.devices(target, deviceHashOf(ctx)) }
  })

  /**
   * Removes one of the user's devices and answers the list as it now is.
   * A device that is gone, or someone else's, changes nothing. Removing
   * this browser's own device forgets its cookie.
   */
  pushRemoveDevice = this.#handle(async (ctx, target): Promise<PushDevicesResponse> => {
    this.#ensurePush()
    await this.manager.push.removeDevice(target, ctx.params.id)
    const current = deviceHashOf(ctx)
    // On the primary: a replica that has not seen this browser's subscribe
    // yet would forget the cookie of a device that exists.
    const devices = await this.manager.push.devices(target, current, { mode: 'write' })
    if (current !== null && !devices.some((device) => device.current)) forgetDevice(ctx)
    return { devices }
  })

  /**
   * The service worker: one fixed file, read at boot, with no user needed
   * (browsers fetch it for updates with nobody signed in) and never cached
   * without asking. 404 while push is off.
   */
  pushWorker = async (ctx: HttpContext) => {
    const source = this.manager.config.push ? this.manager.push.workerSource() : null
    if (source === null) return ctx.response.status(404).send({ message: 'Not found' })
    ctx.response.header('Content-Type', 'text/javascript; charset=utf-8')
    ctx.response.header('Cache-Control', 'no-cache')
    return ctx.response.send(source)
  }

  /** The subscribe route's validator, for the push block now on (`#ensurePush` first). */
  #subscribeValidator(): ReturnType<typeof pushSubscribeValidator> {
    const push = this.manager.config.push!
    if (this.#pushSubscribeValidator?.push !== push) {
      this.#pushSubscribeValidator = { push, validator: pushSubscribeValidator(push.hosts) }
    }
    return this.#pushSubscribeValidator.validator
  }

  #ensurePush() {
    if (!this.manager.config.push) throw new HttpStop(404, 'Not found')
  }

  #ensurePause() {
    if (!this.manager.config.pause) throw new HttpStop(404, 'Not found')
  }

  #ensurePreferences() {
    if (!this.manager.config.preferences) throw new HttpStop(404, 'Not found')
  }

  async #snooze(
    ctx: HttpContext,
    target: NotifiableRef,
    ids: string[],
    until: Date,
    scope: AnnouncementScope | null
  ) {
    const stored = wholeSeconds(until)
    let changed: string[]
    try {
      changed = await this.manager.snooze(target, ids, stored, this.#exceptUid(ctx), scope)
    } catch (error) {
      // The validator applies the manager's bounds to the same value, but
      // reads the clock a moment earlier: a time at the very edge can pass
      // it and be refused here. The client's input, so a 422, never a 500.
      if (!(error instanceof RangeError)) throw error
      throw new vineErrors.E_VALIDATION_ERROR([
        { field: 'until', message: error.message, rule: 'after' },
      ])
    }
    return this.#changed(
      target,
      { action: 'snooze', ids: changed, until: stored.toISOString() },
      scope
    )
  }

  complete = this.#handle(async (ctx, target) => {
    if (!this.manager.config.actions.complete) throw new HttpStop(404, 'Not found')
    const row = await this.#find(ctx, target)
    const payload = await completeValidator.validate(ctx.request.all())
    // As in the reference: only an action that declares a result completes
    // the item (an index out of range, or an action without one, is 422).
    if (!row.data.actions?.[payload.action]?.result) {
      throw new vineErrors.E_VALIDATION_ERROR([
        {
          field: 'action',
          message: 'The action does not exist or declares no result',
          rule: 'result',
        },
      ])
    }
    const done = await this.manager.complete(
      target,
      { id: row.id },
      { action: payload.action },
      this.#exceptUid(ctx)
    )
    // Not applied: the row moved to the top under a new id after the
    // lookup (completing always writes a row it finds). A 404, which the
    // client reads as "replaced" once the arrival says so, rather than a
    // 200 with nothing that would lose the click silently.
    if (!done) throw new HttpStop(404, 'Not found')
    return this.#changed(target, { action: 'complete', ids: [row.id] })
  })

  /**
   * "Mark all" over the visible list. `before` lets the client limit it to
   * what it had loaded, so items that arrived meanwhile stay untouched.
   */
  markAll(action: 'read' | 'seen' | 'archive') {
    return this.#handle(async (ctx, target) => {
      this.#ensureEnabled(action)
      const payload = await this.#bulkValidator.validate(ctx.request.all())
      const scope = await this.#scope(target)
      const ids = await this.manager.markAll(
        target,
        action,
        {
          before: payload.before,
          category: payload.category,
          tab: payload.tab,
          onlyRead: action === 'archive' && payload.onlyRead === true,
        },
        this.#exceptUid(ctx),
        scope
      )
      return this.#changed(target, { action, ids }, scope)
    })
  }

  /**
   * Ids of other notifiables are dropped by the manager's scoped query, so a
   * mixed batch still succeeds for the user's own items. With selection
   * turned off (`selectable: false`) the route behaves as if it did not
   * exist, like a disabled action.
   */
  batch = this.#handle(async (ctx, target) => {
    if (!this.manager.config.selectable) throw new HttpStop(404, 'Not found')
    const payload: BatchPayload = await batchValidator.validate(ctx.request.all())
    const { action } = payload
    this.#ensureEnabled(action)
    // Announcements among the ids are acted on for the person (the ones they see).
    const scope = await this.#scope(target)
    // The validator keeps `until` only for snooze, where it is required.
    if (action === 'snooze') return this.#snooze(ctx, target, payload.ids, payload.until!, scope)
    if (action === 'unsnooze') {
      const ids = await this.manager.unsnooze(target, payload.ids, this.#exceptUid(ctx), scope)
      return this.#changed(target, { action, ids }, scope)
    }
    const ids = await this.manager.mark(target, payload.ids, action, this.#exceptUid(ctx), scope)
    return this.#changed(target, { action, ids }, scope)
  })

  /**
   * Marks the given items seen, such as the ones a panel showed. Unlike
   * `/batch` it does not depend on `selectable`: the panel needs it whether
   * or not users may select items (the reference's `seenItems`). Seen is
   * always allowed, like `/seen`.
   */
  seenItems = this.#handle(async (ctx, target) => {
    this.#ensureEnabled('seen')
    const payload = await seenItemsValidator.validate(ctx.request.all())
    const scope = await this.#scope(target)
    const ids = await this.manager.mark(target, payload.ids, 'seen', this.#exceptUid(ctx), scope)
    return this.#changed(target, { action: 'seen', ids }, scope)
  })

  /**
   * Lets an item be opened through a plain link (emails, a context menu
   * "open in new tab"): it is marked read on the way. A link made before
   * the row moved to the top under a new id (an email, an old tab) still
   * opens it: the lookup also goes by the ids the row had before. An id
   * nobody's row has ever had answers 404, as any unknown id does.
   *
   * A read entry point: ended snoozes come back first, so a link to a row
   * whose snooze ended resolves to the woken row (by its previous id) and
   * marks that one read. Marked first, the page it redirects to would wake
   * it back as unread.
   *
   * The item is found in whichever tenant of its owner it is (decision 10
   * of Stage 5, as the reference's `InboxController::open` does across
   * teams): a push or an e-mail of one tenant may be opened while
   * another is current. The lookup is still by the owner's type and id,
   * so another person's id answers 404 from any tenant. The item's own
   * tenant is then woken and the read happens there: its tabs hear it with
   * that tenant's counts, and the current tenant's hear nothing; the
   * redirect carries no counts. An item of the current tenant is found
   * first, at exactly the cost it had before; the owner's other tenants
   * are searched only for an id the current one does not know.
   *
   * The answer is a redirect to the item's url (`/` when it is unsafe),
   * except for an Inertia visit to another origin, which an XHR cannot
   * follow: that one gets Inertia's external location (409 with
   * `X-Inertia-Location`, through `ctx.inertia.location()` when the app's
   * Inertia middleware ran), so the client navigates the whole window.
   */
  open = this.#handle(async (ctx, target) => {
    await this.manager.wake(target)
    // The current tenant first, exactly as before (its own previous-id
    // budget); only an id it does not know is looked for in the owner's
    // other tenants.
    let row =
      (await this.manager.findByAnyId(target, ctx.params.id)) ??
      (await this.manager.findByAnyId(target, ctx.params.id, { anyTenant: true }))
    if (!row) return this.#openAnnouncement(ctx, target)
    let owner = target
    const tenantId = row.tenantId === '' ? null : row.tenantId
    if (tenantId !== (target.tenantId ?? null)) {
      owner = { type: target.type, id: target.id, tenantId }
      await this.manager.wake(owner)
      row = await this.manager.findByAnyId(owner, ctx.params.id)
      if (!row) throw new HttpStop(404, 'Not found')
    }
    // A notification: no announcement scope to read (`null`).
    await this.manager.mark(owner, [row.id], 'read', this.#exceptUid(ctx), null)
    return this.#redirect(ctx, row.data.url)
  })

  /**
   * `open` for an announcement the person sees in the current tenant
   * (read for them, in every tenant: decision 3), else a 404.
   */
  async #openAnnouncement(ctx: HttpContext, target: NotifiableRef) {
    const scope = await this.#scope(target)
    // The write client only when there is something to read (announcements on).
    const row =
      scope === null
        ? null
        : await this.manager.announcements.findVisible(
            target,
            ctx.params.id,
            scope,
            this.manager.announcements.writeClient()
          )
    if (!row) return this.#notFound(target, ctx.params.id, scope)
    await this.manager.mark(target, [row.id], 'read', this.#exceptUid(ctx), scope)
    return this.#redirect(ctx, row.data.url)
  }

  /** The redirect of `open` to the item's url, `/` when it is unsafe. */
  #redirect(ctx: HttpContext, target: string | null) {
    const url = safeUrl(target)
    // An Inertia visit (the page opening a push's item it has not loaded)
    // is an XHR, which cannot follow a redirect to another origin: Inertia's
    // external location makes the client navigate the whole window.
    if (ctx.request.header('X-Inertia') && !sameOrigin(ctx, url)) {
      const inertia = (ctx as { inertia?: { location?: (url: string) => void } }).inertia
      if (typeof inertia?.location === 'function') {
        inertia.location(url)
      } else {
        ctx.response.header('X-Inertia-Location', url)
        ctx.response.status(409)
      }
      return
    }
    ctx.response.redirect().toPath(url)
  }

  /**
   * Shared plumbing: resolves the notifiable (401 without one) and turns
   * validation errors and stops into responses.
   */
  #handle(handler: Handler) {
    return async (ctx: HttpContext) => {
      try {
        const target = await this.#target(ctx)
        if (!target) throw new HttpStop(401, 'Unauthenticated')
        return await handler(ctx, target)
      } catch (error) {
        if (error instanceof vineErrors.E_VALIDATION_ERROR) {
          return ctx.response.unprocessableEntity({ errors: error.messages })
        }
        if (error instanceof HttpStop) {
          return ctx.response.status(error.status).send({ message: error.message })
        }
        throw error
      }
    }
  }

  async #target(ctx: HttpContext): Promise<NotifiableRef | null> {
    // Apps usually only initialize auth globally; when the route itself was
    // not authenticated, a silent check loads the user without failing.
    const auth = (ctx as { auth?: { user?: unknown; check?: () => Promise<unknown> } }).auth
    if (auth && auth.user === undefined && typeof auth.check === 'function') {
      try {
        await auth.check()
      } catch (error) {
        // A guard that throws while checking (a store that is down, a
        // malformed token) means "not authenticated": with no user loaded
        // the default rule finds nobody and the route answers 401 rather
        // than a 500. A custom notifiable resolver still gets its say.
        ctx.logger.debug({ err: error }, 'adonis-inertia-notifications: auth check failed')
      }
    }
    return this.manager.targetFor(ctx)
  }

  /** A notification of the person by its id; never an announcement (complete, mute, unmute). */
  async #find(ctx: HttpContext, target: NotifiableRef) {
    const row = await this.manager.find(target, ctx.params.id)
    if (!row) throw new HttpStop(404, 'Not found')
    return row
  }

  /** The id of a notification of the person, or of an announcement they see; else a 404. */
  async #findEntry(
    ctx: HttpContext,
    target: NotifiableRef,
    scope: AnnouncementScope | null
  ): Promise<string> {
    const id: string = ctx.params.id
    if (await this.#exists(target, id, scope)) return id
    return this.#notFound(target, id, scope)
  }

  /**
   * A 404 for an id the person has no notification nor visible
   * announcement by, unless the read could not tell (Final re-review
   * m-5): with the action's scope not read, or the id an announcement
   * whose audience threw or timed out, a 503, which the client shows as a
   * failed action and keeps the row for, instead of dropping it as gone.
   */
  async #notFound(
    target: NotifiableRef,
    id: string,
    scope: AnnouncementScope | null
  ): Promise<never> {
    if (this.#failedScopes.has(target) || (await this.manager.announcements.undecided(id, scope))) {
      throw new HttpStop(503, UNDECIDED)
    }
    throw new HttpStop(404, 'Not found')
  }

  async #exists(target: NotifiableRef, id: string, scope: AnnouncementScope | null) {
    if (await this.manager.find(target, id)) return true
    if (scope === null) return false
    // On the primary, as the scope (an announcement published a moment ago).
    const client = this.manager.announcements.writeClient()
    return (await this.manager.announcements.findVisible(target, id, scope, client)) !== null
  }

  /**
   * The announcements' scope of an action, once per request, on the
   * primary; `null` while off (without a query) and when the read fails
   * (logged: the action goes on for the notifications).
   */
  async #scope(target: NotifiableRef): Promise<AnnouncementScope | null> {
    const { scope, failed } = await this.manager.announcements.actionScope(target)
    if (failed) this.#failedScopes.add(target)
    return scope
  }

  /**
   * After a single-item change that changed nothing: a 404 when the item
   * no longer has the id the route found it by (it moved to the top under
   * a new one meanwhile, or was deleted; an announcement withdrawn,
   * expired or removed), as if the lookup had missed it. An item still
   * there was already in the requested state: a no-op, 200.
   */
  async #stillThere(target: NotifiableRef, id: string, scope: AnnouncementScope | null) {
    if (!(await this.#exists(target, id, scope))) await this.#notFound(target, id, scope)
  }

  /**
   * Actions turned off in the config behave as if the route did not exist.
   * Read and seen are always available: they are the inbox itself.
   */
  #ensureEnabled(action: SwitchedAction) {
    const { actions } = this.manager.config
    const enabled =
      action === 'unread'
        ? actions.unread
        : action === 'archive' || action === 'unarchive'
          ? actions.archive
          : action === 'delete'
            ? actions.delete
            : action === 'snooze' || action === 'unsnooze'
              ? actions.snooze
              : action === 'mute' || action === 'unmute'
                ? actions.mute
                : true
    if (!enabled) throw new HttpStop(404, 'Not found')
  }

  #exceptUid(ctx: HttpContext): string | undefined {
    return ctx.request.header(TRANSMIT_UID_HEADER) || undefined
  }

  /**
   * The response of a write. Its counts do not wake ended snoozes: only the
   * GET reads do, so a write never brings back, in its own response, a row
   * it just changed (and with realtime off the client would count a row it
   * never received).
   */
  async #changed(
    target: NotifiableRef,
    change: InboxChange,
    scope?: AnnouncementScope | null
  ): Promise<ChangeResponse> {
    return { change, counts: await this.manager.counts(target, { wake: false, scope }) }
  }
}

/**
 * Whether a redirect target stays on the request's origin: a path does;
 * an absolute url does when its origin is the request's own.
 */
function sameOrigin(ctx: HttpContext, url: string): boolean {
  if (url.startsWith('/')) return true
  try {
    return new URL(url).origin === new URL(ctx.request.completeUrl()).origin
  } catch {
    return false
  }
}
