/*
|--------------------------------------------------------------------------
| Routes file
|--------------------------------------------------------------------------
*/

import User from '#models/user'
import { middleware } from '#start/kernel'
import { controllers } from '#generated/controllers'
import app from '@adonisjs/core/services/app'
import router from '@adonisjs/core/services/router'
import facteur from '@facteurjs/adonisjs/services/main'
import transmit from '@adonisjs/transmit/services/main'
import inbox from 'adonis-inertia-notifications/services/main'
import ReplyPostedNotification from '#notifications/reply_posted_notification'

// The package's JSON routes (list, read, archive, snooze, preferences…).
router.notifications({ middleware: [middleware.auth()] })

// Realtime: only a signed-in user may subscribe (to their own channel).
transmit.registerRoutes((route) => {
  if (route.getPattern() === '__transmit/subscribe') route.middleware(middleware.auth())
})

router
  .get('/', async ({ auth, inertia }) => {
    return inertia.render('home', { canSignIn: !app.inProduction && !auth.user })
  })
  .as('home')

/**
 * Development only: sign in as one of the seeded users, without a password.
 * In production this route answers 404 whatever is asked.
 */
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

router
  .group(() => {
    // Sends a reply notification to the other seeded user.
    router
      .post('/send', async ({ auth, response, toast }) => {
        const me = auth.getUserOrFail()
        const other = await User.query().whereNot('id', me.id).orderBy('id').firstOrFail()
        await facteur.notification(ReplyPostedNotification).params({ from: me }).to(other).send()
        toast.success('Sent to {name}').values({ name: other.fullName })
        return response.redirect().back()
      })
      .as('send')

    router
      .get('/notifications', async (ctx) => {
        return ctx.inertia.render('notifications', await inbox.page(ctx))
      })
      .as('notifications')

    router
      .get('/settings/notifications', async (ctx) => {
        const target = await inbox.targetFor(ctx)
        const preferences = target ? await inbox.preferencesFor(target) : null
        return ctx.inertia.render('settings/notifications', { preferences })
      })
      .as('settings.notifications')

    router.post('logout', [controllers.Session, 'destroy']).as('session.destroy')
  })
  .use(middleware.auth())
