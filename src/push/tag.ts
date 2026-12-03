// No import but types: the browser client imports this module too.
import type { InboxItem } from '../wire.js'

/** What tells a row's kind apart: the fields of a stored row the tag reads. */
export type PushTagRow = {
  id: string
  uniqueKey: string | null
  groupKey: string | null
  tenantId?: string | null
  collapsed: { keyed?: boolean; total?: number } | null
}

/**
 * The tag of a notification on a device (decision 12 of Stage 5): a
 * device shows one notification per tag, the newest replacing the
 * older. Stable for a conversation, although a row's id changes each time
 * it comes back on top:
 *
 * - a keyed row (`key()`): `k:` and a hash of its tenant and key;
 * - a collapsing row (`collapse()`): `g:` and a hash of its tenant and group;
 * - any other row: its id.
 *
 * An item read by the browser carries the tag the server gave it
 * (`tag`); one without it (from an older server) is tagged by its id.
 * Pure: the server and the browser share it.
 */
export function pushTagOf(source: PushTagRow | Pick<InboxItem, 'id' | 'tag'>): string {
  // Read as fields, never with `in`: a model read from the database keeps
  // its columns behind accessors that `in` does not see.
  const fields = source as Partial<PushTagRow> & { tag?: unknown }
  if (typeof fields.tag === 'string' && fields.tag !== '') return fields.tag
  if (fields.uniqueKey === undefined && fields.collapsed === undefined) return source.id
  const tenant = fields.tenantId ?? ''
  const state = fields.collapsed ?? null
  // A keyed row stored before the state existed has none, and is keyed; a
  // row of `once()` alone has a state that is not keyed.
  if (typeof fields.uniqueKey === 'string' && (state === null || state.keyed === true)) {
    return `k:${hash(`${tenant}\0${fields.uniqueKey}`)}`
  }
  if (typeof fields.groupKey === 'string' && typeof state?.total === 'number') {
    return `g:${hash(`${tenant}\0${fields.groupKey}`)}`
  }
  return source.id
}

/**
 * FNV-1a, 64 bits, of the UTF-8 bytes, in hex (16 characters). Not a
 * secret: the tag only reaches the owner's own devices and pages, which
 * know the conversation anyway; the push service sees a keyed topic
 * instead (`pushTopic`).
 */
function hash(text: string): string {
  let value = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(text)) {
    value ^= BigInt(byte)
    value = (value * 0x100000001b3n) & 0xffffffffffffffffn
  }
  return value.toString(16).padStart(16, '0')
}
