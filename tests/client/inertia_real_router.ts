/**
 * Run by `inertia.spec.ts` in a child process: the real `@inertiajs/core`
 * router (the installed version) under happy-dom, with the built-in
 * bindings' `setUrl`. Its own process because `router.init` adds window
 * listeners (popstate, scroll) that cannot be removed and would answer the
 * other suites' events. Prints what it saw as JSON.
 *
 * `node --import=@poppinss/ts-exec tests/client/inertia_real_router.ts [encrypt]`
 */
import { GlobalRegistrator } from '@happy-dom/global-registrator'

GlobalRegistrator.register({ url: 'http://localhost/notifications' })
const { router, http } = await import('@inertiajs/core')
const { createInertiaBindings } = await import('../../src/client/core/inertia.ts')

const here = () => `${window.location.pathname}${window.location.search}`
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const initialPage = {
  component: 'Inbox',
  props: { errors: {} },
  url: '/notifications',
  version: 'v1',
  encryptHistory: process.argv[2] === 'encrypt',
  clearHistory: false,
}
/** While set, resolving the page's component waits for it: the visit is not written yet. */
let hold: Promise<void> | null = null
router.init({
  initialPage,
  resolveComponent: async (name: string) => {
    if (hold) await hold
    return name
  },
  swapComponent: async () => {},
} as unknown as Parameters<typeof router.init>[0])
await wait(10)

const bindings = createInertiaBindings(router, http)

// 1. A client-side visit that is written.
const written = bindings.setUrl!('/notifications?filter=unread')!
const writtenSync = here()
let writtenSettled = ''
await written.then(() => (writtenSettled = here()))

// 2. A client-side visit a newer visit supersedes before it is written:
// a `router.reload()` (a preserveState server visit) answering while the
// list's visit waits for its component.
http.setClient({
  request: async () => ({
    status: 200,
    headers: { 'x-inertia': 'true', 'content-type': 'application/json' },
    data: { ...initialPage, url: '/notifications?filter=unread' },
  }),
} as unknown as Parameters<typeof http.setClient>[0])
let release!: () => void
hold = new Promise<void>((resolve) => (release = resolve))
const dropped = bindings.setUrl!('/notifications?filter=archived')!
await wait(0)
hold = null
router.reload()
await wait(20)
const droppedBeforeRelease = here()
release()
let droppedSettled = ''
await dropped.then(() => (droppedSettled = here()))
await wait(20)
const droppedFinal = here()

console.log(
  JSON.stringify({
    writtenSync,
    writtenSettled,
    droppedBeforeRelease,
    droppedSettled,
    droppedFinal,
  })
)
await GlobalRegistrator.unregister()
