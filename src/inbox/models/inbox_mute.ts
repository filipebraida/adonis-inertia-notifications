import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'

/**
 * A group (a thread) one notifiable muted, in one tenant: new items of that
 * group skip the inbox. The owner columns follow the inbox table's, with
 * "no tenant" stored as `''`, so the unique key works on every database.
 */
export class InboxMute extends BaseModel {
  // Overridden by the provider's boot() with the configured table name.
  static table = 'inbox_mutes'

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare notifiableType: string

  @column()
  declare notifiableId: string

  @column()
  declare tenantId: string

  @column()
  declare groupKey: string

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime
}
