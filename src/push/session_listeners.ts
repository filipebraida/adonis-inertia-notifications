// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.: forgetting
// the device of a shared browser on a sign-out and on another user's sign-in
// (`src/Listeners/ForgetPushDevice.php`).
import type { HttpContext } from '@adonisjs/core/http'
import type { Logger } from '@adonisjs/core/logger'

import type { PushOwner } from '../types.js'
import { deviceCookieOf, redacted, type PushManager } from './push_manager.js'

export const LOGIN_SUCCEEDED_EVENT = 'session_auth:login_succeeded'
export const LOGGED_OUT_EVENT = 'session_auth:logged_out'

/** What the listeners read of the session guard's events, declared here so the package needs no `@adonisjs/auth`. `user` is the user signing in, or out (`null` when never authenticated). */
export type PushSessionEvent = {
  ctx: HttpContext
  user?: unknown
  guardName?: string
}

type EmitterLike = {
  on(event: string, listener: (event: PushSessionEvent) => unknown): unknown
}

export type SessionListenersOptions = {
  push: PushManager
  notifiableType: string
  /** Whether the app named its owners another way (`inbox.resolveNotifiableUsing(...)`). Asked at boot and again at each sign-in, since an app may set its resolver later. */
  hasNotifiableResolver: () => boolean
  logger?: Logger
}

/**
 * Registers what keeps a browser shared by several people from receiving the previous person's
 * pushes. Does nothing while push is off.
 *
 * - `session_auth:logged_out`: removes the device the browser's cookie points to, whoever owns it,
 *   and forgets the cookie.
 * - `session_auth:login_succeeded`: removes that device unless it is the signing-in user's. The
 *   user is named by `push.ownerOf`, else `inboxTarget()`, else `notifiableType` and `id`. A user
 *   that cannot be named counts as someone else. An app with its own notifiable resolver and no
 *   `push.ownerOf` is warned once.
 *
 * The guard does not await its listeners, so only what runs before the first `await` reaches the
 * response: the sign-out's cookie is forgotten there, the rows right after (`inbox.push.settled()`
 * waits). Both fail open: errors are logged without the endpoint or a key, never reaching the
 * sign-in or out.
 */
export function registerSessionListeners(
  emitter: unknown,
  options: SessionListenersOptions
): SessionListeners {
  const { push, notifiableType, hasNotifiableResolver, logger } = options
  const on = emitter as EmitterLike
  let warned = false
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
      // Push may be turned on later by a keyless `fakePush()`.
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

export type SessionListeners = {
  /** Warns once when the app set `resolveNotifiableUsing(...)` and no `push.ownerOf`. */
  checkResolver(): void
}

/** Warning for an app that names its owners with its own resolver and gives no `push.ownerOf`. */
export const OWNER_OF_WARNING =
  'adonis-inertia-notifications: the app names its notifiables with resolveNotifiableUsing(), but push devices are compared at sign-in by the default rule (the user\'s inboxTarget(), else notifiableType and its id): set "push.ownerOf" in config/inbox.ts to give the owner your resolver gives for a user, or a user may lose their own device at each sign-in'

/** The default rule for the notifiable a signing-in user is: its `inboxTarget()`, else `notifiableType` with its `id`; `null` when neither names it. */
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
    // A logger that throws must not become an unhandled rejection.
  }
}

function warn(logger: Logger | undefined, message: string) {
  try {
    logger?.warn(message)
  } catch {
    // As above.
  }
}
