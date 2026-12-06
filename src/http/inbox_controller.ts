// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.: the push
// routes, the `open` route and the announcement half of the actions.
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
 * Thrown inside a handler to end the request with a plain status. The
 * routes answer JSON to `fetch`, so it bypasses the app's exception handler.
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

/** The answer for an id the announcements' read could not decide on. */
const UNDECIDED = 'Announcements unavailable, try again'

/** Every action a config switch can turn off, besides `complete`. */
type SwitchedAction = MarkAction | 'snooze' | 'unsnooze' | 'mute' | 'unmute'

/**
 * HTTP side of the inbox. Ownership comes from the request's notifiable,
 * never from the url: an id of someone else (or another tenant) is a 404.
 */
export class InboxController {
  #listValidator: ReturnType<typeof listValidator>
  #preferencesValidator: ReturnType<typeof preferencesUpdateValidator>
  #bulkValidator: ReturnType<typeof bulkValidator>
  /**
   * Built for the current push block: `fakePush()` may turn push on after boot.
   */
  #pushSubscribeValidator: {
    push: object
    validator: ReturnType<typeof pushSubscribeValidator>
  } | null = null
  /** The owners (one per request) whose action scope could not be read. */
  #failedScopes = new WeakSet<NotifiableRef>()

  constructor(protected manager: InboxManager) {
    this.#listValidator = listValidator(manager.config)
    this.#preferencesValidator = preferencesUpdateValidator(manager.config)
    this.#bulkValidator = bulkValidator(manager.config)
  }

  /**
   * The reads take the counts first: `counts()` brings back ended snoozes
   * before the rows are read.
   */
  index = this.#handle(async (ctx, target): Promise<ListResponse> => {
    const query = await this.#listValidator.validate(ctx.request.qs())
    // The announcements' scope once for the counts and the rows.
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
    // The lookup also goes by previous ids: an item that just came back has a
    // new id the client may not know yet. An announcement is found only when
    // the person sees it; any other id is a 404.
    //
    // Notifications first, then their counts: that read wakes due snoozes, so
    // a row that was itself due is looked up again. An announcement is read
    // on the primary: a lagging replica would answer a 404 right after the
    // publish (the tab would drop it for good) or count one too low.
    const announcements = this.manager.announcements
    let entry: InboxEntry | null = await this.manager.findEntry(target, ctx.params.id, null)
    let counts: InboxCounts | null = null
    if (entry) {
      const scope = await announcements.scopeFor(target)
      counts = await this.manager.counts(target, { scope })
      // A second lookup only when a due snooze may have been woken.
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
        // Not a "no": the scope or audience could not be read, and a 404
        // would make the client drop the item.
        throw new HttpStop(503, UNDECIDED)
      }
    }
    if (!entry || counts === null) throw new HttpStop(404, 'Not found')
    const [item] = await this.manager.serializeEntries(target, [entry], translatorOf(ctx))
    // An announcement has no quiet of its own: the person's pause and hours
    // decide whether the client plays its alerts.
    if (entry.kind === 'announcement' && (await this.manager.quietNow(target))) {
      return { item, counts, quiet: true }
    }
    return { item, counts }
  })

  /**
   * Single item state changes. An item that is the user's but already in the
   * requested state answers 200 with no ids; a foreign one, or one that moved
   * or went between the lookup and the write (`#stillThere`), answers 404.
   * An announcement the person sees is acted on for them alone (`delete`
   * removes it from their center).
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
   * Snoozes the item until `until` (ISO 8601 with a zone, at most a minute
   * in the past and {@link MAX_SNOOZE_DAYS} days ahead).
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
   * Mutes or unmutes the thread (the group) of the item, for the user in the
   * current tenant. An item without a group has no thread: 404.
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
   * even when no item of them is left. A GET, so its counts wake ended
   * snoozes (reads wake, writes do not: see `#changed`).
   */
  mutes = this.#handle(async (_ctx, target): Promise<MutesResponse> => {
    this.#ensureEnabled('mute')
    const counts = await this.manager.counts(target)
    return { mutes: await this.manager.mutes(target), counts }
  })

  /**
   * Ends the mute of a group named in the body, with no item needed.
   * Idempotent.
   */
  unmuteGroup = this.#handle(async (ctx, target) => {
    this.#ensureEnabled('unmute')
    const { group } = await unmuteGroupValidator.validate(ctx.request.all())
    await this.manager.unmute(target, group, this.#exceptUid(ctx))
    return this.#changed(target, { action: 'unmute', ids: [], group })
  })

  /**
   * The user's preferences table in the tenant, labels in the request's
   * locale. 404 while preferences are off.
   */
  preferences = this.#handle(async (ctx, target): Promise<PreferencesResponse> => {
    this.#ensurePreferences()
    return this.manager.preferencesFor(target, translatorOf(ctx))
  })

  /**
   * Saves choices (at least one of `preferences`, `channels`, `frequencies`,
   * `notificationHours`, `timezone`) and answers the table as it now is.
   * What cannot change (locked, unknown, unoffered) is ignored; invalid
   * input, or a key of a feature that is off, is a 422 and nothing is saved.
   */
  updatePreferences = this.#handle(async (ctx, target): Promise<PreferencesResponse> => {
    this.#ensurePreferences()
    const update = await this.#preferencesValidator.validate(ctx.request.all())
    try {
      return await this.manager.setPreferences(target, update, translatorOf(ctx))
    } catch (error) {
      // Nothing was written; answered as JSON whatever the app's handler does.
      if (error instanceof E_INBOX_PREFERENCES_BUSY) throw new HttpStop(503, error.message)
      // Checked on the hours as stored, under the row lock: client input, so 422.
      if (!(error instanceof E_INBOX_INVALID_PREFERENCES)) throw error
      const field = error.field ?? 'notificationHours'
      throw new vineErrors.E_VALIDATION_ERROR([
        { field, message: error.message, rule: 'preferences' },
      ])
    }
  })

  /**
   * Pauses notifications for the user, in every tenant, until `until` (ISO
   * 8601 with a zone, in the future, at most 366 days ahead): new arrivals
   * are stored and counted but arrive quietly. 404 while pausing is off.
   */
  pause = this.#handle(async (ctx, target) => {
    this.#ensurePause()
    const { until } = await pauseValidator.validate(ctx.request.all())
    try {
      await this.manager.pause(target, until, this.#exceptUid(ctx))
    } catch (error) {
      // A time at the very edge can pass the validator and fail here: 422.
      if (!(error instanceof E_INBOX_INVALID_PAUSE)) throw error
      throw new vineErrors.E_VALIDATION_ERROR([
        { field: 'until', message: error.message, rule: 'after' },
      ])
    }
    return this.#changed(target, { action: 'pause', ids: [] })
  })

  /**
   * Ends the user's pause; the same answer with or without one running.
   * 404 while pausing is off.
   */
  resume = this.#handle(async (ctx, target) => {
    this.#ensurePause()
    await this.manager.resume(target, this.#exceptUid(ctx))
    return this.#changed(target, { action: 'resume', ids: [] })
  })

  /**
   * Saves this browser as a device of the user and remembers it in the device
   * cookie. With `refresh: true` only a device the user still has is saved;
   * otherwise it answers `subscribed: false` and forgets the cookie. 409
   * (`PushKeyChangedResponse`) for a subscription made with another VAPID
   * key, 422 for an endpoint outside `push.hosts`. 404 while push is off.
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
    // Nothing is stored and the device stays, so the page replaces the
    // subscription; `{ subscribed: false }` would release the device.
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
   * Removes the user's subscription of the endpoint, and forgets the device
   * cookie unless it names another endpoint. With `current: true` (the user
   * turning push off here), the device the cookie names goes too when it is
   * the user's; another user's device is never touched.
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
   * Removes the subscription of the endpoint whoever owns it: for a browser
   * subscription the shared prop does not know as this user's. Only that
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
   * Removes one of the user's devices and answers the list. A device that is
   * gone, or someone else's, changes nothing.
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
   * The service worker: one fixed file, served uncached with no user needed
   * (browsers fetch it with nobody signed in). 404 while push is off.
   */
  pushWorker = async (ctx: HttpContext) => {
    const source = this.manager.config.push ? this.manager.push.workerSource() : null
    if (source === null) return ctx.response.status(404).send({ message: 'Not found' })
    ctx.response.header('Content-Type', 'text/javascript; charset=utf-8')
    ctx.response.header('Cache-Control', 'no-cache')
    return ctx.response.send(source)
  }

  /** The subscribe validator for the current push block (`#ensurePush` first). */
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
      // A time at the very edge can pass the validator and fail here: 422.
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
    // Only an action that declares a result completes the item.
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
    // The row moved under a new id after the lookup: a 404, which the client
    // reads as "replaced", rather than a silent 200 that would lose the click.
    if (!done) throw new HttpStop(404, 'Not found')
    return this.#changed(target, { action: 'complete', ids: [row.id] })
  })

  /**
   * "Mark all" over the visible list. `before` limits it to what the client
   * had loaded.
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
   * Ids of other notifiables are dropped, so a mixed batch still succeeds for
   * the user's own items. 404 while `selectable` is off.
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
   * `/batch` it does not depend on `selectable`. Seen is always allowed.
   */
  seenItems = this.#handle(async (ctx, target) => {
    this.#ensureEnabled('seen')
    const payload = await seenItemsValidator.validate(ctx.request.all())
    const scope = await this.#scope(target)
    const ids = await this.manager.mark(target, payload.ids, 'seen', this.#exceptUid(ctx), scope)
    return this.#changed(target, { action: 'seen', ids }, scope)
  })

  /**
   * Opens an item through a plain link (an email, "open in new tab") and marks
   * it read on the way. The lookup also goes by the ids the row had before,
   * and an unknown id answers 404. Ended snoozes come back first, so a link
   * to a woken row marks that row read.
   *
   * The item is found in whichever tenant of its owner it is, since a push or
   * an e-mail of one tenant may be opened while another is current; another
   * person's id still answers 404. The read happens in the item's own tenant,
   * whose tabs hear it with its counts. The current tenant is searched first.
   *
   * Answers a redirect to the item's url (`/` when unsafe). An Inertia visit
   * to another origin gets Inertia's external location (409), as an XHR
   * cannot follow a redirect.
   */
  open = this.#handle(async (ctx, target) => {
    await this.manager.wake(target)
    // The current tenant first, then the owner's other tenants.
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
   * (read for them, in every tenant), else a 404.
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
    // An XHR cannot follow a redirect to another origin: Inertia's external
    // location makes the client navigate the whole window.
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
    // The route may not be authenticated: a silent check loads the user.
    const auth = (ctx as { auth?: { user?: unknown; check?: () => Promise<unknown> } }).auth
    if (auth && auth.user === undefined && typeof auth.check === 'function') {
      try {
        await auth.check()
      } catch (error) {
        // A guard that throws (a store that is down) means "not authenticated":
        // the route answers 401 rather than 500. A custom resolver still gets
        // its say.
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
   * A 404 for an id the person has no notification nor visible announcement
   * by, or a 503 when the read could not tell (scope unread, or an audience
   * that threw or timed out), so the client keeps the row.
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
   * The announcements' scope of an action, once per request, on the primary;
   * `null` while off or when the read fails (logged).
   */
  async #scope(target: NotifiableRef): Promise<AnnouncementScope | null> {
    const { scope, failed } = await this.manager.announcements.actionScope(target)
    if (failed) this.#failedScopes.add(target)
    return scope
  }

  /**
   * After a change that changed nothing: a 404 when the item no longer has
   * the id the route found it by (moved, deleted, withdrawn or expired), else
   * a no-op 200.
   */
  async #stillThere(target: NotifiableRef, id: string, scope: AnnouncementScope | null) {
    if (!(await this.#exists(target, id, scope))) await this.#notFound(target, id, scope)
  }

  /**
   * Actions turned off in the config answer 404. Read and seen are always on.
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
   * The response of a write. Its counts do not wake ended snoozes (only GET
   * reads do), so a write never brings back a row it just changed.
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
