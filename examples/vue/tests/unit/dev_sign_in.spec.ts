import { test } from '@japa/runner'
import { RouterFactory } from '@adonisjs/core/factories/http'
import { registerDevSignIn } from '#start/dev_sign_in'

/** The names of the routes a fresh router has once `register` ran. */
function routeNames(register: (router: ReturnType<RouterFactory['create']>) => void) {
  const router = new RouterFactory().create()
  register(router)
  router.commit()
  return Object.values(router.toJSON())
    .flat()
    .map((route) => route.name)
}

test.group('development sign-in', () => {
  test('is registered in development and in the tests', ({ assert }) => {
    assert.include(
      routeNames((router) => registerDevSignIn(router, { inDev: true, inTest: false })),
      'dev.sign_in'
    )
    assert.include(
      routeNames((router) => registerDevSignIn(router, { inDev: false, inTest: true })),
      'dev.sign_in'
    )
  })

  // Not even registered: no request reaches a handler that signs someone in.
  test('is not registered in production', ({ assert }) => {
    assert.notInclude(
      routeNames((router) => registerDevSignIn(router, { inDev: false, inTest: false })),
      'dev.sign_in'
    )
  })
})
