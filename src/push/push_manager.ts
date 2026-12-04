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

/**
 * The device cookie: signed, `httpOnly`, `sameSite: lax`, one year. It
 * holds the endpoint hash of this browser's subscription, which tells
 * "this browser" apart (`subscribed` in the shared prop, `current` in the
 * device list).
 */
export const PUSH_DEVICE_COOKIE = 'inbox_push_device'

/** A default queue longer than this many times `push.concurrency` is logged. */
const QUEUE_WARNING_FACTOR = 10

/** How often a queue that stays long is logged again, at most. */
const QUEUE_WARNING_EVERY_MS = 60_000

/** The most devices a person keeps: a new one removes the least recently active. */
export const MAX_PUSH_DEVICES = 20

/** The longest user agent stored. */
const MAX_USER_AGENT = 1000

/** The width of the `origin` column. */
const MAX_ORIGIN = 255

/** How many times an upsert MySQL rolled back as a deadlock runs again. */
const UPSERT_ATTEMPTS = 5

/**
 * The origin as stored: an `http(s)` origin (`https://app.acme.com`, the
 * way `URL.origin` writes it) of at most 255 characters, else `null`. It
 * comes from request headers, so anything else is dropped rather than
 * kept as the base of a push's link (Task 2 review M5).
 */
export function storedOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || value === '' || value.length > MAX_ORIGIN) return null
  if (!URL.canParse(value)) return null
  const url = new URL(value)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  return url.origin === value ? value : null
}

/** An endpoint hash as the cookie and the table hold it. */
const HASH = /^[0-9a-f]{64}$/

/** The SHA-256 of an endpoint, in hex: the table's unique key. */
export function endpointHash(endpoint: string): string {
  return createHash('sha256').update(endpoint).digest('hex')
}

/** A cookie value that can be an endpoint hash, or `null`. */
export function asEndpointHash(value: unknown): string | null {
  return typeof value === 'string' && HASH.test(value) ? value : null
}

/**
 * The endpoint hash this browser's device cookie holds, or `null`: a
 * cookie the app did not sign, or that holds anything but a hash, counts
 * as none.
 */
export function deviceCookieOf(ctx: HttpContext): string | null {
  try {
    return asEndpointHash(ctx.request.cookie(PUSH_DEVICE_COOKIE))
  } catch {
    // A partial context (an error page) may have no cookie parser.
    return null
  }
}

/** Forgets this browser's device cookie (on this response). */
export function clearDeviceCookie(ctx: HttpContext): void {
  ctx.response.clearCookie(PUSH_DEVICE_COOKIE, { httpOnly: true, sameSite: 'lax' })
}

/** How many times a sign-out tries to delete the browser's device before it logs the failure. */
const FORGET_ATTEMPTS = 3
/** The wait before the next attempt, times the attempts made: 25 ms, then 50 ms. */
const FORGET_RETRY_MS = 25

/** What `subscribe` needs besides the browser's subscription. */
export type PushSubscribeContext = {
  /**
   * The origin the browser subscribed from (`https://app.acme.com`), the
   * base of its pushes' links while `push.url` is unset. Stored only when it
   * is an http(s) origin of at most 255 characters, else as `null`.
   */
  origin: string | null
  /** The browser's user agent, for the device list; cut to 1000 characters. */
  userAgent: string | null
  /**
   * The endpoint hash this browser had before (its device cookie): a
   * subscription of the same owner under it is removed when the browser
   * comes with another endpoint.
   */
  previous?: string | null
  /**
   * A page's re-save (`refresh: true`): saves only a row of this owner, or
   * a new one, never moving a row another owner holds (`null` then, and
   * `previous` is left alone). The write itself is conditional, so it holds
   * against a concurrent subscribe of another person.
   */
  refresh?: boolean
}

/** The VAPID pair `fakePush()` turns a keyless block on with: one per process. */
let fakeVapidKeys: { publicKey: string; privateKey: string } | null = null

/**
 * `inbox.push`: the browsers each person turned web push on in. A device
 * is the person's, not the tenant's (decision 10 of Stage 5): every read
 * and write is scoped by owner type and id, never by tenant, and never
 * reaches another person's devices, except `release`, which needs the
 * endpoint itself.
 */
export class PushManager {
  #worker: { source: string; version: string } | null = null
  #workerUrl: (() => string) | null = null
  /** Test hook: runs after `subscribe` wrote its row, before it reads it back. */
  #afterUpsert: (() => Promise<void>) | null = null
  #openPath: ((id: string) => string) | null = null
  /** Sends of the default dispatcher waiting for a free slot, in order. */
  #queue: Array<() => void> = []
  /** How many sends of the default dispatcher are running. */
  #running = 0
  /** When the long queue was last logged (`#now`'s clock), or `null` while it is short. */
  #queueLoggedAt: number | null = null
  /** Whether the open link's fallback was logged: once per manager (one per app process). */
  #openPathWarned = false
  #now: () => number = Date.now
  #translator: ((locale?: string) => Promise<PushTranslation>) | null = null
  #personKey: ((target: NotifiableRef) => string) | null = null
  #localeResolver: ((owner: { type: string; id: string }) => Promise<string | undefined>) | null =
    null
  /** The inbox's side of `deliver(job)`: reads the row again and pushes it if it still may. */
  #jobRunner: ((job: PushJob) => Promise<void>) | null = null
  /** The sends started and not yet settled (`settled()`). */
  #inFlight = new Set<Promise<void>>()
  /** Whether `fakePush()` is installed: pushes are recorded, run at once. */
  #faked = false
  /** Whether `fakePush()` turned push on (a block without keys), to turn it off again. */
  #fakeTurnedOn = false
  readonly #sender: PushSender

  constructor(
    readonly config: ResolvedInboxConfig,
    protected db: Database,
    protected logger?: Logger
  ) {
    this.#sender = new PushSender(config, db, logger)
  }

  /** Whether push is configured. */
  get enabled(): boolean {
    return this.config.push !== null
  }

  /**
   * Stores the browser's subscription for the target's person and answers
   * it (`null` when another request moved or removed the row meanwhile). One row per endpoint (by its hash): an endpoint another person had
   * moves to this one (a browser has one endpoint), and one this person
   * had is renewed and becomes the most recently active. The subscription
   * the browser had before under another endpoint (`previous`) is removed
   * when it is this person's, and so are the least recently active devices
   * past {@link MAX_PUSH_DEVICES}.
   *
   * The device is stored with the key the browser subscribed with
   * (`request.applicationServerKey`), else the current one.
   *
   * Throws `E_INBOX_INVALID_PUSH_SUBSCRIPTION` before writing anything for
   * an endpoint outside `push.hosts` (or not `https`, too long, with a user
   * name), keys that are not a P-256 point and a 16-byte secret, an
   * expiration time out of range, or an `applicationServerKey` that is not
   * the current VAPID public key (a device that could never receive a push
   * until it subscribes again); `E_INBOX_INVALID_CONFIG` while push is off.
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
    // The key the browser subscribed with: a push service refuses a push
    // signed with another, so a device of an older key is never stored
    // (the page replaces its subscription; see `keyChanged`).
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
    // On the write connection, reads too: the read-backs below decide what
    // the page is told right after the write (a `null` releases the
    // device), and a read replica that has not applied it yet would
    // answer "not yours". A global transaction is still given first.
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
    // Scoped to the owner: a concurrent subscribe of another person (or a
    // release) may have taken or removed the row since the upsert.
    const subscription = await PushSubscription.query({ client })
      .where(owner)
      .where('endpoint_hash', hash)
      .first()
    if (!subscription) return null
    await this.#keepNewest(client, owner, subscription.id)
    return subscription
  }

  /**
   * Whether a subscription made with this VAPID public key (URL-safe
   * base64, as `applicationServerKey` gives it) is of another key than the
   * current one: the app rotated its keys since. `false` while push is off.
   */
  keyChanged(applicationServerKey: string): boolean {
    const push = this.config.push
    if (!push) return false
    const given = normalizedP256dh(applicationServerKey)
    return given === null || given !== (normalizedP256dh(push.publicKey) ?? push.publicKey)
  }

  /**
   * Inserts the row, or takes over the one of its endpoint hash (whoever
   * owned it) with every field but the id and `created_at`. MySQL may roll
   * the statement back as a deadlock (its insert takes gap locks on the
   * unique index): it runs again, up to {@link UPSERT_ATTEMPTS} times.
   */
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

  /**
   * A refresh's write: updates the row of the endpoint hash only while it
   * is the owner's, else inserts it unless a row has the hash. `false` when
   * it wrote nothing (another owner holds the endpoint). Two plain
   * statements, the condition in the update's `WHERE`, so it reads the
   * same on SQLite, Postgres and MySQL (whose `ON DUPLICATE KEY UPDATE`
   * takes no condition).
   */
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
      // Inserted, or ignored for a row of the hash (another owner's, or this
      // owner's written meanwhile): only the owner's row counts.
      const row = await client
        .from(table)
        .where(owner)
        .where('endpoint_hash', fields.endpoint_hash as string)
        .select('id')
        .first()
      return Boolean(row)
    })
  }

  /** Runs `write` again when MySQL rolls it back as a deadlock, up to {@link UPSERT_ATTEMPTS} times. */
  async #retryingDeadlocks<T>(write: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await write()
      } catch (error) {
        if (!isDeadlock(error) || attempt >= UPSERT_ATTEMPTS - 1) throw error
      }
    }
  }

  /**
   * Removes the person's least recently active devices past the most kept,
   * never `kept`. Only rows read here are removed, so a device another
   * request adds meanwhile is never one of them.
   */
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

  /** @internal The package's own tests. */
  [INBOX_TEST_HOOKS]() {
    return {
      afterUpsert: (hook: (() => Promise<void>) | null) => {
        this.#afterUpsert = hook
      },
      /** Sends through this instead of the global `fetch` (a local fake push service). */
      useFetch: (fetcher: Parameters<PushSender['useFetch']>[0]) => this.#sender.useFetch(fetcher),
      useTimeout: (ms: number) => this.#sender.useTimeout(ms),
      setClock: (now: () => number) => {
        this.#now = now
      },
    }
  }

  /**
   * `fakePush()` of `./testing`: with a recorder, each push that would be
   * sent to a device is recorded instead (see `PushSender.useRecorder`),
   * and runs at once, not through `push.dispatch` (a queue would run it
   * after the test). A `push` block whose keys and subject are unset (a
   * test environment without them) is turned on with a generated pair and
   * its other options (the same generated pair for every fake of the
   * process). The routes answer and the shared prop has its `push` key
   * then, but the worker's source and the sign-in and sign-out listeners
   * were set up at boot, with push off. `null` removes the
   * recorder and turns such a block off again. Throws while a fake is
   * already installed.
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
      // One pair for every fake of the process: a device stored under an
      // earlier fake is not skipped as "another VAPID public key".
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

  /**
   * Sends a push to every device of the target's person now, and answers
   * what happened to each (see `PushSender`): `payload` is one for every
   * device, or made per base url (`push.url`, else the origin the device
   * subscribed from). No result while push is off or without a device.
   * Inbox notifications are pushed by the inbox itself (`InboxMessage.push()`).
   */
  send(target: NotifiableRef, payload: PushPayloadSource): Promise<PushResult[]> {
    return this.#sender.send(target, payload)
  }

  /**
   * Sends the test push (`buildTestPayload`) to every device of the
   * target's person now, in the app's default locale, and answers what
   * happened to each device, as `send` does. No inbox row is stored. What
   * `node ace inbox:push:test` sends.
   */
  async sendTest(target: NotifiableRef): Promise<PushResult[]> {
    const { translator, lang } = await this.#translation()
    const icon = this.config.push?.icon ?? null
    return this.#sender.send(target, (base) => buildTestPayload(base, { translator, lang, icon }))
  }

  /**
   * Sends the push a `PushJob` describes: what a queue worker calls with the
   * job `push.dispatch` was given (stored as JSON, in another process). The
   * row is read again, by its owner, tenant and id; a row that is gone,
   * read, archived, or arrived quietly (quiet, a pause, over the throttle)
   * pushes nothing, nor does one whose owner's push preference is now off
   * (unless the row's category is locked, read from the config and the
   * row, or the job says the send was `critical`), or while push is off;
   * the devices are read then. Sent like a direct push: the dead
   * subscriptions are removed, and every failure is logged, never thrown.
   *
   * The job is trusted as far as `critical` goes (no row stores it): take
   * jobs only from the app's own queue, never from a request. Its other
   * fields only name a row, read again by its owner.
   *
   * Rejects (a `TypeError`) only for something that is not such a job.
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

  /**
   * The inbox's side of `deliver(job)`.
   *
   * @internal
   */
  useJobRunner(runner: ((job: PushJob) => Promise<void>) | null): void {
    this.#jobRunner = runner
  }

  /**
   * Pushes a stored inbox row to its owner's devices: its payload built
   * per device (`buildPayload`), in the app's default locale.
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
      // What the push was built from: only `fakePush()` records it.
      this.#faked ? pushSourceOf(row) : null
    )
  }

  /**
   * The path of a row's `open` route, built by the router for the package's
   * route (as `toRoute()` builds a url); `null` without registered routes,
   * or when the router cannot build it (the configured prefix is then used).
   */
  #openPathOf(id: string): string | null {
    if (this.#openPath === null) return null
    try {
      return this.#openPath(id)
    } catch (error) {
      // Once: it fails the same way for every push (a prefix with a parameter).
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
   * Runs a push's sending after the commit, not awaited by the send
   * (decision 9 of Stage 5): through `push.dispatch` when the app gave
   * one (with `job`, the same push as plain JSON), else by the default
   * dispatcher, which runs at most
   * `push.concurrency` sends at once (in this manager: one per app
   * process) and keeps the others waiting in memory, in order. Whatever
   * fails is logged, never thrown: the inbox write is already done.
   * `settled()` waits for it, queued or running.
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
      // A queue that is down rejects the promise the hook returns: caught
      // here, or it would be an unhandled rejection that stops the process.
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

  /** The default dispatcher: runs `run` when a slot is free, else after the ones queued before it. */
  #enqueue(run: () => Promise<void>): void {
    const limit = this.config.push?.concurrency ?? 50
    let release!: () => void
    // Counted by `settled()` while it waits, too.
    this.track(new Promise<void>((resolve) => (release = resolve)))
    const start = () => {
      this.#running++
      void run().finally(() => {
        this.#running--
        release()
        this.#queue.shift()?.()
        // Short again: the next time it grows past the mark is logged at once.
        if (this.#queue.length <= QUEUE_WARNING_FACTOR * limit) this.#queueLoggedAt = null
      })
    }
    if (this.#running < limit) start()
    else {
      this.#queue.push(start)
      this.#warnLongQueue(limit)
    }
  }

  /**
   * A queue past {@link QUEUE_WARNING_FACTOR} × `push.concurrency` waiting
   * sends is logged, then at most once a minute while it stays past it:
   * every one is held in memory, and lost if the process stops.
   */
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
   * Counts a promise in `settled()` until it settles (a send queued or
   * running). It must never reject.
   *
   * @internal
   */
  track(promise: Promise<void>): void {
    this.#inFlight.add(promise)
    void promise.finally(() => this.#inFlight.delete(promise))
  }

  /**
   * Settles once every push dispatched so far is done, the ones waiting in
   * the default dispatcher's queue included: for a script that exits right
   * after sending, and for tests. Never rejects, never hangs on a
   * transaction.
   *
   * A push of a send made in a transaction is dispatched when that
   * transaction commits (nothing when it rolls back), so call `settled()`
   * after the transaction, not inside its callback: there it sees none of
   * the transaction's pushes. Under a global test transaction (Lucid's
   * `withGlobalTransaction()`), a send without `useTransaction()` is
   * dispatched at once, but one in a transaction of its own (a savepoint of
   * the global one) only when the global transaction commits, which it
   * never does in that test: the testing fake records pushes when they are
   * dispatched, so it sees the first kind and not the second. A global
   * transaction that commits (`db.commitGlobalTransaction()`) pushes the
   * second kind then.
   */
  async settled(): Promise<void> {
    while (this.#inFlight.size > 0) await Promise.allSettled([...this.#inFlight])
  }

  /**
   * Builds the path of a row's `open` route (set by `router.notifications()`
   * with the router's url builder): the path of a push's link.
   *
   * @internal
   */
  useOpenPath(resolver: ((id: string) => string) | null): void {
    this.#openPath = resolver
  }

  /**
   * How a push's texts are translated: the app's default locale, set by the
   * provider when the app has `@adonisjs/i18n`.
   *
   * @internal
   */
  useTranslator(resolver: ((locale?: string) => Promise<PushTranslation>) | null): void {
    this.#translator = resolver
  }

  /**
   * How a push learns its person's language: the inbox manager's
   * `localeOf` (the config's `localeOf`, or its alias `push.localeOf`).
   *
   * @internal
   */
  useLocaleOf(
    resolver: ((owner: { type: string; id: string }) => Promise<string | undefined>) | null
  ): void {
    this.#localeResolver = resolver
  }

  /** The person's language for a push; `undefined` is the default locale. */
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
   * Stops this browser receiving pushes: removes the device its cookie
   * points to, whoever owns it, and forgets the cookie. What the sign-out
   * listener does (`session_auth:logged_out`), for an app's own flows: a
   * token guard, a custom sign-out.
   *
   * The cookie is forgotten at once, on this response, before anything is
   * awaited. The promise resolves once the row is removed, so a flow that
   * awaits it before answering is done with it. It never rejects: a
   * failing delete is tried {@link FORGET_ATTEMPTS} times, then logged
   * (with neither the endpoint nor a key), and the flow goes on. Nothing happens without a cookie, or while push is off.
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
      // The cookie is already gone, so nothing would link this browser to
      // its row again: a failing delete is tried again before it is logged.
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
   * On a sign-in: removes the device of this endpoint hash unless it is
   * the signing-in owner's. `ownerOf` names that owner; whatever it gives
   * that cannot name an owner row (it throws or rejects, answers `null`, a
   * missing type or id, one longer than the owner columns) counts as
   * someone else, and the device goes (fail towards privacy). One
   * statement. Never rejects; `settled()` waits for it.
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
        // Not a failure to forget: the user cannot be named, so the device goes.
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

  /** Runs `work` now, counted by `settled()`; a failure is logged, never thrown. */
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

  /**
   * Logged by the error's name and message only: never the endpoint or a
   * key. A logger that throws is ignored: forgetting never rejects.
   */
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

  /** Removes the person's subscription of this endpoint; whether there was one. */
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
   * Removes the target's person's device of this endpoint hash (the device
   * cookie's), never another owner's; whether there was one.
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

  /**
   * Removes the subscription of this endpoint, whoever owns it (decision
   * 13 of Stage 5): the browser that holds the endpoint proves it is its
   * own, and a browser whose page does not know it as the signed-in
   * user's must stop receiving its owner's pushes. Only the row of that
   * exact endpoint hash; whether there was one.
   */
  async release(endpoint: string): Promise<boolean> {
    if (typeof endpoint !== 'string' || endpoint === '') return false
    const deleted = await this.db
      .connection()
      .from(this.config.pushTable)
      .where('endpoint_hash', endpointHash(endpoint))
      .delete()
    return affected(deleted) > 0
  }

  /**
   * The person's devices, the most recently active first, `current` on
   * the one whose endpoint hash is `currentHash` (this browser's cookie).
   * `mode: 'write'` reads them on the write connection, never a read
   * replica: for a caller that acts on the answer (a route that forgets
   * the cookie when this browser's device is not listed).
   */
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

  /** Removes one of the person's devices by id; `false` for one gone or someone else's. */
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

  /**
   * Removes every device of the person (in every tenant) and answers how
   * many: what an app calls when it deletes an account, so the endpoints,
   * browsers and origins of a person who is gone are not kept. Runs while
   * push is off too (a machine without keys keeps the rows of a time with
   * them); without a `push` block at all there is no table to read, and it
   * answers 0 without a query.
   */
  async forgetOwner(target: NotifiableRef): Promise<number> {
    if (this.config.push === null && !pushWithoutKeys(this.config)) return 0
    const deleted = await this.db
      .connection()
      .from(this.config.pushTable)
      .where(personScope(target))
      .delete()
    return affected(deleted)
  }

  /**
   * Whether the person has any device. Read on the write connection: a
   * push is held only for a person with a device, so a read replica that
   * has not seen a subscribe yet would drop that person's held push.
   */
  async hasDevices(target: NotifiableRef): Promise<boolean> {
    const row = await this.db
      .connection(undefined, { mode: 'write' })
      .from(this.config.pushTable)
      .where(personScope(target))
      .select('id')
      .first()
    return Boolean(row)
  }

  /**
   * The person's device of this endpoint hash (a device cookie), or `null`.
   * Read on the write connection: the browser acts on "not a device of
   * yours" (it releases its subscription), so a read replica that has not
   * seen a subscribe yet must not answer it.
   */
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

  /**
   * Whether a page's re-save (`refresh: true`) of this endpoint may save
   * it for the target's person: the endpoint's row is this person's
   * (whatever the device cookie says: one that no longer verifies, after
   * an `APP_KEY` change, or was cleared, keeps the same user's device),
   * or no row has the endpoint and the cookie names a device of the
   * person (a push service that renewed the browser's endpoint). Never
   * when the endpoint's row is another owner's (a refresh moves no row),
   * nor for a device removed elsewhere. Read on the write connection, as
   * `device()`.
   */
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
   * The `push` key of the shared prop: the public key, the worker's url
   * with its version, whether `currentHash` (this browser's cookie) is a
   * device of the person, the person's opaque key, and `preview` (with the
   * generic title in the translator's language under `'generic'`). No
   * query without a cookie.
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

  /**
   * How the shared prop names the person (`push.owner`): the inbox
   * manager's `personKeyOf`.
   *
   * @internal
   */
  usePersonKey(resolver: ((target: NotifiableRef) => string) | null): void {
    this.#personKey = resolver
  }

  /**
   * The service worker's source, read once at boot by the provider: the
   * worker route serves exactly it, and its version (a hash of it) goes
   * in the url the shared prop gives.
   *
   * @internal
   */
  useWorker(source: string | null): void {
    this.#worker =
      source === null
        ? null
        : { source, version: createHash('sha256').update(source).digest('hex').slice(0, 16) }
  }

  /** @internal The worker's source, or `null` before the provider read it. */
  workerSource(): string | null {
    return this.#worker?.source ?? null
  }

  /**
   * Where the worker route was registered (set by `router.notifications()`,
   * which knows the real path).
   *
   * @internal
   */
  useWorkerUrl(resolver: (() => string) | null): void {
    this.#workerUrl = resolver
  }
}

type PersonScope = { notifiable_type: string; notifiable_id: string }

const PUSH_JOB_KIND = 'adonis-inertia-notifications:push'

/**
 * The job as `deliver()` takes it, rebuilt from its fields alone; throws a
 * `TypeError` that says what it expects for anything else.
 */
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

/** The translator of a push's texts and its language (BCP 47). */
export type PushTranslation = { translator: Translator; lang: string | null }

/** The owner columns of a device: the person, in no tenant (decision 10 of Stage 5). */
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
 * An error's message without a URL in it: a driver's message may quote a
 * statement or a value, and a device's endpoint is a capability.
 *
 * @internal
 */
export function redacted(error: unknown): string {
  try {
    const message = error instanceof Error ? error.message : String(error)
    return String(message).replace(/https?:\/\/\S+/g, '[url]')
  } catch {
    // A value without a string form (a null-prototype object).
    return '[unprintable error]'
  }
}

/**
 * The owner columns of a signing-in owner, or `null` when it names no row
 * one could own: not a `{ type, id }` of a non-empty string type and a
 * non-empty id (a string, a finite number or a bigint), or longer than the
 * columns. The id is compared as `String(id)`, the way the inbox stores
 * it (`targetFor`), so `1`, `1n` and `'1'` are one owner; the type is
 * compared exactly.
 */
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

/** The rows a delete or an update touched: drivers answer a number, or an array holding it. */
function affected(result: unknown): number {
  const value = Array.isArray(result) ? result[0] : result
  return typeof value === 'number' ? value : Number(value ?? 0)
}
