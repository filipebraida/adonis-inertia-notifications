/**
 * Compile-only mirror of the documentation's testing helpers example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import type { Assert } from '@japa/assert'

// The api client and `loginAs` come from @japa/api-client and @adonisjs/auth,
// which the package does not install: the client is untyped here.
declare function test(
  title: string,
  run: (ctx: { client: any; assert: Assert }) => Promise<void>
): void
declare const user: { id: number }
declare const id: string

// #region readme
import inbox from 'adonis-inertia-notifications/services/main'
import { assertMuted, assertNotSnoozed, assertSnoozed } from 'adonis-inertia-notifications/testing'

test('snoozing until tomorrow', async ({ client, assert }) => {
  // The user's inbox: the target the manager takes (see "Inbox manager").
  const target = { type: 'users', id: String(user.id), tenantId: null }
  const until = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  const response = await client
    .post(`/_notifications/${id}/snooze`)
    .json({ until })
    .accept('json')
    .loginAs(user)
  response.assertStatus(200)
  await assertSnoozed(assert, inbox, target, id)
})

test('muting the thread of an item', async ({ client, assert }) => {
  const target = { type: 'users', id: String(user.id), tenantId: null }
  await client.post(`/_notifications/${id}/mute`).accept('json').loginAs(user)
  await assertMuted(assert, inbox, target, 'issue:42')
  await assertNotSnoozed(assert, inbox, target, id)
})
// #endregion

export {}
