import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'

/**
 * What the `settings` JSON column holds: the owner's own settings on the
 * `('*', '*')` row, such as when a pause ends. Read and written in JS
 * (after a locked select), never with JSON SQL functions, which differ per
 * dialect.
 */
export type PreferenceSettings = Record<string, unknown> | null

/** Some drivers hand JSON columns back as strings and others as parsed values. */
function parseJson<T>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T
}

/**
 * One stored choice of one notifiable, in one tenant: whether a category
 * reaches it through a channel. No row means the default (on, or off for
 * an opt-in category). `*` stands for every category or every channel:
 *
 * - `(category, channel)`: the choice of one cell;
 * - `('*', channel)`: the channel's own switch, over every category;
 * - `('*', '*')`: the owner's settings (`settings`), such as the pause.
 *
 * The owner columns follow the inbox table's, with "no tenant" stored as
 * `''`, so the unique key works on every database.
 */
export class InboxPreference extends BaseModel {
  static table = 'inbox_preferences'

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare notifiableType: string

  @column()
  declare notifiableId: string

  @column()
  declare tenantId: string

  @column()
  declare category: string

  @column()
  declare channel: string

  /** `null` on a settings row; MySQL hands booleans back as 0/1. */
  @column({ consume: (value: unknown) => (value === null ? null : Boolean(value)) })
  declare enabled: boolean | null

  @column({
    prepare: (value: PreferenceSettings) =>
      value === null || value === undefined ? null : JSON.stringify(value),
    consume: (value: unknown) =>
      value === null || value === undefined ? null : parseJson<PreferenceSettings>(value),
  })
  declare settings: PreferenceSettings

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
