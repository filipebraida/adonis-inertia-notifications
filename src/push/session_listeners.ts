// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.: forgetting
// the device of a shared browser on a sign-out and on another user's sign-in
// (`src/Listeners/ForgetPushDevice.php`).
import type { HttpContext } from '@adonisjs/core/http'
import type { Logger } from '@adonisjs/core/logger'

import type { PushOwner } from '../types.js'
import { deviceCookieOf, redacted, type PushManager } from './push_manager.js'

/** The session guard's event on a sign-in (`@adonisjs/auth`). */
export const LOGIN_SUCCEEDED_EVENT = 'session_auth:login_succeeded'
/** The session guard's event on a sign-out (`@adonisjs/auth`). */
export const LOGGED_OUT_EVENT = 'session_auth:logged_out'

/**
 * What the listeners read of the session guard's events, declared here so
 * the package needs no `@adonisjs/auth` (and adds nothing to `EventsList`,
 * which that package augments with these names itself): both carry the
 * request's `ctx`; `user` is the user signing in, or the one signing out
 * (`null` when the request never authenticated).
 */
export type PushSessionEvent = {
  ctx: HttpContext
  user?: unknown
  /** The guard that emitted it (`config/auth.ts`'s name). */
  guardName?: string
}

/** The part of the app's emitter the listeners need. */
type EmitterLike = {
  on(event: string, listener: (event: PushSessionEvent) => unknown): unknown
}

/** What the listeners need besides the emitter. */
export type SessionListenersOptions = {
  push: PushManager
  /** The configured `notifiableType`: the default rule's type. */
  notifiableType: string
  /**
   * Whether the app named its owners another way
   * (`inbox.resolveNotifiableUsing(...)`). Asked when the web app is ready
   * (`checkResolver()`) and again at each sign-in: an app may set its
   * resolver later still (in a module imported lazily, say).
   */
  hasNotifiableResolver: () => boolean
  logger?: Logger
}

/**
 * Registers, by event name on the app's emitter, what keeps a browser
 * shared by several people from receiving the previous person's pushes
 * (decision 13 of Stage 5). Only while push is configured (the provider
 * calls it then), or its block has no keys (a test environment, where a
 * keyless `fakePush()` turns push on): both do nothing while push is off.
 *
 * - `session_auth:logged_out`: the device the browser's cookie points to is
 *   removed, whoever owns it (the event's `user` may be `null`), and the
 *   cookie forgotten (`inbox.push.forgetDevice(ctx)`).
 * - `session_auth:login_succeeded`: the device the cookie points to is
 *   removed when it is not the signing-in user's; the same user signing in
 *   again keeps it. Who the user is: `push.ownerOf(user, { guardName })`
 *   when the config gives it, else its `inboxTarget()` (`withInbox()`),
 *   else the configured `notifiableType` and its `id` (compared as
 *   `String(id)`). A user that cannot be named that way (a hook that
 *   throws or answers nothing usable, a type or id longer than the owner
 *   columns) counts as someone else: the device goes. An app with its own
 *   notifiable resolver and no `push.ownerOf` is warned once: when the
 *   web process is ready (the provider calls `checkResolver()`, after the
 *   preloads), or, for a resolver set later than that, at the first
 *   sign-in with a device cookie. An admin who impersonates a user on that browser
 *   signs in as someone else: the admin's device there is removed, on
 *   purpose.
 *
 * The guard emits these without awaiting its listeners, and the response
 * is written right after, so only what runs before the first `await`
 * reaches it: the sign-out's cookie is forgotten there. The rows are
 * removed right after (`inbox.push.settled()` waits for them). On another
 * user's sign-in the cookie stays as it is: it names a device that is
 * gone, which every route reads as "no device", until a route that owns
 * the cookie (subscribe, unsubscribe, release, sign-out) sets or forgets
 * it. A remember-me sign-in on a later request emits
 * `session_auth:authentication_succeeded`, which is not listened to.
 *
 * Both fail open: whatever throws is logged without the endpoint or a key,
 * and never reaches the sign-in or out, not even a logger that throws.
 */
export function registerSessionListeners(
  emitter: unknown,
  options: SessionListenersOptions
): SessionListeners {
  const { push, notifiableType, hasNotifiableResolver, logger } = options
  const on = emitter as EmitterLike
  let warned = false
  /** Warns, once per app, of a resolver without `push.ownerOf`. */
  const checkResolver = () => {
    if (
      warned ||
      !push.enabled ||
      (push.config.push?.ownerOf ?? null) !== null ||
      !hasNotifiableResolver()
    )
      return
    warned = true
    warn(logger, OWNER_OF_WARNING)
  }
  const guarded =
    (handle: (event: PushSessionEvent) => Promise<void>) =>
    (event: PushSessionEvent): Promise<void> | void => {
      // Registered for a push block without keys too, where a keyless
      // `fakePush()` of ./testing may turn push on later: off, nothing runs.
      if (!push.enabled) return
      try {
        return handle(event).catch((error) => failed(logger, error))
      } catch (error) {
        failed(logger, error)
      }
    }

  on.on(
    LOGGED_OUT_EVENT,
    guarded((event) => push.forgetDevice(event.ctx))
  )
  on.on(
    LOGIN_SUCCEEDED_EVENT,
    guarded((event) => {
      const hash = deviceCookieOf(event.ctx)
      if (hash === null) return Promise.resolve()
      const hook = push.config.push?.ownerOf ?? null
      // A resolver set after the app was ready.
      checkResolver()
      const user = event.user
      const guardName = typeof event.guardName === 'string' ? event.guardName : ''
      return push.forgetForeignDevice(hash, () =>
        hook === null ? ownerOfUser(user, notifiableType) : hook(user, { guardName })
      )
    })
  )
  return { checkResolver }
}

/** What `registerSessionListeners` gives back to the provider. */
export type SessionListeners = {
  /**
   * Warns once (shared with the sign-in's own check) when the app set
   * `resolveNotifiableUsing(...)` and no `push.ownerOf`: called by the
   * provider when the web app is ready, after its preloads.
   */
  checkResolver(): void
}

/**
 * The warning for an app that names its owners with its own resolver and
 * gives no `push.ownerOf`: at boot, at a sign-in, and by
 * `node ace inbox:push:check`.
 */
export const OWNER_OF_WARNING =
  'adonis-inertia-notifications: the app names its notifiables with resolveNotifiableUsing(), but push devices are compared at sign-in by the default rule (the user\'s inboxTarget(), else notifiableType and its id): set "push.ownerOf" in config/inbox.ts to give the owner your resolver gives for a user, or a user may lose their own device at each sign-in'

/**
 * The default rule for the notifiable a signing-in user is: its own
 * `inboxTarget()` when it has one, else `notifiableType` with its `id`;
 * `null` when neither names it.
 */
export function ownerOfUser(user: unknown, notifiableType: string): PushOwner | null {
  if (typeof user !== 'object' || user === null) return null
  const named = user as { inboxTarget?: unknown; id?: unknown }
  if (typeof named.inboxTarget === 'function') {
    return (named.inboxTarget() as PushOwner | null | undefined) ?? null
  }
  if (
    typeof named.id === 'string' ||
    typeof named.id === 'number' ||
    typeof named.id === 'bigint'
  ) {
    return { type: notifiableType, id: named.id }
  }
  return null
}

function failed(logger: Logger | undefined, error: unknown) {
  try {
    logger?.error(
      { err: { name: (error as Error)?.name, message: redacted(error) } },
      'adonis-inertia-notifications: a push device listener failed; the sign-in or out went on'
    )
  } catch {
    // A logger that throws must not turn into an unhandled rejection.
  }
}

function warn(logger: Logger | undefined, message: string) {
  try {
    logger?.warn(message)
  } catch {
    // As above.
  }
}
