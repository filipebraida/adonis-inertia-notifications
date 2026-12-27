/**
 * Run by `request_failures.spec.ts` in a child process: failed requests through
 * the real `@inertiajs/core` router and http client and the real `useHttp` of
 * React and Vue, with only `XMLHttpRequest` replaced. Its own process because
 * `router.init` adds window listeners that cannot be removed. Prints what
 * each scenario saw as JSON.
 */
import { GlobalRegistrator } from '@happy-dom/global-registrator'

GlobalRegistrator.register({ url: 'http://localhost/users' })

/** A request the scenario answers by hand. */
class ManualXhr {
  static pending: ManualXhr[] = []
  method = ''
  url = ''
  status = 0
  responseText = ''
  upload = {}
  onload?: () => void
  onerror?: () => void
  onabort?: () => void
  open(method: string, url: string) {
    this.method = method
    this.url = new URL(url, window.location.href).pathname
  }
  setRequestHeader() {}
  getAllResponseHeaders() {
    return ''
  }
  send() {
    ManualXhr.pending.push(this)
  }
  abort() {
    this.onabort?.()
  }
}
globalThis.XMLHttpRequest = ManualXhr as unknown as typeof XMLHttpRequest

// Inertia rejects a visit nobody handled, as in a browser's console.
process.on('unhandledRejection', (error) => {
  if ((error as { code?: string }).code !== 'ERR_NETWORK') throw error
})

const { router, http } = await import('@inertiajs/core')
const { createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { useHttp: useReactHttp } = await import('@inertiajs/react')
const { useHttp: useVueHttp } = await import('@inertiajs/vue3')
const { claimRequestFailure, createInertiaBindings, initNotifications, toasts } =
  await import('../../src/client/core/index.ts')

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The oldest request waiting for `url`, taken off the list. */
async function sent(url: string): Promise<ManualXhr> {
  await wait(5)
  const index = ManualXhr.pending.findIndex((xhr) => xhr.url === url)
  if (index === -1) throw new Error(`no request to ${url}`)
  return ManualXhr.pending.splice(index, 1)[0]
}
const goOffline = async (xhr: ManualXhr) => {
  xhr.onerror!()
  await wait(10)
}
const answer = async (xhr: ManualXhr, status = 200) => {
  xhr.status = status
  xhr.responseText = '{}'
  xhr.onload!()
  await wait(10)
}

router.init({
  initialPage: {
    component: 'Users',
    props: { errors: {} },
    url: '/users',
    version: 'v1',
    encryptHistory: false,
    clearHistory: false,
  },
  resolveComponent: async (name: string) => name,
  swapComponent: async () => {},
} as unknown as Parameters<typeof router.init>[0])
await wait(10)

type OnNetworkError = (error: Error) => boolean | void
/** Sends a request that will fail; each way calls back with the failure. */
type Send = (url: string, onNetworkError?: OnNetworkError) => void

const visit: Send = (url, onNetworkError) =>
  router.visit(url, { method: 'post', async: true, onNetworkError })
const react: Send = (url, onNetworkError) => {
  let form!: ReturnType<typeof useReactHttp>
  const Form = () => {
    form = useReactHttp({})
    return null
  }
  const root = createRoot(document.createElement('div'))
  flushSync(() => root.render(createElement(Form)))
  void form
    .post(url, { onNetworkError })
    .catch(() => {})
    .finally(() => root.unmount())
}
const vue: Send = (url, onNetworkError) => {
  void useVueHttp({})
    .post(url, { onNetworkError })
    .catch(() => {})
}
const SENDERS = { visit, react, vue }

/** A form that shows the failure inline. */
const inline: OnNetworkError = (error) => {
  claimRequestFailure(error)
  return false
}

/** Runs `scenario` on a client of its own; `raised` has a title per toast opened or renewed. */
async function run(
  scenario: (ctx: {
    bindings: ReturnType<typeof createInertiaBindings>
    open: () => string[]
    raised: string[]
  }) => Promise<unknown>,
  errorToasts = true
) {
  const bindings = createInertiaBindings(router, http)
  const client = initNotifications(bindings, { parts: [toasts({ errorToasts })] })
  const store = client.toast!.store
  const raised: string[] = []
  const seen = new Set<object>()
  const off = store.subscribe(() => {
    // A failure whose toast is already open replaces it with a new object.
    for (const toast of store.getSnapshot().toasts) {
      if (seen.has(toast)) continue
      seen.add(toast)
      raised.push(toast.title)
    }
  })
  const open = () =>
    store
      .getSnapshot()
      .toasts.filter((toast) => toast.state !== 'closing')
      .map((toast) => toast.title)
  try {
    return (await scenario({ bindings, open, raised })) ?? { open: open(), raised }
  } finally {
    off()
    client.destroy()
    ManualXhr.pending = []
  }
}

const results: Record<string, unknown> = {}
for (const [name, send] of Object.entries(SENDERS)) {
  results[name] = {
    // What the claim rests on: the same object, handlers first, in one task.
    order: await run(async () => {
      const events: string[] = []
      let reported: unknown
      let same = false
      const off = http.onError((error: unknown) => {
        reported = error
        events.push('http.onError')
        setTimeout(() => events.push('next task'))
      })
      send('/users', (error) => {
        same = error === reported
        events.push('onNetworkError')
        return false
      })
      await goOffline(await sent('/users'))
      off()
      return { events, same }
    }),
    unhandled: await run(async () => {
      send('/users')
      await goOffline(await sent('/users'))
    }),
    // Handling the visit without a claim keeps the toast.
    unclaimed: await run(async () => {
      send('/users', () => false)
      await goOffline(await sent('/users'))
    }),
    claimed: await run(async () => {
      send('/users', inline)
      await goOffline(await sent('/users'))
    }),
    toastOfAnother: await run(async () => {
      send('/reports')
      await goOffline(await sent('/reports'))
      send('/users', inline)
      await goOffline(await sent('/users'))
    }),
    sameUrlFirstClaimed: await run(async () => {
      send('/users', inline)
      send('/users')
      const [first, second] = [await sent('/users'), await sent('/users')]
      first.onerror!()
      second.onerror!()
      await wait(10)
    }),
    sameUrlSecondClaimed: await run(async () => {
      send('/users')
      send('/users', inline)
      const [first, second] = [await sent('/users'), await sent('/users')]
      first.onerror!()
      second.onerror!()
      await wait(10)
    }),
    inboxInFlight: await run(async ({ bindings, raised }) => {
      const inbox = bindings.request('get', '/inbox')
      const inboxXhr = await sent('/inbox')
      send('/users', inline)
      await goOffline(await sent('/users'))
      const during = [...raised]
      await answer(inboxXhr)
      await inbox
      return { during, after: raised }
    }),
    // The inbox answers in the very task the form fails.
    inboxSettlesTogether: await run(async ({ bindings }) => {
      const inbox = bindings.request('get', '/inbox')
      const inboxXhr = await sent('/inbox')
      send('/users', inline)
      const xhr = await sent('/users')
      inboxXhr.status = 200
      inboxXhr.onload!()
      xhr.onerror!()
      await inbox
      await wait(10)
    }),
    unhandledWithInboxInFlight: await run(async ({ bindings, raised }) => {
      const inbox = bindings.request('get', '/inbox')
      const inboxXhr = await sent('/inbox')
      send('/users')
      await goOffline(await sent('/users'))
      await answer(inboxXhr)
      await inbox
      return { raised }
    }),
    consecutive: await run(async ({ raised }) => {
      const steps: number[] = []
      for (const onNetworkError of [inline, undefined, inline, undefined]) {
        send('/users', onNetworkError)
        await goOffline(await sent('/users'))
        steps.push(raised.length)
      }
      return steps
    }),
    off: await run(async () => {
      send('/users')
      await goOffline(await sent('/users'))
      send('/users', inline)
      await goOffline(await sent('/users'))
    }, false),
  }
}

results.inboxOwnFailure = await run(async ({ bindings }) => {
  const inbox = bindings.request('get', '/inbox').catch((error) => error.code)
  await goOffline(await sent('/inbox'))
  if ((await inbox) !== 'ERR_NETWORK') throw new Error('the inbox lost its error')
})

results.cancelled = await run(async ({ open, raised }) => {
  let called = 0
  let cancel!: () => void
  router.visit('/users', {
    method: 'post',
    async: true,
    onCancelToken: (token: { cancel: () => void }) => (cancel = token.cancel),
    onNetworkError: () => void called++,
  })
  await sent('/users')
  cancel()
  await wait(10)
  // A newer visit interrupts the one before.
  router.visit('/users', { method: 'post', onNetworkError: () => void called++ })
  await sent('/users')
  router.visit('/reports', { method: 'post', onNetworkError: inline })
  await goOffline(await sent('/reports'))
  return { called, open: open(), raised }
})

// `useHttp` also rejects with the failure, so a `catch` claims an error status.
results.claimedInCatch = await run(async ({ open }) => {
  const post = (claim: boolean) =>
    useVueHttp({})
      .post('/users')
      .catch((error: unknown) => claim && claimRequestFailure(error))
  void post(true)
  await answer(await sent('/users'), 500)
  const afterClaimed = open()
  void post(false)
  await answer(await sent('/users'), 500)
  return { afterClaimed, afterUnclaimed: open() }
})

console.log(JSON.stringify(results))
process.exit(0)
