import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import UserTransformer from '#transformers/user_transformer'
import BaseInertiaMiddleware from '@adonisjs/inertia/inertia_middleware'
import { flashToasts, shareInbox } from 'adonis-inertia-notifications'

/** The languages of the example: the browser writes the chosen one to a cookie. */
export const LOCALES = ['en', 'pt-BR'] as const
export type Locale = (typeof LOCALES)[number]

function localeOf(ctx: Partial<HttpContext>): Locale {
  const value = ctx.request?.plainCookie('locale', { encoded: false })
  return LOCALES.find((locale) => locale === value) ?? 'en'
}

/** The browser's time zone, written to a cookie by inertia/app.ts (checked here). */
function timeZoneOf(ctx: Partial<HttpContext>): string | null {
  const zone = ctx.request?.plainCookie('tz', { encoded: false })
  if (typeof zone !== 'string' || zone === '') return null
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone })
    return zone
  } catch {
    return null
  }
}

export default class InertiaMiddleware extends BaseInertiaMiddleware {
  share(ctx: HttpContext) {
    /**
     * A page may be rendered before the session or auth middleware ran (a
     * 404, say): the context is then not fully hydrated.
     */
    const { auth } = ctx as Partial<HttpContext>

    return {
      errors: ctx.inertia.always(this.getValidationErrors(ctx)),
      user: ctx.inertia.always(auth?.user ? UserTransformer.transform(auth.user) : undefined),
      locale: ctx.inertia.always(localeOf(ctx)),
      tz: ctx.inertia.always(timeZoneOf(ctx)),
      // For the forms' hidden `_csrf` field (inertia/components/csrf_field.vue):
      // a click before hydration submits the server-rendered form natively,
      // without Inertia's XSRF header. Set by shield, so absent on a page
      // rendered before it ran (a 404).
      csrfToken: ctx.inertia.always((ctx.request as { csrfToken?: string }).csrfToken ?? null),
      ...shareInbox(ctx),
    }
  }

  flash(ctx: HttpContext) {
    return { ...flashToasts(ctx) }
  }

  async handle(ctx: HttpContext, next: NextFn) {
    await this.init(ctx)

    const output = await next()
    this.dispose(ctx)

    return output
  }
}

declare module '@adonisjs/inertia/types' {
  type MiddlewareSharedProps = InferSharedProps<InertiaMiddleware>
  export interface SharedProps extends MiddlewareSharedProps {}
}
