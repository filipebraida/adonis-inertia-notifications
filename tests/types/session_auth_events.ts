/**
 * Compile-only (`pnpm typecheck`, tsconfig.types.json): an app that has
 * `@adonisjs/auth` gets its session guard's events in `EventsList` from
 * that package, and the package declares nothing under those names, so the
 * two never conflict. The augmentation below copies what `@adonisjs/auth`
 * 10.1.1 declares (`build/modules/session_guard/types.d.ts:233-280`), with
 * a stand-in user, since the package's dev tree has no `@adonisjs/auth`.
 * Never executed.
 */
import type { HttpContext } from '@adonisjs/core/http'
import type { EmitterService } from '@adonisjs/core/types'
import {
  LOGGED_OUT_EVENT,
  LOGIN_SUCCEEDED_EVENT,
  type PushSessionEvent,
} from 'adonis-inertia-notifications'

type AppUser = { id: number; email: string }

declare module '@adonisjs/core/types' {
  interface EventsList {
    'session_auth:login_succeeded': {
      ctx: HttpContext
      guardName: string
      user: AppUser
      sessionId: string
      rememberMeToken?: { identifier: string }
    }
    'session_auth:logged_out': {
      ctx: HttpContext
      guardName: string
      user: AppUser | null
      sessionId: string
    }
  }
}

export function listen(emitter: EmitterService) {
  // The app's own listeners keep the auth package's payload types.
  emitter.on('session_auth:login_succeeded', (event) => {
    const email: string = event.user.email
    // And every payload of the guard is what the package's listeners read.
    const read: PushSessionEvent = event
    return { email, read }
  })
  emitter.on('session_auth:logged_out', (event) => {
    const user: AppUser | null = event.user
    const read: PushSessionEvent = event
    return { user, read }
  })
  // The names the package listens to are the guard's.
  const names: Array<keyof import('@adonisjs/core/types').EventsList> = [
    LOGIN_SUCCEEDED_EVENT,
    LOGGED_OUT_EVENT,
  ]
  return names
}
