/**
 * Compile-only mirror of the documentation's preferences page route example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import type { HttpContext } from '@adonisjs/core/http'
import type { I18n } from '@adonisjs/i18n'
import type {} from '@adonisjs/inertia/inertia_middleware'

import type { PreferencesResponse } from 'adonis-inertia-notifications'

// What an app with @adonisjs/i18n gets from its detect_user_locale middleware.
declare module '@adonisjs/core/http' {
  interface HttpContext {
    i18n: I18n
  }
}
// What AdonisJS generates for the app's page (see preferences_page.tsx).
declare module '@adonisjs/inertia/types' {
  interface InertiaPages {
    'settings/notifications': { preferences: PreferencesResponse | null }
  }
}

declare const router: {
  get(url: string, handler: (ctx: HttpContext) => unknown): { use(middleware: unknown): void }
}
declare const middleware: { auth(): unknown }

// #region readme
import inbox from 'adonis-inertia-notifications/services/main'

router
  .get('/settings/notifications', async (ctx) => {
    const target = await inbox.targetFor(ctx)
    // The table as it is now, in the request's language: the page shows it
    // at once, also in the server render.
    const preferences = target ? await inbox.preferencesFor(target, ctx.i18n) : null
    return ctx.inertia.render('settings/notifications', { preferences })
  })
  .use(middleware.auth())
// #endregion
