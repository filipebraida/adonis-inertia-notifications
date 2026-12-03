// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.: forgetting
// the device of a shared browser on a sign-out and on another user's sign-in
// (`src/Listeners/ForgetPushDevice.php`).
import type { HttpContext } from '@adonisjs/core/http'
import type { Logger } from '@adonisjs/core/logger'

import type { NotifiableRef } from '../types.js'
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
}

/** The part of the app's emitter the listeners need. */
type EmitterLike = {
  on(event: string, listener: (event: PushSessionEvent) => unknown): unknown
}

/**
 * Registers, by event name on the app's emitter, what keeps a browser
 * shared by several people from receiving the previous person's pushes
 * (decision 13 of Stage 5). Only while push is configured (the provider
 * calls it then).
 *
 * - `session_auth:logged_out`: the device the browser's cookie points to is
 *   removed, whoever owns it (the event's `user` may be `null`), and the
 *   cookie forgotten (`inbox.push.forgetDevice(ctx)`).
 * - `session_auth:login_succeeded`: the device the cookie points to is
 *   removed when it is not the signing-in user's; the same user signing in
 *   again keeps it. The user is matched as the package names a notifiable:
 *   its `inboxTarget()` (`withInbox()`), else the configured
 *   `notifiableType` and its `id`. An admin who impersonates a user on that
 *   browser signs in as someone else: the admin's device there is removed,
 *   on purpose.
 *
 * The guard emits these without awaiting its listeners, and the response
 * is written right after, so only what runs before the first `await`
 * reaches it: the sign-out's cookie is forgotten there. The rows are
 * removed right after (`inbox.push.settled()` waits for them); on another
 * user's sign-in the cookie stays on that response and the next page's
 * shared prop forgets it, since no device of the new user has its hash.
 * A remember-me sign-in on a later request emits
 * `session_auth:authentication_succeeded`, which is not listened to.
 *
 * Both fail open: whatever throws is logged without the endpoint or a key,
 * and never reaches the sign-in or out.
 */
export function registerSessionListeners(
  emitter: unknown,
  push: PushManager,
  notifiableType: string,
  logger?: Logger
): void {
  const on = emitter as EmitterLike
  const guarded =
    (handle: (event: PushSessionEvent) => Promise<void>) =>
    (event: PushSessionEvent): Promise<void> | void => {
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
      return push.forgetForeignDevice(hash, ownerOfUser(event.user, notifiableType))
    })
  )
}

/**
 * The notifiable a signing-in user is: its own `inboxTarget()` when it has
 * one, else `notifiableType` with its `id`; `null` when neither names it.
 */
export function ownerOfUser(
  user: unknown,
  notifiableType: string
): Pick<NotifiableRef, 'type' | 'id'> | null {
  if (typeof user !== 'object' || user === null) return null
  const named = user as { inboxTarget?: unknown; id?: unknown }
  if (typeof named.inboxTarget === 'function') {
    const target = named.inboxTarget() as Partial<NotifiableRef> | null | undefined
    if (
      target &&
      typeof target.type === 'string' &&
      target.id !== undefined &&
      target.id !== null
    ) {
      return { type: target.type, id: String(target.id) }
    }
    return null
  }
  if (typeof named.id === 'string' || typeof named.id === 'number') {
    return { type: notifiableType, id: String(named.id) }
  }
  return null
}

function failed(logger: Logger | undefined, error: unknown) {
  logger?.error(
    { err: { name: (error as Error)?.name, message: redacted(error) } },
    'adonis-inertia-notifications: a push device listener failed; the sign-in or out went on'
  )
}
