import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { LucidModel, LucidRow } from '@adonisjs/lucid/types/model'
import type { DateTime } from 'luxon'

import { sqlDateTime } from '../../inbox/inbox_query.js'

/**
 * What a held item waits for: a digest, a later send of the app's own
 * notification through one channel (`unlessReadWithin`), or a later push.
 */
export type InboxDigestItemKind = 'digest' | 'redeliver' | 'push'

/** Some drivers hand JSON columns back as strings and others as parsed values. */
function parseJson(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) : value
}

/**
 * A DATETIME column written as its instant, whatever zone the `DateTime`
 * carries: Lucid alone formats the wall clock of that zone, which SQLite
 * and MySQL read back as the process's local time (a send time computed
 * in `Asia/Kolkata` would come back 5h30 off). Written by `sqlDateTime`,
 * the convention every raw query of the package compares with. Read as
 * Lucid reads any date column. Anything else than a `DateTime`, `null`
 * or a string (a JS `Date`, a number) is refused, as Lucid refuses it.
 */
const instant = {
  prepare: (value: unknown, attribute: string, row: LucidRow) => {
    if (value === null || value === undefined || typeof value === 'string') return value
    const toJSDate = (value as Partial<DateTime>).toJSDate
    // As Lucid refuses on its own date columns: a JS Date or a number would
    // reach the driver raw (SQLite would store epoch milliseconds).
    if (typeof toJSDate !== 'function' || value instanceof Date) {
      throw new Error(
        `InboxDigestItem.${attribute}: the value must be a luxon DateTime (DateTime.fromJSDate(date) for a Date)`
      )
    }
    if ((value as DateTime).isValid === false) {
      throw new Error(`InboxDigestItem.${attribute}: an invalid DateTime`)
    }
    const model = row.constructor as LucidModel
    return sqlDateTime(model.query(row.$options).client, toJSDate.call(value))
  },
}

/** MySQL hands booleans back as 0/1. */
const bool = { consume: (value: unknown) => Boolean(value) }

/**
 * One message held for a later send, by owner and tenant (decision 1 of
 * Stage 6): one row per send and channel. `send_id` is the id the send's
 * inbox row was stored under, so the sender finds that row again; the
 * owner columns follow the inbox table's, with "no tenant" stored as `''`,
 * so the unique key works on every database. Times are DATETIME, always
 * written and compared with times computed in JS (`sqlDateTime`).
 */
export class InboxDigestItem extends BaseModel {
  static table = 'inbox_digest_items'

  /**
   * A number on every database: Postgres hands a `bigIncrements` id back
   * as a string, read here as a number (exact up to 2^53).
   */
  @column({ isPrimary: true, consume: (value: unknown) => Number(value) })
  declare id: number

  @column()
  declare notifiableType: string

  @column()
  declare notifiableId: string

  @column()
  declare tenantId: string

  /** The send's id (a v7 uuid): its inbox row's id, when it stored one. */
  @column()
  declare sendId: string

  @column()
  declare kind: InboxDigestItemKind

  /** The preference channel it waits on (`mail`), or `push`. */
  @column()
  declare channel: string

  @column()
  declare category: string | null

  /** The send's `key()`, to find its row after more replacements than it keeps ids of. */
  @column()
  declare itemKey: string | null

  /** The send's `group()`, for the same. */
  @column()
  declare itemGroup: string | null

  /**
   * Plain JSON, read and written in JS: the message's data for a digest,
   * the job for a later send.
   */
  @column({
    prepare: (value: unknown) => (value === undefined ? null : JSON.stringify(value)),
    consume: (value: unknown) => (value === null || value === undefined ? null : parseJson(value)),
  })
  declare data: unknown

  /** Left out of the digest if read by the time it is sent. */
  @column(bool)
  declare unlessRead: boolean

  /** The inbox stores this send for the owner (its verdict allowed it). */
  @column(bool)
  declare inInbox: boolean

  /**
   * The send's inbox row was seen stored. Without it, a row the sender
   * cannot find was never stored (not removed), and the item is sent.
   */
  @column(bool)
  declare rowStored: boolean

  /** A mention, which passes a mute: the sender's mute check leaves it in. */
  @column(bool)
  declare mention: boolean

  /** Failed sends so far; the next try waits 1, 2, 4… minutes, at most 60. */
  @column()
  declare attempts: number

  /** When its digest is due; `null` for a held instant send. */
  @column.dateTime(instant)
  declare digestAt: DateTime | null

  /** The end of an `unlessReadWithin()` wait: never sent before it; `null` without one. */
  @column.dateTime(instant)
  declare waitUntil: DateTime | null

  /** When it is sent: the digest's time, moved past a pause or outside the hours. */
  @column.dateTime(instant)
  declare sendAt: DateTime

  /** The token of the sender that claimed it, until `claimedUntil`. */
  @column()
  declare claimedBy: string | null

  @column.dateTime(instant)
  declare claimedUntil: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
