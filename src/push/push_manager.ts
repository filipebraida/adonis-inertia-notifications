// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.: storing a
// subscription by its endpoint hash, the most a person keeps, the device list
// and the device cookie (`src/Push.php`, `src/Http/Controllers/PushController.php`).
import { createHash } from 'node:crypto'
import type { HttpContext } from '@adonisjs/core/http'
import type { Logger } from '@adonisjs/core/logger'
import type { Database } from '@adonisjs/lucid/database'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { v7 } from 'uuid'

import {
  E_INBOX_INVALID_CONFIG,
  E_INBOX_INVALID_PUSH_SUBSCRIPTION,
  E_INBOX_OWNER_TOO_LONG,
} from '../errors.js'
import { isDeadlock, MAX_OWNER_LENGTH, sqlDateTime } from '../inbox/inbox_query.js'
import { INBOX_TEST_HOOKS } from '../inbox/internal.js'
import type {
  InboxPushSettings,
  NotifiableRef,
  PushDevice,
  PushJob,
  PushOwner,
  PushSubscribeRequest,
  ResolvedInboxConfig,
  ResolvedInboxPush,
} from '../types.js'
import type { Translator } from '../i18n.js'
import type { InboxNotification } from '../inbox/models/inbox_notification.js'
import { pushWithKeys, pushWithoutKeys } from '../define_config.js'
import { endpointProblem, isExpirationTime, normalizedAuth, normalizedP256dh } from './endpoint.js'
import { PUSH_FAKE, type RecordedPush } from './fake_hook.js'
import { generateVapidKeys } from './keys.js'
import { PushSubscription } from './models/push_subscription.js'
import { buildPayload, buildTestPayload, genericPushTitle, pushSourceOf } from './payload.js'
import { PushSender, type PushPayloadSource, type PushResult } from './sender.js'

/** The device cookie: signed, `httpOnly`, `sameSite: lax`, one year. It holds the endpoint hash of this browser's subscription. */
export const PUSH_DEVICE_COOKIE = 'inbox_push_device'

const QUEUE_WARNING_FACTOR = 10

const QUEUE_WARNING_EVERY_MS = 60_000

/** The most devices a person keeps: a new one removes the least recently active. */
export const MAX_PUSH_DEVICES = 20

const MAX_USER_AGENT = 1000

const MAX_ORIGIN = 255

const UPSERT_ATTEMPTS = 5

/** The origin as stored: an `http(s)` origin of at most 255 characters, else `null`. It comes from request headers, so anything else is dropped rather than used as the base of a push link. */
export function storedOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || value === '' || value.length > MAX_ORIGIN) return null
  if (!URL.canParse(value)) return null
  const url = new URL(value)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  return url.origin === value ? value : null
}

const HASH = /^[0-9a-f]{64}$/

export function endpointHash(endpoint: string): string {
  return createHash('sha256').update(endpoint).digest('hex')
}

export function asEndpointHash(value: unknown): string | null {
  return typeof value === 'string' && HASH.test(value) ? value : null
}

/** The endpoint hash this browser's device cookie holds, or `null` (unsigned or malformed). */
export function deviceCookieOf(ctx: HttpContext): string | null {
  try {
    return asEndpointHash(ctx.request.cookie(PUSH_DEVICE_COOKIE))
  } catch {
    // A partial context (an error page) may have no cookie parser.
    return null
  }
}

export function clearDeviceCookie(ctx: HttpContext): void {
  ctx.response.clearCookie(PUSH_DEVICE_COOKIE, { httpOnly: true, sameSite: 'lax' })
}

const FORGET_ATTEMPTS = 3
const FORGET_RETRY_MS = 25

export type PushSubscribeContext = {
  /** The origin the browser subscribed from: the base of its push links while `push.url` is unset. */
  origin: string | null
  userAgent: string | null
  /** The endpoint hash this browser had before: that subscription of the same owner is removed when the browser comes with another endpoint. */
  previous?: string | null
  /** A page's re-save: saves only a row of this owner, or a new one, never moving a row another owner holds. The write is conditional, so it holds against a concurrent subscribe of another person. */
  refresh?: boolean
}

let fakeVapidKeys: { publicKey: string; privateKey: string } | null = null

/** `inbox.push`: the browsers each person turned web push on in. A device is the person's, not the tenant's: reads and writes are scoped by owner type and id, except `release`, which needs the endpoint itself. */
export class PushManager {
  #worker: { source: string; version: string } | null = null
  #workerUrl: (() => string) | null = null
  #afterUpsert: (() => Promise<void>) | null = null
  #openPath: ((id: string) => string) | null = null
  #queue: Array<() => void> = []
  #running = 0
  #queueLoggedAt: number | null = null
  #openPathWarned = false
  #now: () => number = Date.now
  #translator: ((locale?: string) => Promise<PushTranslation>) | null = null
  #personKey: ((target: NotifiableRef) => string) | null = null
  #localeResolver: ((owner: { type: string; id: string }) => Promise<string | undefined>) | null =
    null
  #jobRunner: ((job: PushJob) => Promise<void>) | null = null
  #inFlight = new Set<Promise<void>>()
  #faked = false
  #fakeTurnedOn = false
  readonly #sender: PushSender

  constructor(
    readonly config: ResolvedInboxConfig,
    protected db: Database,
    protected logger?: Logger
  ) {
    this.#sender = new PushSender(config, db, logger)
  }

  get enabled(): boolean {
    return this.config.push !== null
  }

  /**
   * Stores the browser's subscription for the target's person and answers it (`null` when another
   * request moved or removed the row meanwhile). One row per endpoint: an endpoint another person
   * had moves to this one. The `previous` subscription and the least recently active devices past
   * {@link MAX_PUSH_DEVICES} are removed.
   *
   * Throws `E_INBOX_INVALID_PUSH_SUBSCRIPTION` before writing anything for an invalid endpoint,
   * keys, or expiration time, or an `applicationServerKey` that is not the current VAPID public
   * key; `E_INBOX_INVALID_CONFIG` while push is off.
   */
  async subscribe(
    target: NotifiableRef,
    request: PushSubscribeRequest,
    context: PushSubscribeContext
  ): Promise<PushSubscription | null> {
    const push = this.config.push
    if (!push) {
      throw new E_INBOX_INVALID_CONFIG([
        '"push" is not configured: inbox.push.subscribe() needs it',
      ])
    }
    const endpoint = request?.endpoint
    const problem = endpointProblem(endpoint, push.hosts)
    if (problem !== null) throw new E_INBOX_INVALID_PUSH_SUBSCRIPTION([problem])
    const p256dh = normalizedP256dh(request.keys?.p256dh)
    if (p256dh === null) {
      throw new E_INBOX_INVALID_PUSH_SUBSCRIPTION(['keys.p256dh must be a P-256 public key'])
    }
    const auth = normalizedAuth(request.keys?.auth)
    if (auth === null) {
      throw new E_INBOX_INVALID_PUSH_SUBSCRIPTION(['keys.auth must be a secret of 16 bytes'])
    }
    const expirationTime = request.expirationTime ?? null
    if (!isExpirationTime(expirationTime)) {
      throw new E_INBOX_INVALID_PUSH_SUBSCRIPTION([
        'expirationTime must be null or whole milliseconds up to the year 9999',
      ])
    }
    // A push service refuses a push signed with another key, so a device of an older key is never
    // stored (see `keyChanged`).
    const applicationServerKey =
      request.applicationServerKey === undefined
        ? push.publicKey
        : normalizedP256dh(request.applicationServerKey)
    if (applicationServerKey === null) {
      throw new E_INBOX_INVALID_PUSH_SUBSCRIPTION([
        'applicationServerKey must be a P-256 public key',
      ])
    }
    if (this.keyChanged(applicationServerKey)) {
      throw new E_INBOX_INVALID_PUSH_SUBSCRIPTION([
        'applicationServerKey is not the current VAPID public key: the browser must subscribe again with it',
      ])
    }
    const origin = storedOrigin(context.origin)

    const owner = personScope(target)
    const hash = endpointHash(endpoint)
    // Reads too go to the write connection: a replica that has not applied the write would answer
    // "not yours" and release the device.
    const client = this.db.connection(undefined, { mode: 'write' })
    const write = context.refresh === true ? this.#saveOwn.bind(this) : this.#upsert.bind(this)
    const saved = await write(client, owner, {
      ...owner,
      endpoint,
      endpoint_hash: hash,
      p256dh,
      auth,
      origin,
      user_agent:
        typeof context.userAgent === 'string' && context.userAgent !== ''
          ? context.userAgent.slice(0, MAX_USER_AGENT)
          : null,
      expires_at: expirationTime === null ? null : sqlDateTime(client, new Date(expirationTime)),
      vapid_public_key: applicationServerKey,
    })
    if (!saved) return null

    const previous = asEndpointHash(context.previous)
    if (previous !== null && previous !== hash) {
      await client
        .from(this.config.pushTable)
        .where(owner)
        .where('endpoint_hash', previous)
        .delete()
    }
    await this.#afterUpsert?.()
    // Scoped to the owner: another person's subscribe or a release may have taken the row since the
    // upsert.
    const subscription = await PushSubscription.query({ client })
      .where(owner)
      .where('endpoint_hash', hash)
      .first()
    if (!subscription) return null
    await this.#keepNewest(client, owner, subscription.id)
    return subscription
  }

  /** Whether a subscription made with this VAPID public key is of another key than the current one (the app rotated its keys). `false` while push is off. */
  keyChanged(applicationServerKey: string): boolean {
    const push = this.config.push
    if (!push) return false
    const given = normalizedP256dh(applicationServerKey)
    return given === null || given !== (normalizedP256dh(push.publicKey) ?? push.publicKey)
  }

  /** Inserts the row, or takes over the one of its endpoint hash, whoever owned it. MySQL may roll it back as a deadlock (gap locks on the unique index): it runs again. */
  async #upsert(
    client: QueryClientContract,
    _owner: PersonScope,
    fields: Record<string, unknown>
  ): Promise<boolean> {
    const merged = [...Object.keys(fields), 'updated_at']
    await this.#retryingDeadlocks(async () => {
      const now = sqlDateTime(client, new Date())
      await client
        .knexQuery()
        .table(this.config.pushTable)
        .insert({ id: v7(), ...fields, created_at: now, updated_at: now })
        .onConflict(['endpoint_hash'])
        .merge(merged)
    })
    return true
  }

  /** A refresh's write: updates the row of the endpoint hash only while it is the owner's, else inserts it unless a row has the hash. `false` when it wrote nothing. Two plain statements so it reads the same on SQLite, Postgres and MySQL (whose `ON DUPLICATE KEY UPDATE` takes no condition). */
  async #saveOwn(
    client: QueryClientContract,
    owner: PersonScope,
    fields: Record<string, unknown>
  ): Promise<boolean> {
    const table = this.config.pushTable
    return this.#retryingDeadlocks(async () => {
      const now = sqlDateTime(client, new Date())
      const updated = await client
        .from(table)
        .where(owner)
        .where('endpoint_hash', fields.endpoint_hash as string)
        .update({ ...fields, updated_at: now })
      if (affected(updated) > 0) return true
      await client
        .knexQuery()
        .table(table)
        .insert({ id: v7(), ...fields, created_at: now, updated_at: now })
        .onConflict(['endpoint_hash'])
        .ignore()
      // Only the owner's row counts: the insert is ignored for a row of the hash.
      const row = await client
        .from(table)
        .where(owner)
        .where('endpoint_hash', fields.endpoint_hash as string)
        .select('id')
        .first()
      return Boolean(row)
    })
  }

  async #retryingDeadlocks<T>(write: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await write()
      } catch (error) {
        if (!isDeadlock(error) || attempt >= UPSERT_ATTEMPTS - 1) throw error
      }
    }
  }

  /** Removes the person's least recently active devices past the most kept, never `kept`. Only rows read here are removed. */
  async #keepNewest(client: QueryClientContract, owner: PersonScope, kept: string) {
    const others = await client
      .from(this.config.pushTable)
      .where(owner)
      .whereNot('id', kept)
      .orderBy('updated_at', 'desc')
      .orderBy('id', 'desc')
      .select('id')
    const excess = others.slice(MAX_PUSH_DEVICES - 1).map((row: { id: string }) => row.id)
    if (excess.length === 0) return
    await client.from(this.config.pushTable).where(owner).whereIn('id', excess).delete()
  }

  [INBOX_TEST_HOOKS]() {
    return {
      afterUpsert: (hook: (() => Promise<void>) | null) => {
        this.#afterUpsert = hook
      },
      useFetch: (fetcher: Parameters<PushSender['useFetch']>[0]) => this.#sender.useFetch(fetcher),
      useTimeout: (ms: number) => this.#sender.useTimeout(ms),
      setClock: (now: () => number) => {
        this.#now = now
      },
    }
  }

  /**
   * `fakePush()` of `./testing`: with a recorder, each push is recorded instead of sent, and runs
   * at once, not through `push.dispatch`. A `push` block without keys is turned on with a generated
   * pair; the worker's source and the sign-in and sign-out listeners were set up at boot, so they
   * stay off. `null` removes the recorder. Throws while a fake is installed.
   *
   * @internal
   */
  [PUSH_FAKE](record: ((push: RecordedPush) => void) | null): void {
    if (record === null) {
      this.#sender.useRecorder(null)
      this.#faked = false
      if (this.#fakeTurnedOn) {
        this.#fakeTurnedOn = false
        ;(this.config as { push: ResolvedInboxPush | null }).push = null
      }
      return
    }
    if (this.#faked) {
      throw new Error(
        'fakePush(): a fake is already installed on this inbox; await its restore() before installing another'
      )
    }
    if (this.config.push === null) {
      // One pair for every fake of the process, so a device stored under an earlier fake is not
      // skipped as another VAPID key.
      fakeVapidKeys ??= generateVapidKeys()
      const push = pushWithKeys(this.config, {
        ...fakeVapidKeys,
        subject: 'mailto:push-tests@example.com',
      })
      if (push === null) {
        throw new E_INBOX_INVALID_CONFIG([
          '"push" is not configured in config/inbox.ts: fakePush() turns on a push block whose keys are unset, not a missing one',
        ])
      }
      ;(this.config as { push: ResolvedInboxPush | null }).push = push
      this.#fakeTurnedOn = true
    }
    this.#sender.useRecorder(record)
    this.#faked = true
  }

  /** Sends a push to every device of the target's person now, and answers what happened to each. `payload` is one for every device, or made per base url. No result while push is off or without a device. */
  send(target: NotifiableRef, payload: PushPayloadSource): Promise<PushResult[]> {
    return this.#sender.send(target, payload)
  }

  /** Sends the test push to every device of the target's person now, in the app's default locale. What `node ace inbox:push:test` sends. */
  async sendTest(target: NotifiableRef): Promise<PushResult[]> {
    const { translator, lang } = await this.#translation()
    const icon = this.config.push?.icon ?? null
    return this.#sender.send(target, (base) => buildTestPayload(base, { translator, lang, icon }))
  }

  /**
   * Sends the push a `PushJob` describes: what a queue worker calls with the job `push.dispatch`
   * was given. The row is read again; a row that is gone, read, archived or quiet pushes nothing,
   * nor does one whose owner's push preference is off (unless the category is locked or the job is
   * `critical`). Dead subscriptions are removed and failures are logged, never thrown.
   *
   * The job is trusted as far as `critical` goes: take jobs only from the app's own queue, never
   * from a request. Rejects (a `TypeError`) only for something that is not such a job.
   *
   *   // in the queue's worker
   *   await inbox.push.deliver(job)
   */
  async deliver(job: PushJob): Promise<void> {
    const valid = pushJobOf(job)
    if (!this.enabled || this.#jobRunner === null) return
    try {
      await this.#jobRunner(valid)
    } catch (error) {
      this.logger?.error(
        { err: error },
        'adonis-inertia-notifications: a push failed; the notification was stored'
      )
    }
  }

  /** @internal */
  useJobRunner(runner: ((job: PushJob) => Promise<void>) | null): void {
    this.#jobRunner = runner
  }

  /**
   * Pushes a stored inbox row to its owner's devices, in the app's default locale.
   *
   * @internal The inbox calls it once the row is committed.
   */
  async deliverRow(target: NotifiableRef, row: InboxNotification): Promise<void> {
    const openPath = this.#openPathOf(row.id)
    await this.#sender.sendBuilt(
      target,
      async () => {
        const { translator, lang } = await this.#translation(await this.#localeOf(target))
        return (base: string) =>
          buildPayload(row, this.config, base, {
            translator,
            lang,
            ...(openPath === null ? {} : { openPath: () => openPath }),
          })
      },
      this.#faked ? pushSourceOf(row) : null
    )
  }

  /** The path of a row's `open` route as the router builds it; `null` when it cannot (the configured prefix is used then). */
  #openPathOf(id: string): string | null {
    if (this.#openPath === null) return null
    try {
      return this.#openPath(id)
    } catch (error) {
      // Once: it fails the same way for every push.
      if (!this.#openPathWarned) {
        this.#openPathWarned = true
        this.logger?.warn(
          { err: error },
          'adonis-inertia-notifications: the router cannot build the open route of a push (a route parameter around router.notifications()?); the links use "routePrefix" and may not open (said once)'
        )
      }
      return null
    }
  }

  /**
   * Runs a push's sending after the commit, not awaited: through `push.dispatch` when the app gave
   * one, else by the default dispatcher, which runs at most `push.concurrency` sends at once and
   * queues the others in memory. Failures are logged, never thrown. `settled()` waits for it.
   *
   * @internal
   */
  dispatch(send: () => Promise<void>, job: PushJob): void {
    const run = (): Promise<void> => {
      const running = (async () => {
        try {
          await send()
        } catch (error) {
          this.logger?.error(
            { err: error },
            'adonis-inertia-notifications: a push failed; the notification was stored'
          )
        }
      })()
      this.track(running)
      return running
    }
    const hook = this.#faked ? null : (this.config.push?.dispatch ?? null)
    if (hook === null) {
      this.#enqueue(run)
      return
    }
    const failed = (error: unknown) =>
      this.logger?.error(
        { err: error },
        'adonis-inertia-notifications: "push.dispatch" threw or rejected; the push may not have been sent (the notification was stored)'
      )
    try {
      const returned: unknown = hook(run, job)
      // A queue that is down rejects the promise the hook returns: caught here, or it would stop
      // the process.
      if (
        returned !== null &&
        (typeof returned === 'object' || typeof returned === 'function') &&
        typeof (returned as PromiseLike<unknown>).then === 'function'
      ) {
        Promise.resolve(returned as PromiseLike<unknown>).catch(failed)
      }
    } catch (error) {
      failed(error)
    }
  }

  #enqueue(run: () => Promise<void>): void {
    const limit = this.config.push?.concurrency ?? 50
    let release!: () => void
    this.track(new Promise<void>((resolve) => (release = resolve)))
    const start = () => {
      this.#running++
      void run().finally(() => {
        this.#running--
        release()
        this.#queue.shift()?.()
        if (this.#queue.length <= QUEUE_WARNING_FACTOR * limit) this.#queueLoggedAt = null
      })
    }
    if (this.#running < limit) start()
    else {
      this.#queue.push(start)
      this.#warnLongQueue(limit)
    }
  }

  /** A queue past {@link QUEUE_WARNING_FACTOR} × `push.concurrency` is logged, at most once a minute: every send is held in memory and lost if the process stops. */
  #warnLongQueue(limit: number) {
    const queued = this.#queue.length
    if (queued <= QUEUE_WARNING_FACTOR * limit) return
    const now = this.#now()
    if (this.#queueLoggedAt !== null && now - this.#queueLoggedAt < QUEUE_WARNING_EVERY_MS) return
    this.#queueLoggedAt = now
    this.logger?.warn(
      { queued, concurrency: limit },
      `adonis-inertia-notifications: ${queued} pushes are waiting to be sent, in memory (push.concurrency ${limit}); for large sends, hand them to a queue through "push.dispatch"`
    )
  }

  /**
   * Counts a promise in `settled()` until it settles. It must never reject.
   *
   * @internal
   */
  track(promise: Promise<void>): void {
    this.#inFlight.add(promise)
    void promise.finally(() => this.#inFlight.delete(promise))
  }

  /**
   * Settles once every push dispatched so far is done, the queued ones included: for a script that
   * exits after sending, and for tests. Never rejects.
   *
   * A push of a send made in a transaction is dispatched when it commits, so call `settled()` after
   * the transaction, not inside it. Under a global test transaction, a send in a transaction of its
   * own is dispatched only when the global one commits, which the fake therefore never sees.
   */
  async settled(): Promise<void> {
    while (this.#inFlight.size > 0) await Promise.allSettled([...this.#inFlight])
  }

  /**
   * The path of a row's `open` route, set by `router.notifications()`.
   *
   * @internal
   */
  useOpenPath(resolver: ((id: string) => string) | null): void {
    this.#openPath = resolver
  }

  /** @internal */
  useTranslator(resolver: ((locale?: string) => Promise<PushTranslation>) | null): void {
    this.#translator = resolver
  }

  /** @internal */
  useLocaleOf(
    resolver: ((owner: { type: string; id: string }) => Promise<string | undefined>) | null
  ): void {
    this.#localeResolver = resolver
  }

  async #localeOf(target: NotifiableRef): Promise<string | undefined> {
    if (this.#localeResolver === null) return undefined
    return this.#localeResolver({ type: target.type, id: target.id })
  }

  async #translation(locale?: string): Promise<PushTranslation> {
    if (this.#translator === null || this.config.translate === false) {
      return { translator: null, lang: null }
    }
    try {
      return await this.#translator(locale)
    } catch (error) {
      this.logger?.error(
        { err: error },
        'adonis-inertia-notifications: the push translator failed; sending untranslated'
      )
      return { translator: null, lang: null }
    }
  }

  /**
   * Stops this browser receiving pushes: removes the device its cookie points to, whoever owns it,
   * and forgets the cookie. What the sign-out listener does, for an app's own flows.
   *
   * The cookie is forgotten at once, before anything is awaited; the promise resolves once the row
   * is removed. Never rejects: a failing delete is tried {@link FORGET_ATTEMPTS} times, then logged
   * without the endpoint or a key.
   */
  forgetDevice(ctx: HttpContext): Promise<void> {
    if (!this.enabled) return Promise.resolve()
    const hash = deviceCookieOf(ctx)
    if (hash === null) return Promise.resolve()
    try {
      clearDeviceCookie(ctx)
    } catch (error) {
      this.#logForget(error)
    }
    return this.#track(async () => {
      // The cookie is gone already, so nothing would link this browser to its row again: retry
      // before logging.
      for (let attempt = 1; ; attempt++) {
        try {
          await this.db
            .connection()
            .from(this.config.pushTable)
            .where('endpoint_hash', hash)
            .delete()
          return
        } catch (error) {
          if (attempt >= FORGET_ATTEMPTS) throw error
          await new Promise((resolve) => setTimeout(resolve, FORGET_RETRY_MS * attempt))
        }
      }
    })
  }

  /**
   * On a sign-in: removes the device of this endpoint hash unless it is the signing-in owner's. An
   * owner that cannot be named (`ownerOf` throws, answers `null`, or gives an unusable type or id)
   * counts as someone else, and the device goes. Never rejects.
   *
   * @internal The sign-in listener.
   */
  forgetForeignDevice(
    hash: string,
    ownerOf: () => PushOwner | null | Promise<PushOwner | null>
  ): Promise<void> {
    const valid = asEndpointHash(hash)
    if (!this.enabled || valid === null) return Promise.resolve()
    return this.#track(async () => {
      let owner: { notifiable_type: string; notifiable_id: string } | null = null
      try {
        owner = usableOwner(await ownerOf())
      } catch (error) {
        // The user cannot be named, so the device goes.
        this.#logForget(
          error,
          'the signing-in user could not be named (push.ownerOf or inboxTarget() threw); removed the push device of this browser'
        )
      }
      const query = this.db.connection().from(this.config.pushTable).where('endpoint_hash', valid)
      if (owner !== null) {
        const { notifiable_type: type, notifiable_id: id } = owner
        query.whereNot((q) => q.where('notifiable_type', type).where('notifiable_id', id))
      }
      await query.delete()
    })
  }

  #track(work: () => Promise<void>): Promise<void> {
    const running = (async () => {
      try {
        await work()
      } catch (error) {
        this.#logForget(error)
      }
    })()
    this.#inFlight.add(running)
    void running.finally(() => this.#inFlight.delete(running))
    return running
  }

  /** Logged by name and message only, never the endpoint or a key. A logger that throws is ignored. */
  #logForget(error: unknown, what = 'failed to forget the push device of this browser') {
    try {
      this.logger?.error(
        { err: { name: (error as Error)?.name, message: redacted(error) } },
        `adonis-inertia-notifications: ${what}`
      )
    } catch {
      // Nothing left to tell it to.
    }
  }

  async unsubscribe(target: NotifiableRef, endpoint: string): Promise<boolean> {
    if (typeof endpoint !== 'string') return false
    const deleted = await this.db
      .connection()
      .from(this.config.pushTable)
      .where(personScope(target))
      .where('endpoint_hash', endpointHash(endpoint))
      .delete()
    return affected(deleted) > 0
  }

  /**
   * Removes the target's person's device of this endpoint hash, never another owner's; whether
   * there was one.
   *
   * @internal
   */
  async removeByHash(target: NotifiableRef, hash: string): Promise<boolean> {
    const valid = asEndpointHash(hash)
    if (valid === null) return false
    const deleted = await this.db
      .connection()
      .from(this.config.pushTable)
      .where(personScope(target))
      .where('endpoint_hash', valid)
      .delete()
    return affected(deleted) > 0
  }

  /** Removes the subscription of this endpoint, whoever owns it: the browser that holds the endpoint proves it is its own. Whether there was one. */
  async release(endpoint: string): Promise<boolean> {
    if (typeof endpoint !== 'string' || endpoint === '') return false
    const deleted = await this.db
      .connection()
      .from(this.config.pushTable)
      .where('endpoint_hash', endpointHash(endpoint))
      .delete()
    return affected(deleted) > 0
  }

  /** The person's devices, most recently active first, with `current` on the one whose hash is `currentHash`. `mode: 'write'` reads on the write connection, for a caller that acts on the answer. */
  async devices(
    target: NotifiableRef,
    currentHash?: string | null,
    options: { mode?: 'write' } = {}
  ): Promise<PushDevice[]> {
    const current = asEndpointHash(currentHash)
    const client =
      options.mode === 'write' ? this.db.connection(undefined, { mode: 'write' }) : undefined
    const rows = await PushSubscription.query(client ? { client } : {})
      .where(personScope(target))
      .orderBy('updated_at', 'desc')
      .orderBy('id', 'desc')
    return rows.map((row) => ({
      id: row.id,
      browser: row.browser(),
      platform: row.platform(),
      activeAt: row.updatedAt.toJSDate().toISOString(),
      current: current !== null && row.endpointHash === current,
    }))
  }

  async removeDevice(target: NotifiableRef, id: string): Promise<boolean> {
    if (typeof id !== 'string' || id === '') return false
    const deleted = await this.db
      .connection()
      .from(this.config.pushTable)
      .where(personScope(target))
      .where('id', id)
      .delete()
    return affected(deleted) > 0
  }

  /** Removes every device of the person, in every tenant, and answers how many. For account deletion; runs while push is off too. */
  async forgetOwner(target: NotifiableRef): Promise<number> {
    if (this.config.push === null && !pushWithoutKeys(this.config)) return 0
    const deleted = await this.db
      .connection()
      .from(this.config.pushTable)
      .where(personScope(target))
      .delete()
    return affected(deleted)
  }

  /** Whether the person has any device. Read on the write connection: a replica that has not seen a subscribe yet would drop the person's held push. */
  async hasDevices(target: NotifiableRef): Promise<boolean> {
    const row = await this.db
      .connection(undefined, { mode: 'write' })
      .from(this.config.pushTable)
      .where(personScope(target))
      .select('id')
      .first()
    return Boolean(row)
  }

  /** The person's device of this endpoint hash, or `null`. Read on the write connection: the browser acts on "not a device of yours", so a lagging replica must not answer it. */
  async device(
    target: NotifiableRef,
    hash: string | null | undefined
  ): Promise<PushSubscription | null> {
    const valid = asEndpointHash(hash)
    if (valid === null) return null
    const client = this.db.connection(undefined, { mode: 'write' })
    return PushSubscription.query({ client })
      .where(personScope(target))
      .where('endpoint_hash', valid)
      .first()
  }

  /** Whether a page's re-save of this endpoint may save it for the target's person: the endpoint's row is theirs (whatever the cookie says), or no row has it and the cookie names one of their devices (a renewed endpoint). Never when the row is another owner's. Read on the write connection. */
  async refreshes(
    target: NotifiableRef,
    endpoint: string,
    currentHash: string | null | undefined
  ): Promise<boolean> {
    if (typeof endpoint !== 'string') return false
    const client = this.db.connection(undefined, { mode: 'write' })
    const row = await client
      .from(this.config.pushTable)
      .where('endpoint_hash', endpointHash(endpoint))
      .select('notifiable_type', 'notifiable_id')
      .first()
    if (row) {
      const owner = personScope(target)
      return (
        row.notifiable_type === owner.notifiable_type &&
        String(row.notifiable_id) === owner.notifiable_id
      )
    }
    return (await this.device(target, currentHash)) !== null
  }

  /**
   * The `push` key of the shared prop: public key, worker url with its version, whether
   * `currentHash` is a device of the person, their opaque key, and `preview`. No query without a
   * cookie.
   *
   * @internal
   */
  async settings(
    target: NotifiableRef,
    currentHash: string | null,
    translator: Translator = null
  ): Promise<InboxPushSettings> {
    const push = this.config.push!
    const subscribed =
      asEndpointHash(currentHash) !== null && (await this.device(target, currentHash)) !== null
    return {
      publicKey: push.publicKey,
      worker: `${this.#workerUrl?.() ?? `${this.config.routePrefix}/push/worker.js`}?v=${this.#worker?.version ?? ''}`,
      subscribed,
      owner: this.#personKey?.(target) ?? '',
      ...(push.preview === 'generic'
        ? { preview: 'generic' as const, genericTitle: genericPushTitle(translator) }
        : { preview: 'full' as const }),
    }
  }

  /** @internal */
  usePersonKey(resolver: ((target: NotifiableRef) => string) | null): void {
    this.#personKey = resolver
  }

  /**
   * The service worker's source, read once at boot. The worker route serves exactly it, and its
   * hash is the version in the url.
   *
   * @internal
   */
  useWorker(source: string | null): void {
    this.#worker =
      source === null
        ? null
        : { source, version: createHash('sha256').update(source).digest('hex').slice(0, 16) }
  }

  workerSource(): string | null {
    return this.#worker?.source ?? null
  }

  /** @internal */
  useWorkerUrl(resolver: (() => string) | null): void {
    this.#workerUrl = resolver
  }
}

type PersonScope = { notifiable_type: string; notifiable_id: string }

const PUSH_JOB_KIND = 'adonis-inertia-notifications:push'

function pushJobOf(value: unknown): PushJob {
  const record = (input: unknown): Record<string, unknown> | null =>
    typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : null
  const job = record(value)
  const owner = record(job?.owner)
  const nonEmpty = (input: unknown): input is string => typeof input === 'string' && input !== ''
  if (
    job === null ||
    job.kind !== PUSH_JOB_KIND ||
    owner === null ||
    !nonEmpty(owner.type) ||
    !nonEmpty(owner.id) ||
    !(job.tenantId === null || nonEmpty(job.tenantId)) ||
    !nonEmpty(job.id) ||
    typeof job.critical !== 'boolean'
  ) {
    throw new TypeError(
      `adonis-inertia-notifications: inbox.push.deliver() takes the job push.dispatch was given ({ kind: '${PUSH_JOB_KIND}', owner: { type, id }, tenantId, id, critical }), as JSON.parse(JSON.stringify(job)) gives it back`
    )
  }
  return {
    kind: PUSH_JOB_KIND,
    owner: { type: owner.type, id: owner.id },
    tenantId: job.tenantId as string | null,
    id: job.id,
    critical: job.critical,
  }
}

export type PushTranslation = { translator: Translator; lang: string | null }

function personScope(target: NotifiableRef): PersonScope {
  const scope = { notifiable_type: target.type, notifiable_id: target.id }
  for (const [field, value] of Object.entries(scope)) {
    if (value.length > MAX_OWNER_LENGTH) {
      throw new E_INBOX_OWNER_TOO_LONG([field, value.length, MAX_OWNER_LENGTH])
    }
  }
  return scope
}

/**
 * An error's message without a URL in it: a driver's message may quote a statement, and a device's
 * endpoint is a capability.
 *
 * @internal
 */
export function redacted(error: unknown): string {
  try {
    const message = error instanceof Error ? error.message : String(error)
    return String(message).replace(/https?:\/\/\S+/g, '[url]')
  } catch {
    return '[unprintable error]'
  }
}

/** The owner columns of a signing-in owner, or `null` when it names no row: an empty type or id, or longer than the columns. The id is compared as `String(id)`, so `1`, `1n` and `'1'` are one owner. */
function usableOwner(owner: unknown): { notifiable_type: string; notifiable_id: string } | null {
  if (typeof owner !== 'object' || owner === null) return null
  const { type, id } = owner as { type?: unknown; id?: unknown }
  if (typeof type !== 'string' || type === '') return null
  if (
    typeof id !== 'string' &&
    typeof id !== 'bigint' &&
    !(typeof id === 'number' && Number.isFinite(id))
  ) {
    return null
  }
  const text = String(id)
  if (text === '' || type.length > MAX_OWNER_LENGTH || text.length > MAX_OWNER_LENGTH) return null
  return { notifiable_type: type, notifiable_id: text }
}

function affected(result: unknown): number {
  const value = Array.isArray(result) ? result[0] : result
  return typeof value === 'number' ? value : Number(value ?? 0)
}
