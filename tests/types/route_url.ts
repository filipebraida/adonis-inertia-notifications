/**
 * Compile-only check: `routeUrl()` and `toRoute()` take the app's route names
 * and params as AdonisJS's `urlFor` does (tests/route_names.ts plays the
 * app's generated routes).
 */
import { InboxMessage, ToastAction, routeUrl } from 'adonis-inertia-notifications'

routeUrl('invoices.show', { id: 1 })
routeUrl('invoices.show', [1], { qs: { tab: 'pdf' } })
routeUrl('home')
InboxMessage.make('x').toRoute('invoices.show', { id: 1 })
ToastAction.make('x').toRoute('invoices.show', [1], { qs: { tab: 'pdf' } })
ToastAction.make('x').post(routeUrl('invoices.receipt', { id: 1 }))

// @ts-expect-error a name the app has no route for
routeUrl('invoices.nope', { id: 1 })
// @ts-expect-error the route needs its id
routeUrl('invoices.show')
// @ts-expect-error a param the route does not have
InboxMessage.make('x').toRoute('invoices.show', { invoice: 1 })
// @ts-expect-error a name the app has no route for
ToastAction.make('x').toRoute('invoices.nope')
