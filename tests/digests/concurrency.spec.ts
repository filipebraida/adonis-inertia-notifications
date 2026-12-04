import { test } from '@japa/runner'
import { v7 } from 'uuid'

import { DIGEST_TEST_HOOKS } from '../../src/digests/digest_manager.js'
import { closeHoldApps } from './hold_app.js'
import { Note, owner, person, sendApp } from './send_app.js'

/**
 * Two senders at once (Review Focus 2, risk 2 of the stage), on SQLite,
 * Postgres and MySQL 8: the claim with a token and a lease sends one
 * digest per owner, a lease that ended gives the items back to the next
 * sender, and a crash between the send and the delete sends again after
 * the lease (at least once, decision 12).
 */

const me = owner('1')
const THURSDAY_8 = '2027-01-14T08:00:00.000Z'

async function heldFor(ids: string[], perOwner = 1) {
  const app = await sendApp()
  for (const id of ids) {
    await app.manager.savePreferences(owner(id), { frequencies: { billing: 'daily' } })
    for (let n = 0; n < perOwner; n++) {
      await app.facteur.notification(Note).params({}).to(person(id)).send()
    }
  }
  return app
}

test.group('sendDue | two senders', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if two runs that both read the same due owners each claim and send.
  test('two sendDue() at once, both past the owners read, send one digest', async ({ assert }) => {
    const app = await heldFor(['1', '2'])
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    let arrived = 0
    let release!: () => void
    const both = new Promise<void>((resolve) => (release = resolve))
    hooks.afterOwnersRead(async () => {
      if (++arrived === 2) release()
      await Promise.race([both, new Promise((resolve) => setTimeout(resolve, 1_000))])
    })
    try {
      const runs = await Promise.all([app.sendDue(THURSDAY_8), app.sendDue(THURSDAY_8)])
      assert.equal(arrived, 2)
      assert.equal(runs[0].sent + runs[1].sent, 2)
      assert.equal(runs[0].owners + runs[1].owners, 2)
    } finally {
      hooks.afterOwnersRead(null)
    }
    assert.sameMembers(
      app.digests().map((mail) => mail.to),
      ['1@x.test', '2@x.test']
    )
    assert.lengthOf(await app.items(), 0)
  })

  // The same without the seam: whatever the order, one digest each.
  test('five sendDue() at once send one digest per owner', async ({ assert }) => {
    const app = await heldFor(['1', '2', '3'], 2)
    const runs = await Promise.all(Array.from({ length: 5 }, () => app.sendDue(THURSDAY_8)))
    assert.equal(
      runs.reduce((n, run) => n + run.sent, 0),
      3
    )
    assert.sameMembers(
      app.digests().map((mail) => mail.to),
      ['1@x.test', '2@x.test', '3@x.test']
    )
    for (const mail of app.digests()) assert.equal(mail.digest.count, 2)
  })

  // Fails if items another sender claimed are taken before its lease ends,
  // or never given back after.
  test('a claim whose lease ended gives the items to the next sender', async ({ assert }) => {
    const app = await heldFor(['1'])
    await app.claimAll(v7(), '2027-01-14T08:10:00Z')

    assert.include(await app.sendDue('2027-01-14T08:05:00Z'), { owners: 0, sent: 0 })
    assert.lengthOf(app.digests(), 0)
    // The other sender died: its lease ends, the items come back.
    assert.include(await app.sendDue('2027-01-14T08:10:01Z'), { owners: 1, sent: 1 })
    assert.lengthOf(await app.items(), 0)
  })

  // Decision 12: fails if a crash between the send and the delete loses the
  // digest, or sends it again before the lease ends.
  test('a crash between the send and the delete sends again after the lease', async ({
    assert,
  }) => {
    const app = await heldFor(['1'])
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    hooks.beforeForget(async () => {
      throw new Error('connection lost')
    })
    try {
      assert.include(await app.sendDue(THURSDAY_8), { sent: 1 })
    } finally {
      hooks.beforeForget(null)
    }
    assert.lengthOf(app.digests(), 1)
    const [claim] = await app.claims()
    assert.isString(claim.claimedBy)
    assert.equal(claim.claimedUntil, '2027-01-14T08:10:00.000Z')

    assert.include(await app.sendDue('2027-01-14T08:01:00Z'), { owners: 0 })
    assert.lengthOf(app.digests(), 1)
    assert.include(await app.sendDue('2027-01-14T08:10:01Z'), { sent: 1 })
    assert.lengthOf(app.digests(), 2)
    assert.lengthOf(await app.items(), 0)
  })

  // Fails if `limit` counts items rather than owners, or leaves an owner half sent.
  test('limit counts owners, not items', async ({ assert }) => {
    const app = await heldFor(['1', '2', '3'], 2)

    assert.include(await app.sendDue(THURSDAY_8, 2), { owners: 2, sent: 2 })
    const left = await app.items()
    assert.lengthOf(left, 2)
    assert.equal(left[0].owner, left[1].owner)
    assert.include(await app.sendDue(THURSDAY_8, 2), { owners: 1, sent: 1 })
    for (const mail of app.digests()) assert.equal(mail.digest.count, 2)
  })

  // Fails if a deadlock of the claim (MySQL's range update) fails the run.
  test('a deadlock of the claim runs it again', async ({ assert }) => {
    const app = await heldFor(['1'])
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    const attempts: number[] = []
    hooks.beforeClaim(async (attempt) => {
      attempts.push(attempt)
      if (attempt === 1) {
        throw Object.assign(new Error('Deadlock found'), { code: 'ER_LOCK_DEADLOCK', errno: 1213 })
      }
    })
    try {
      assert.include(await app.sendDue(THURSDAY_8), { owners: 1, sent: 1 })
    } finally {
      hooks.beforeClaim(null)
    }
    assert.deepEqual(attempts, [1, 2])
  })

  // Fails if a claim of one owner reaches another owner's items.
  test('the claim of one owner leaves the others, and the items not yet due', async ({
    assert,
  }) => {
    const app = await heldFor(['1', '2'])
    await app.manager.savePreferences(me, { frequencies: { billing: 'weekly' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()

    assert.include(await app.sendDue(THURSDAY_8, 1), { owners: 1, sent: 1 })
    const left = await app.items()
    // One owner's daily item, and user 1's weekly one (due Monday).
    assert.lengthOf(left, 2)
    const claims = await app.claims()
    assert.isTrue(claims.every((claim) => claim.claimedBy === null))
  })
})
