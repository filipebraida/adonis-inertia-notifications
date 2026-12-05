import { readFileSync } from 'node:fs'

import { InboxHttp } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import {
  createInboxApi,
  type InboxApiOptions,
  type InboxState,
} from '../../src/client/core/inbox_store.ts'
import type { InboxCounts, InboxItem, InboxSharedProp } from '../../src/wire.ts'
import { fakeBindings, type RecordedRequest } from './helpers.ts'

const load = (name: string) => JSON.parse(readFileSync(`tests/fixtures/${name}`, 'utf8'))
const itemFixture: InboxItem = load('inbox_item.json')
const propFixture: InboxSharedProp = load('shared_prop.json')

export const BASE = '/_notifications'
export const ID1 = '0192f1c0-7a3b-7c1e-9d4f-000000000003'
export const ID2 = '0192f1c0-7a3b-7c1e-9d4f-000000000002'

export const ok = (data: unknown): HttpResponseLike => ({ status: 200, headers: {}, data })
export const counts = (unread: number, unseen: number, at = 0): InboxCounts => ({
  unread,
  unseen,
  at,
})
export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

export function item(id: string, over: Partial<InboxItem> = {}): InboxItem {
  // A plain item's tag is its id (decision 12 of Stage 5).
  return {
    ...itemFixture,
    id,
    tag: id,
    readAt: null,
    seenAt: null,
    archivedAt: null,
    result: null,
    ...over,
  }
}

export const prop = (over: Partial<InboxSharedProp> = {}): InboxSharedProp => ({
  ...propFixture,
  // The fixture stamps its counts with a placeholder; tests order them by hand.
  // Without `latest` and `visible` (a server from before them), as the tests written
  // before it expect; a test that needs the mark gives it.
  counts: { ...propFixture.counts, at: 0, latest: undefined, visible: undefined },
  url: BASE,
  ...over,
})

type Route = (req: RecordedRequest) => HttpResponseLike | Promise<HttpResponseLike>

/** An inbox over fake bindings; routes keyed by `method url`, unknown ones 404. */
export function inboxWith(
  routes: Record<string, Route | HttpResponseLike> = {},
  options: Pick<InboxApiOptions, 'defer' | 'clock' | 'random' | 'page'> = {}
) {
  const bindings = fakeBindings()
  const table = { ...routes }
  bindings.respond((req) => {
    const route = table[`${req.method} ${req.url}`]
    if (!route) return { status: 404, headers: {}, data: {} }
    return typeof route === 'function' ? route(req) : route
  })
  const http = new InboxHttp(bindings, { baseUrl: () => BASE, uid: () => null })
  const api = createInboxApi(http, { bindings, ...options })
  // The shared state and the default view, as `useNotifications()` merges
  // them; the same object while neither changes, so identity checks hold.
  let memo: { s: object; v: object; merged: InboxState } | null = null
  const state = (): InboxState => {
    const s = api.store.getSnapshot()
    const v = api.view().store.getSnapshot()
    if (memo?.s !== s || memo.v !== v) memo = { s, v, merged: { ...s, ...v } }
    return memo.merged
  }
  const urls = () => bindings.requests.map((r) => `${r.method} ${r.url}`)
  return { bindings, api, state, table, urls }
}
