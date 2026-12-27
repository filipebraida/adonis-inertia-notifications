import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { test } from '@japa/runner'

const run = promisify(execFile)

const OFFLINE = 'You appear to be offline.'
const NOTHING = { open: [], raised: [] }
const once = { open: [OFFLINE], raised: [OFFLINE] }

/** What `inertia_real_failures.ts` saw, run once for the file. */
let results: Promise<any> | undefined
async function seen(group: string, scenario?: string) {
  results ??= run(
    process.execPath,
    ['--import=@poppinss/ts-exec', 'tests/client/inertia_real_failures.ts'],
    { timeout: 30_000 }
  ).then(({ stdout }) => JSON.parse(stdout))
  const all = await results
  return scenario ? all[group][scenario] : all[group]
}

const WAYS = { visit: 'an Inertia visit', react: "React's useHttp", vue: "Vue's useHttp" }

test.group('request failures, with the installed Inertia', (group) => {
  group.each.timeout(40_000)

  for (const [way, name] of Object.entries(WAYS)) {
    test(`${name} hands onNetworkError the error the http client reported, within the same task`, async ({
      assert,
    }) => {
      assert.deepEqual(await seen(way, 'order'), {
        events: ['http.onError', 'onNetworkError', 'next task'],
        same: true,
      })
    })

    test(`${name}: a failure nobody claims toasts, with or without a callback`, async ({
      assert,
    }) => {
      const { unhandled, unclaimed, unhandledWithInboxInFlight } = await seen(way)
      assert.deepEqual(unhandled, once)
      assert.deepEqual(unclaimed, once)
      assert.deepEqual(unhandledWithInboxInFlight, { raised: [OFFLINE] })
    })

    test(`${name}: a claimed failure never opens a toast`, async ({ assert }) => {
      assert.deepEqual(await seen(way, 'claimed'), NOTHING)
    })

    test(`${name}: a claim leaves the open toast of another request alone`, async ({ assert }) => {
      assert.deepEqual(await seen(way, 'toastOfAnother'), once)
    })

    test(`${name}: of two failures at the same url, the unclaimed one toasts`, async ({
      assert,
    }) => {
      const { sameUrlFirstClaimed, sameUrlSecondClaimed } = await seen(way)
      assert.deepEqual(sameUrlFirstClaimed, once)
      assert.deepEqual(sameUrlSecondClaimed, once)
    })

    test(`${name}: a claim holds while an inbox request is in flight, and after it`, async ({
      assert,
    }) => {
      const { inboxInFlight, inboxSettlesTogether } = await seen(way)
      assert.deepEqual(inboxInFlight, { during: [], after: [] })
      assert.deepEqual(inboxSettlesTogether, NOTHING)
    })

    test(`${name}: each failure in a row is claimed on its own`, async ({ assert }) => {
      assert.deepEqual(await seen(way, 'consecutive'), [0, 1, 1, 2])
    })

    test(`${name}: with errorToasts off, nothing toasts, claimed or not`, async ({ assert }) => {
      assert.deepEqual(await seen(way, 'off'), NOTHING)
    })
  }

  test("the inbox's own failure never toasts", async ({ assert }) => {
    assert.deepEqual(await seen('inboxOwnFailure'), NOTHING)
  })

  test('a cancelled or interrupted visit never toasts nor calls onNetworkError', async ({
    assert,
  }) => {
    assert.deepEqual(await seen('cancelled'), { called: 0, ...NOTHING })
  })

  test('a useHttp rejection can be claimed in a catch, an error status included', async ({
    assert,
  }) => {
    assert.deepEqual(await seen('claimedInCatch'), {
      afterClaimed: [],
      afterUnclaimed: ['Something went wrong.'],
    })
  })
})
