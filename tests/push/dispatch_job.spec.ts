import { test } from '@japa/runner'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { MARK_CRITICAL } from '../../src/inbox/internal.js'
import type { InboxConfig, NotifiableRef, PushJob } from '../../src/types.js'
import { replicaBehind } from '../helpers.js'
import { pushApp, type PushApp } from './push_app.js'

/**
 * Fix wave A, B2: `push.dispatch(send, job)` hands the app a serializable
 * job besides the in-process `send`, and `inbox.push.deliver(job)` sends
 * it from another process (a queue worker): the row is read again, and
 * what must still hold is checked again, as the reference's queued job
 * does (`REF/src/Jobs/SendPushNotification.php`).
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const CATEGORIES: InboxConfig['categories'] = { billing: { label: 'Billing' } }
const WITH_PUSH_COLUMN: InboxConfig = {
  categories: CATEGORIES,
  preferences: {
    channels: { inbox: { label: 'In the app' }, push: { label: 'Push', via: ['push'] } },
  },
}

const opened: PushApp[] = []

/** An app whose `push.dispatch` keeps each job, as a persistent queue stores it (JSON). */
async function queued(inbox: InboxConfig = {}) {
  const jobs: string[] = []
  const sends: Array<() => Promise<void>> = []
  const made = await pushApp({
    inbox,
    push: {
      dispatch: (send, job) => {
        sends.push(send)
        jobs.push(JSON.stringify(job))
      },
    },
  })
  opened.push(made)
  return { ...made, jobs, sends, job: (index = 0) => JSON.parse(jobs[index]) as PushJob }
}

function invoice(title = 'Invoice {number} paid') {
  return InboxMessage.make(title, { number: 'INV-7' })
    .type('invoice.paid')
    .body('Paid by card.')
    .category('billing')
}

test.group('web push | push.dispatch jobs and inbox.push.deliver', (group) => {
  group.each.teardown(async () => {
    for (const made of opened.splice(0)) await made.close()
  })

  test('the job is plain JSON naming the owner, the tenant and the row; delivered, it pushes', async ({
    assert,
  }) => {
    const { manager, device, service, pushedTo, jobs, job, logText } = await queued()
    const phone = await device(me)
    const row = await manager.store(me, invoice().push())
    await manager.push.settled()
    assert.lengthOf(service.received, 0)
    assert.lengthOf(jobs, 1)
    assert.deepEqual(job(), {
      kind: 'adonis-inertia-notifications:push',
      owner: { type: 'users', id: '1' },
      tenantId: null,
      id: row!.id,
      critical: false,
    })
    // Nothing secret, no text of the notification.
    assert.notInclude(jobs[0], 'INV-7')
    assert.notInclude(jobs[0], phone.endpoint)

    await manager.push.deliver(job())
    const [payload] = pushedTo(phone)
    assert.equal(payload.notification.title, 'Invoice INV-7 paid')
    assert.equal(payload.notification.data.id, row!.id)
    assert.notInclude(logText(), phone.endpoint)
  })

  test('the in-process send is still handed over, and settled() waits for it once run', async ({
    assert,
  }) => {
    const { manager, device, service, sends } = await queued()
    await device(me)
    await manager.store(me, invoice().push())
    assert.lengthOf(sends, 1)
    const running = sends[0]()
    await manager.push.settled()
    await running
    assert.lengthOf(service.received, 1)
  })

  test('a row read, archived or deleted before the job runs pushes nothing', async ({ assert }) => {
    const { manager, device, service, job } = await queued()
    await device(me)
    const read = await manager.store(me, invoice('Read').push())
    const archived = await manager.store(me, invoice('Archived').push())
    const deleted = await manager.store(me, invoice('Deleted').push())
    await manager.mark(me, [read!.id], 'read')
    await manager.mark(me, [archived!.id], 'archive')
    await manager.mark(me, [deleted!.id], 'delete')
    for (const index of [0, 1, 2]) await manager.push.deliver(job(index))
    assert.lengthOf(service.received, 0)
  })

  // Final review M-4: the in-process send re-reads the row as deliver(job) does,
  // so a push waiting in the default dispatcher's queue skips a row read meanwhile.
  test('a row read, archived or deleted before the in-process send runs pushes nothing', async ({
    assert,
  }) => {
    const { manager, device, service, sends } = await queued()
    await device(me)
    const read = await manager.store(me, invoice('Read').push())
    const archived = await manager.store(me, invoice('Archived').push())
    const deleted = await manager.store(me, invoice('Deleted').push())
    const kept = await manager.store(me, invoice('Kept').push())
    await manager.mark(me, [read!.id], 'read')
    await manager.mark(me, [archived!.id], 'archive')
    await manager.mark(me, [deleted!.id], 'delete')
    for (const send of sends) await send()
    assert.lengthOf(service.received, 1)
    assert.isDefined(kept)
  })

  // Final re-review N-1: the re-read right after the commit runs on the
  // write connection. A read replica that has not applied the insert yet
  // would answer "no such row" and drop the push without a word.
  test('the in-process send and deliver(job) read the row on the write connection, never a lagging replica', async ({
    assert,
  }) => {
    const { manager, db, device, service, sends, job } = await queued(WITH_PUSH_COLUMN)
    await device(me)
    await manager.store(me, invoice().push())
    const replica = replicaBehind(db, [manager.config.table, 'inbox_preferences'])
    try {
      await sends[0]()
      assert.lengthOf(service.received, 1)
      await manager.push.deliver(job())
      assert.lengthOf(service.received, 2)
    } finally {
      replica.restore()
    }
    assert.deepEqual(replica.hidden, [])
  })

  test('a quiet row pushes nothing, nor one of another owner or tenant', async ({ assert }) => {
    const { manager, device, service, job } = await queued()
    await device(me)
    const pushed = await manager.store(me, invoice().push())
    const quiet = await manager.store(me, invoice('Quiet').quiet())
    await manager.push.deliver({ ...job(), id: quiet!.id })
    await manager.push.deliver({ ...job(), owner: { type: 'users', id: '2' } })
    await manager.push.deliver({ ...job(), tenantId: 'org-1' })
    assert.lengthOf(service.received, 0)
    await manager.push.deliver({ ...job(), id: pushed!.id })
    assert.lengthOf(service.received, 1)
  })

  test("the owner's push preference is read again when the job runs", async ({ assert }) => {
    const { manager, device, service, job } = await queued(WITH_PUSH_COLUMN)
    await device(me)
    await manager.store(me, invoice().push())
    await manager.setPreferences(me, { preferences: { billing: { push: false } } })
    await manager.push.deliver(job())
    assert.lengthOf(service.received, 0)

    await manager.setPreferences(me, { preferences: { billing: { push: true } } })
    await manager.push.deliver(job())
    assert.lengthOf(service.received, 1)
  })

  test('a critical send is exempt from the preference, in the job too', async ({ assert }) => {
    const { manager, device, service, job } = await queued(WITH_PUSH_COLUMN)
    await device(me)
    await manager.setPreferences(me, { preferences: { billing: { push: false } } })
    await manager.store(me, invoice().push()[MARK_CRITICAL]())
    assert.isTrue(job().critical)
    await manager.push.deliver(job())
    assert.lengthOf(service.received, 1)
  })

  // Re-review of fix wave A, N4: a job is data that crossed a queue. Whether
  // the row's category is locked is read from the config and the row again;
  // only `critical`, which no row stores, travels in the job.
  test('a job claiming an exemption the row does not have pushes nothing past the preference', async ({
    assert,
  }) => {
    const { manager, device, service, job, db } = await queued({
      ...WITH_PUSH_COLUMN,
      categories: { ...CATEGORIES, security: { label: 'Security', locked: true } },
    })
    await device(me)
    await manager.store(me, invoice().push())
    await manager.setPreferences(me, { preferences: { billing: { push: false } } })
    // The job carries nothing about "locked": fields it does not define
    // (an older job's `exempt`, a forged `locked`) are ignored.
    await manager.push.deliver({
      ...job(),
      exempt: true,
      locked: true,
      category: 'security',
      critical: false,
    } as PushJob)
    assert.lengthOf(service.received, 0)

    // A locked category is exempt from what the row and the config say,
    // even over a stored "off" (written before the category was locked):
    // the preference read itself never denies a locked category.
    const now = new Date()
    await db.table('inbox_preferences').insert({
      notifiable_type: 'users',
      notifiable_id: '1',
      tenant_id: '',
      category: 'security',
      channel: 'push',
      enabled: false,
      created_at: now,
      updated_at: now,
    })
    await manager.store(me, invoice('Sign-in from a new device').category('security').push())
    assert.isFalse(job(1).critical)
    await manager.push.deliver(job(1))
    assert.lengthOf(service.received, 1)
  })

  test('the job of a tenant finds its row in that tenant', async ({ assert }) => {
    const { manager, device, service, job } = await queued()
    await device(me)
    const tenant: NotifiableRef = { ...me, tenantId: 'org-1' }
    const row = await manager.store(tenant, invoice().push())
    assert.deepInclude(job(), { tenantId: 'org-1', id: row!.id })
    await manager.push.deliver(job())
    assert.lengthOf(service.received, 1)
  })

  test('an unknown job is refused with a clear error, and nothing is read', async ({ assert }) => {
    const { manager, device, service } = await queued()
    await device(me)
    const row = await manager.store(me, invoice().push())
    const good = {
      kind: 'adonis-inertia-notifications:push',
      owner: { type: 'users', id: '1' },
      tenantId: null,
      id: row!.id,
      critical: false,
    }
    for (const bad of [
      null,
      'a job',
      {},
      { ...good, kind: 'another-package:push' },
      { ...good, owner: { type: 'users', id: 1 } },
      { ...good, owner: null },
      { ...good, tenantId: 7 },
      { ...good, id: '' },
      { ...good, critical: 'no' },
      { kind: good.kind, owner: good.owner, tenantId: null, id: good.id },
    ]) {
      await assert.rejects(
        () => manager.push.deliver(bad as never),
        /inbox\.push\.deliver\(\) takes the job push\.dispatch was given/
      )
    }
    assert.lengthOf(service.received, 0)
  })
})
