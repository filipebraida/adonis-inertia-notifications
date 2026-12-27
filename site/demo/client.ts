import type { InertiaBindings, RealtimeAdapter } from 'adonis-inertia-notifications/client'
import type { InboxCounts, InboxItem, RealtimeMessage } from 'adonis-inertia-notifications/types'

const API = '/_notifications'
const MINUTE = 60_000

export interface Demo {
  bindings: InertiaBindings
  adapter: RealtimeAdapter
  /** Sends the first page. Call it once the client listens. */
  start(): void
  /** A notification arrives. */
  send(): void
}

type Patch = Partial<Pick<InboxItem, 'readAt' | 'seenAt' | 'archivedAt'>>

/** What the server would do, in memory: an inbox with two items. */
export function createDemo(): Demo {
  const pages = new Set<(props: Record<string, unknown>, source: 'server') => void>()
  const channel = new Set<(message: RealtimeMessage) => void>()
  let number = 1042
  let lastTime = 0

  /** A UUID v7, whose order is the order of arrival. */
  const uuid = (time: number) => {
    const hex = time.toString(16).padStart(12, '0')
    // Not crypto.randomUUID(): a page on plain http does not have it.
    const random = [...crypto.getRandomValues(new Uint8Array(10))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
    return `${hex.slice(0, 8)}-${hex.slice(8)}-7${random.slice(0, 3)}-8${random.slice(3, 6)}-${random.slice(6, 18)}`
  }
  const make = (time: number, title: string, body: string, more: Partial<InboxItem> = {}) => {
    const item: InboxItem = {
      id: uuid(time),
      type: 'demo',
      category: null,
      group: null,
      title,
      body,
      icon: null,
      image: null,
      url: null,
      actions: [],
      actor: null,
      toast: null,
      meta: {},
      tabs: [],
      readAt: null,
      seenAt: null,
      archivedAt: null,
      result: null,
      createdAt: new Date(time).toISOString(),
      snoozedUntil: null,
      muted: false,
      actors: [],
      actorCount: 0,
      total: 1,
      ...more,
    }
    return item
  }

  const now = Date.now()
  const earlier = new Date(now - 360 * MINUTE).toISOString()
  let rows = [
    make(now - 12 * MINUTE, 'Lena assigned you a task', 'Review the contract'),
    make(now - 360 * MINUTE, 'Backup finished', 'Nightly job', {
      readAt: earlier,
      seenAt: earlier,
    }),
  ]

  let countedAt = 0
  const counts = (): InboxCounts => {
    const visible = rows.filter((row) => !row.archivedAt)
    countedAt = Math.max(Date.now(), countedAt + 1)
    return {
      unread: visible.filter((row) => !row.readAt).length,
      unseen: visible.filter((row) => !row.seenAt).length,
      at: countedAt,
      latest: visible[0]?.id ?? null,
      visible: visible.length,
    }
  }

  const answer = (data: unknown, status = 200) => ({ status, headers: {}, data })
  const missing = () => answer({}, 404)

  const read = (url: URL, id?: string) => {
    if (id === 'counts') return answer({ counts: counts() })
    if (id) {
      const item = rows.find((row) => row.id === id)
      return item ? answer({ item, counts: counts() }) : missing()
    }
    const filter = url.searchParams.get('filter')
    const items = rows.filter((row) =>
      filter === 'archived'
        ? row.archivedAt
        : !row.archivedAt && (filter !== 'unread' || !row.readAt)
    )
    return answer({ items, nextCursor: null, counts: counts() })
  }

  const change = (action: string, ids: string[]) => {
    const time = new Date().toISOString()
    const patches: Record<string, Patch> = {
      read: { readAt: time, seenAt: time },
      unread: { readAt: null },
      seen: { seenAt: time },
      archive: { archivedAt: time },
      unarchive: { archivedAt: null },
    }
    if (action === 'delete') rows = rows.filter((row) => !ids.includes(row.id))
    else if (patches[action])
      rows = rows.map((row) => (ids.includes(row.id) ? { ...row, ...patches[action] } : row))
    else return missing()
    return answer({ change: { action, ids }, counts: counts() })
  }

  const never = () => () => {}

  return {
    bindings: {
      onPage(listener) {
        pages.add(listener)
        return () => pages.delete(listener)
      },
      onFlash: never,
      onHttpResponse: never,
      onHttpException: never,
      onRequestFailure: never,
      visit() {},
      // The address is the site's, not the demo's.
      setUrl() {},
      async request(method, address, data) {
        const url = new URL(address, 'http://demo')
        const [first, second] = url.pathname.replace(API, '').split('/').filter(Boolean)
        if (method === 'get') return second ? missing() : read(url, first)
        if (first === 'batch') return change(String(data?.action), data?.ids as string[])
        if (first === 'seen' && second === 'items') return change('seen', data?.ids as string[])
        if (rows.some((row) => row.id === first))
          return change(method === 'delete' ? 'delete' : second, [first])
        return second
          ? missing()
          : change(
              first,
              rows.map((row) => row.id)
            )
      },
    },
    adapter: {
      uid: () => 'demo',
      subscribe(_channel, onMessage, onReady) {
        channel.add(onMessage)
        onReady?.()
        return () => channel.delete(onMessage)
      },
    },
    start() {
      const inbox = {
        url: API,
        channel: 'demo',
        identity: 'demo',
        allowedActions: [],
        counts: counts(),
        latestIds: rows.map((row) => row.id),
        revision: null,
        categories: [],
        categoryFilter: false,
        filterCategories: [],
        tabs: [],
        selectable: false,
      }
      for (const listener of pages) listener({ inbox }, 'server')
    },
    send() {
      lastTime = Math.max(Date.now(), lastTime + 1)
      const item = make(lastTime, `Invoice ${number++} was paid`, 'Paid by card', {
        toast: 'success',
      })
      rows = [item, ...rows]
      for (const listener of channel) listener({ event: 'arrived', id: item.id, counts: counts() })
    },
  }
}
