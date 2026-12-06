import { BaseModel, column } from '@adonisjs/lucid/orm'
import { DateTime } from 'luxon'

import { parseJson } from '../../inbox/inbox_query.js'
import type { InboxData } from '../../types.js'
import { instantOf } from '../visibility.js'

/** `expires_at` is epoch milliseconds (a BIGINT, exact on every database), read and written as a `DateTime`. Anything else is refused, as Lucid refuses it on its own date columns. */
const instant = {
  prepare: (value: unknown, attribute: string) => {
    if (value === null || value === undefined) return null
    if (!DateTime.isDateTime(value)) {
      throw new Error(
        `InboxAnnouncement.${attribute}: the value must be a luxon DateTime (DateTime.fromJSDate(date) for a Date)`
      )
    }
    if (!value.isValid) throw new Error(`InboxAnnouncement.${attribute}: an invalid DateTime`)
    return value.toMillis()
  },
  consume: (value: unknown) => {
    const date = instantOf(value)
    return date === null ? null : DateTime.fromJSDate(date)
  },
}

/** One announcement, stored once for everyone, a tenant or a named audience. Each person's state of it is a row of the states table, written only once they act on it. */
export class InboxAnnouncement extends BaseModel {
  // Overridden by the provider's boot() with the configured table name.
  static table = 'inbox_announcements'

  static selfAssignPrimaryKey = true

  @column({ isPrimary: true })
  declare id: string

  @column()
  declare uniqueKey: string | null

  @column()
  declare audience: string | null

  @column()
  declare tenantId: string | null

  /** `'announcement'`; `'withdrawn'` while a withdrawal or prune deletes its states. */
  @column()
  declare type: string

  @column()
  declare category: string | null

  @column({
    prepare: (value: InboxData) => JSON.stringify(value),
    consume: (value: unknown) => parseJson<InboxData>(value),
  })
  declare data: InboxData

  @column(instant)
  declare expiresAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
