import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'

import { instantColumn, parseJson } from '../../inbox/inbox_query.js'

export type InboxDigestItemKind = 'digest' | 'redeliver' | 'push'

const instant = instantColumn('InboxDigestItem')

/** MySQL hands booleans back as 0/1. */
const bool = { consume: (value: unknown) => Boolean(value) }

/** One message held for a later send, by owner and tenant: one row per send and channel. "No tenant" is stored as `''` so the unique key works on every database. Times are written and compared with times computed in JS (`sqlDateTime`). */
export class InboxDigestItem extends BaseModel {
  static table = 'inbox_digest_items'

  /** Postgres hands a `bigIncrements` id back as a string. */
  @column({ isPrimary: true, consume: (value: unknown) => Number(value) })
  declare id: number

  @column()
  declare notifiableType: string

  @column()
  declare notifiableId: string

  @column()
  declare tenantId: string

  @column()
  declare sendId: string

  @column()
  declare kind: InboxDigestItemKind

  @column()
  declare channel: string

  @column()
  declare category: string | null

  /** The send's `key()`, to find its row after replacements. */
  @column()
  declare itemKey: string | null

  @column()
  declare itemGroup: string | null

  @column({
    prepare: (value: unknown) => (value === undefined ? null : JSON.stringify(value)),
    consume: (value: unknown) => (value === null || value === undefined ? null : parseJson(value)),
  })
  declare data: unknown

  @column(bool)
  declare unlessRead: boolean

  @column(bool)
  declare inInbox: boolean

  /**
   * The send's inbox row was seen stored. Without it, a row the sender
   * cannot find was never stored (not removed), and the item is sent.
   */
  @column(bool)
  declare rowStored: boolean

  @column(bool)
  declare mention: boolean

  /** Failed sends so far; the next try waits 1, 2, 4… minutes, at most 60. */
  @column()
  declare attempts: number

  @column.dateTime(instant)
  declare digestAt: DateTime | null

  @column.dateTime(instant)
  declare waitUntil: DateTime | null

  /** When it is sent: the digest's time, moved past a pause or outside the hours. */
  @column.dateTime(instant)
  declare sendAt: DateTime

  @column()
  declare claimedBy: string | null

  @column.dateTime(instant)
  declare claimedUntil: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
