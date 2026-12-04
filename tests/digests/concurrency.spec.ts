import { test } from '@japa/runner'
import { v7 } from 'uuid'

import { DIGEST_TEST_HOOKS } from '../../src/digests/digest_manager.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { closeHoldApps } from './hold_app.js'
import { Note, owner, person, sendApp, sendConfig } from './send_app.js'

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

  // Task 6 review m-1. Fails if a run whose lease on an owner was taken
  // over (it ran longer than the lease) still sends that owner, which the
  // other run sends too.
  test('a run checks its lease before each owner and leaves one taken over', async ({ assert }) => {
    const app = await heldFor(['1', '2'])
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    const other = v7()
    let first = true
    app.setNow(THURSDAY_8)
    hooks.beforeForget(async () => {
      if (!first) return
      first = false
      // Eleven minutes go by (past the lease), and another sender takes
      // owner 2 over, as after this run's lease ended.
      app.setNow('2027-01-14T08:11:00Z')
      await app.db
        .from(app.manager.config.digestTable)
        .where('notifiable_id', '2')
        .update({ claimed_by: other })
    })
    try {
      assert.include(await app.sendDue(THURSDAY_8), { owners: 2, sent: 1 })
    } finally {
      hooks.beforeForget(null)
    }
    assert.deepEqual(
      app.digests().map((mail) => mail.to),
      ['1@x.test']
    )
    const [left] = await app.claims()
    assert.equal(left.claimedBy, other)
  })

  // Task 6 review m-1. Fails if the lease is not renewed before each owner:
  // the claim of an owner not yet reached would end at the first one's.
  test('each owner is sent under a lease renewed from the run clock', async ({ assert }) => {
    const app = await heldFor(['1', '2'])
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    let seen: Awaited<ReturnType<typeof app.claims>> = []
    let calls = 0
    hooks.beforeForget(async () => {
      if (++calls === 1) {
        // Five minutes go by while owner 1 is sent.
        app.setNow('2027-01-14T08:05:00Z')
        return
      }
      seen = await app.claims()
    })
    app.setNow(THURSDAY_8)
    try {
      assert.include(await app.sendDue(THURSDAY_8), { sent: 2 })
    } finally {
      hooks.beforeForget(null)
    }
    const owner2 = seen.find((claim) => claim.claimedBy !== null)!
    assert.equal(owner2.claimedUntil, '2027-01-14T08:15:00.000Z')
  })

  // Task 6 review m-2. Fails if one call stops after one batch while due
  // owners remain, or goes past its bound.
  test('one call sends batch after batch, up to ten batches', async ({ assert }) => {
    const app = await sendApp(sendConfig({ batch: 1 }))
    for (let id = 1; id <= 12; id++) {
      await app.manager.savePreferences(owner(String(id)), { frequencies: { billing: 'daily' } })
      await app.facteur
        .notification(Note)
        .params({})
        .to(person(String(id)))
        .send()
    }
    assert.include(await app.sendDue(THURSDAY_8), { owners: 10, sent: 10 })
    assert.include(await app.sendDue(THURSDAY_8), { owners: 2, sent: 2 })
    assert.lengthOf(app.digests(), 12)
  })

  // Task 6 review m-2. Fails if a second sender that read the same first
  // owners gives up instead of taking the next ones.
  test('two senders at once share the owners instead of one doing nothing', async ({ assert }) => {
    const app = await sendApp(sendConfig({ batch: 1 }))
    for (const id of ['1', '2', '3', '4']) {
      await app.manager.savePreferences(owner(id), { frequencies: { billing: 'daily' } })
      await app.facteur.notification(Note).params({}).to(person(id)).send()
    }
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    let arrived = 0
    let release!: () => void
    const both = new Promise<void>((resolve) => (release = resolve))
    hooks.afterOwnersRead(async () => {
      if (++arrived === 2) release()
      await Promise.race([both, new Promise((resolve) => setTimeout(resolve, 1_000))])
    })
    let runs
    try {
      runs = await Promise.all([app.sendDue(THURSDAY_8), app.sendDue(THURSDAY_8)])
    } finally {
      hooks.afterOwnersRead(null)
    }
    assert.isAbove(runs[0].sent, 0)
    assert.isAbove(runs[1].sent, 0)
    assert.equal(runs[0].sent + runs[1].sent, 4)
    assert.lengthOf(app.digests(), 4)
  })
})

// Task 7 review m-5: the lease's renewal.
test.group('sendDue | renewing the lease', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a run renews (two statements per owner) while less than half
  // its lease went by: nobody can have taken the owner over then.
  test('within the first half of the lease nothing is renewed', async ({ assert }) => {
    const app = await heldFor(['1', '2'])
    app.setNow(THURSDAY_8)
    const sql = await app.statements(() => app.sendDue(THURSDAY_8))
    assert.lengthOf(app.digests(), 2)
    assert.deepEqual(
      sql.filter((query) => /count\(/i.test(query)),
      []
    )
  })

  // Fails if a renewal extends this run's rows of an owner another run
  // took over before it finds out (it counts first now).
  test('an owner taken over: its other rows are not extended', async ({ assert }) => {
    const app = await heldFor(['1', '2'], 2)
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    const other = v7()
    app.setNow(THURSDAY_8)
    hooks.beforeForget(async () => {
      hooks.beforeForget(null)
      app.setNow('2027-01-14T08:11:00Z')
      const [first] = await app.db
        .from(app.manager.config.digestTable)
        .where('notifiable_id', '2')
        .orderBy('id')
        .select('id')
      await app.db
        .from(app.manager.config.digestTable)
        .where('id', first.id)
        .update({ claimed_by: other })
    })
    try {
      await app.sendDue(THURSDAY_8)
    } finally {
      hooks.beforeForget(null)
    }
    const claims = await app.claims()
    const mine = claims.find((claim) => claim.claimedBy !== null && claim.claimedBy !== other)
    // Still the claim's own end, not renewed to 08:21.
    assert.equal(mine?.claimedUntil, '2027-01-14T08:10:00.000Z')
  })

  // Task 8 review m-4. Fails if a takeover between the renewal's count and
  // its update is reported as renewed: both runs would send the owner.
  test('a takeover right after the renewal counted: not renewed, left to the other run', async ({
    assert,
  }) => {
    const app = await heldFor(['1', '2'])
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    const other = v7()
    app.setNow(THURSDAY_8)
    hooks.beforeForget(async () => {
      hooks.beforeForget(null)
      // Past the lease when owner 2's turn comes.
      app.setNow('2027-01-14T08:11:00Z')
    })
    hooks.afterRenewCount(async () => {
      hooks.afterRenewCount(null)
      await app.db
        .from(app.manager.config.digestTable)
        .where('notifiable_id', '2')
        .update({ claimed_by: other })
    })
    try {
      assert.include(await app.sendDue(THURSDAY_8), { owners: 2, sent: 1 })
    } finally {
      hooks.beforeForget(null)
      hooks.afterRenewCount(null)
    }
    assert.deepEqual(
      app.digests().map((mail) => mail.to),
      ['1@x.test']
    )
    const [left] = await app.claims()
    assert.equal(left.claimedBy, other)
  })

  // Final review I-2. Fails if the digest of an owner is sent after the
  // owner's other sends outlived the lease and another run took the
  // digest's items over: both runs would send it.
  test("a digest whose items another run took over during the owner's pushes is not sent", async ({
    assert,
  }) => {
    const app = await heldFor(['1'])
    await app.manager.hold(me, {
      sendId: v7(),
      kind: 'push',
      channel: 'push',
      category: 'billing',
      data: {},
      key: null,
      group: null,
      unlessRead: false,
      inInbox: false,
      digestAt: null,
      sendAt: new Date(THURSDAY_8),
    })
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    const other = v7()
    app.setNow(THURSDAY_8)
    // After the push: past the lease, and another run has the digest items.
    hooks.beforeForget(async () => {
      hooks.beforeForget(null)
      app.setNow('2027-01-14T08:11:00Z')
      await app.db
        .from(app.manager.config.digestTable)
        .where('kind', 'digest')
        .update({ claimed_by: other })
    })
    try {
      assert.include(await app.sendDue(THURSDAY_8), { owners: 1, sent: 0, failed: 0 })
    } finally {
      hooks.beforeForget(null)
    }
    assert.lengthOf(app.digests(), 0)
    const [left] = await app.claims()
    assert.equal(left.claimedBy, other)
    assert.match(JSON.stringify(app.logged), /another run has it/)
  })

  // Final review Minor 9. Fails if an item that came due while another run
  // is sending its owner's digest is claimed by a second run: the owner
  // would get two digests in the same minute. It waits for the next run.
  test('an owner another run is sending is left to it: no second digest that minute', async ({
    assert,
  }) => {
    const app = await heldFor(['1'], 2)
    const table = app.manager.config.digestTable
    const [first] = await app.claims()
    // Another run holds the first item, live.
    await app.db
      .from(table)
      .where('id', first.id)
      .update({
        claimed_by: v7(),
        claimed_until: sqlDateTime(app.db.connection(), new Date('2027-01-14T08:10:00Z')),
      })
    app.setNow(THURSDAY_8)

    assert.include(await app.sendDue(THURSDAY_8), { owners: 0, sent: 0 })
    assert.lengthOf(app.digests(), 0)
    // Once that claim ended, both go in one digest.
    assert.include(await app.sendDue('2027-01-14T08:11:00Z'), { owners: 1, sent: 1 })
    assert.lengthOf(app.digests(), 1)
  })

  // Fails if a database error while renewing counts as a failed try (the
  // owner then waits, and its tries add up towards prune).
  test('a renewal that fails is no failed try', async ({ assert }) => {
    const app = await heldFor(['1'])
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    app.setNow(THURSDAY_8)
    hooks.beforeRenew(async () => {
      hooks.beforeRenew(null)
      throw Object.assign(new Error('connection reset'), { code: 'ECONNRESET' })
    })
    // Six minutes go by once the batch is claimed: past half the lease,
    // so the owner is renewed.
    hooks.beforeClaim(async () => app.setNow('2027-01-14T08:06:00Z'))
    try {
      await app.sendDue(THURSDAY_8)
    } finally {
      hooks.beforeRenew(null)
      hooks.beforeClaim(null)
    }
    const rows = await app.db.from(app.manager.config.digestTable).select('attempts')
    assert.deepEqual(
      rows.map((row: any) => Number(row.attempts)),
      [0]
    )
    const [claim] = await app.claims()
    assert.equal(claim.sendAt, THURSDAY_8)
    assert.include(await app.sendDue('2027-01-14T08:07:00Z'), { sent: 1 })
  })
})

// Task 7 review m-7. Fails if a deadlock on the delete after a send keeps
// the claim (the digest would go again once the lease ends) instead of
// running the delete again.
test.group('sendDue | forgetting after a deadlock', (group) => {
  group.each.teardown(closeHoldApps)

  test('a deadlock on the delete after a send runs it again', async ({ assert }) => {
    const app = await heldFor(['1'])
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    let calls = 0
    hooks.beforeForget(async () => {
      if (++calls === 1) {
        throw Object.assign(new Error('deadlock detected'), { code: '40P01' })
      }
    })
    try {
      assert.include(await app.sendDue(THURSDAY_8), { sent: 1 })
    } finally {
      hooks.beforeForget(null)
    }
    assert.equal(calls, 2)
    assert.deepEqual(await app.items(), [])
    assert.include(await app.sendDue('2027-01-14T08:30:00Z'), { owners: 0 })
    assert.lengthOf(app.digests(), 1)
  })
})
