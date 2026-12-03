/**
 * Compile-only mirror of the README's preferences testing example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the README block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import type { Assert } from '@japa/assert'
import { Notification } from '@facteurjs/adonisjs/types'
import type { TestChannel } from 'adonis-inertia-notifications/testing'

declare function test(
  title: string,
  run: (ctx: { client: any; assert: Assert }) => Promise<void>
): void
declare const user: { id: number; notificationTargets(): Record<string, unknown> }
declare const sentMail: TestChannel
declare class InvoicePaid extends Notification<typeof user, {}> {}

// #region readme
import facteur from '@facteurjs/adonisjs/services/main'
import inbox from 'adonis-inertia-notifications/services/main'
import {
  assertNotPaused,
  assertPaused,
  assertPreferenceSet,
} from 'adonis-inertia-notifications/testing'

test('a category switched off by mail sends no mail', async ({ client, assert }) => {
  const target = { type: 'users', id: String(user.id), tenantId: null }
  await client
    .post('/_notifications/preferences')
    .json({ preferences: { billing: { mail: false } } })
    .accept('json')
    .loginAs(user)
  await assertPreferenceSet(assert, inbox, target, 'billing', 'mail', false)

  // A real send, not facteur.fake(): the class's withInboxRules() reads the choice.
  sentMail.clear()
  await facteur.notification(InvoicePaid).params({}).to(user).send()
  assert.lengthOf(sentMail.sent, 0)
})

test('pausing for an hour', async ({ client, assert }) => {
  const target = { type: 'users', id: String(user.id), tenantId: null }
  const until = new Date(Date.now() + 60 * 60 * 1000)
  await client
    .post('/_notifications/pause')
    .json({ until: until.toISOString() })
    .accept('json')
    .loginAs(user)
  await assertPaused(assert, inbox, target, until)
  await client.post('/_notifications/resume').accept('json').loginAs(user)
  await assertNotPaused(assert, inbox, target)
})
// #endregion

export {}
