/**
 * Compile-only mirror of the documentation's announcements HTTP testing example,
 * checked by `pnpm typecheck` (tsconfig.types.json) and kept equal to the
 * documentation block tagged `<!-- mirror: tests/types/readme/<this file> -->` by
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

// #region readme
import inbox from 'adonis-inertia-notifications/services/main'
import { InboxMessage, type ListResponse } from 'adonis-inertia-notifications'

test('a new user lists the welcome announcement and reads it', async ({ client, assert }) => {
  const welcome = await inbox.announcements.publish(InboxMessage.make('announcements.welcome'))

  const list = await client.get('/_notifications').accept('json').loginAs(user)
  list.assertStatus(200)
  const { items, counts } = list.body() as ListResponse
  const item = items.find((entry) => entry.id === welcome.id)
  assert.isTrue(item?.announcement)
  assert.equal(counts.unread, 1)

  // Read for this user only: everyone else still has it unread.
  const read = await client.post(`/_notifications/${welcome.id}/read`).accept('json').loginAs(user)
  read.assertStatus(200)
  assert.equal(read.body().counts.unread, 0)
})
// #endregion
