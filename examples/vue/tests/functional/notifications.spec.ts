import User from '#models/user'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'

async function people() {
  const [alice, bob] = await User.createMany([
    { fullName: 'Alice Martin', email: 'alice@example.com', password: 'secret-password' },
    { fullName: 'Bob Silva', email: 'bob@example.com', password: 'secret-password' },
  ])
  return { alice, bob }
}

test.group('notifications', (group) => {
  group.each.setup(() => testUtils.db().withGlobalTransaction())

  test("Alice sends; Bob's /notifications page renders it on the server", async ({ client }) => {
    const { alice, bob } = await people()

    const sent = await client.post('/send').loginAs(alice).withCsrfToken().redirects(0)
    sent.assertStatus(302)

    const page = await client.get('/notifications').loginAs(bob)
    page.assertStatus(200)
    // Server-rendered markup (Inertia SSR), not only the page's JSON.
    page.assertTextIncludes('data-inbox-page')
    page.assertTextIncludes('Alice Martin replied to your post')
    // The bell in the layout, with its count in its name.
    page.assertTextIncludes('Notifications, 1 new')
  })

  test('Alice sees nothing of her own send', async ({ client }) => {
    const { alice } = await people()
    await client.post('/send').loginAs(alice).withCsrfToken().redirects(0)

    const page = await client.get('/notifications').loginAs(alice)
    page.assertStatus(200)
    page.assertTextIncludes('data-inbox-page')
    assertNotIncludes(page.text(), 'replied to your post')
  })

  // Final review B m12: fails if the page's <html> does not name the language
  // its texts are in (the locale cookie, as the middleware reads it).
  test('the page names its language on <html>', async ({ client }) => {
    const english = await client.get('/')
    english.assertTextIncludes('<html lang="en"')
    // The raw cookie the browser writes (inertia/components/locale_switch.vue),
    // neither signed nor encoded as `withCookie` and `withPlainCookie` would.
    const request = client.get('/')
    request.cookiesJar.locale = { name: 'locale', value: 'pt-BR' }
    const portuguese = await request
    portuguese.assertTextIncludes('<html lang="pt-BR"')
  })

  test('the development sign-in signs in a seeded user', async ({ client }) => {
    await people()
    const response = await client.post('/dev/sign-in/bob').withCsrfToken().redirects(0)
    response.assertStatus(302)
    response.assertHeader('location', '/')
  })
})

function assertNotIncludes(text: string, part: string) {
  if (text.includes(part)) throw new Error(`expected the page not to include "${part}"`)
}
