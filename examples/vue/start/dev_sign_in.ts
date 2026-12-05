import User from '#models/user'
import type { Router } from '@adonisjs/core/http'

/**
 * Development only: sign in as one of the seeded users, without a password.
 * Registered in development and in the tests only, never in production; the
 * handler answers 404 in production too, should it ever be registered there.
 */
export function registerDevSignIn(
  router: Router,
  app: { inDev: boolean; inTest: boolean; inProduction?: boolean }
) {
  if (!app.inDev && !app.inTest) return
  router
    .post('/dev/sign-in/:who', async ({ params, auth, response }) => {
      if (app.inProduction) return response.notFound()
      const user = await User.findBy('email', `${params.who}@example.com`)
      if (!user) return response.notFound()
      await auth.use('web').login(user)
      return response.redirect('/')
    })
    .where('who', /^(alice|bob)$/)
    .as('dev.sign_in')
}
