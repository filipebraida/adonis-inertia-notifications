import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Brings a table made by the first create migration of
 * adonis-inertia-notifications to the schema of snoozing, muting,
 * collapsing and throttling. Apps that started later got all of it from
 * the create migration and never publish this one.
 */
export default class extends BaseSchema {
  protected tableName = 'inbox_notifications'
  protected mutesTableName = 'inbox_mutes'

  async up() {
    // MySQL compares strings without regard to case and accents by default
    // (and trailing spaces, under an older PAD SPACE collation): every
    // table is binary there, so tenants, owners, keys, groups and audiences
    // match exactly, as on the other databases (tenant "Acme" must never
    // read tenant "acme"'s notifications). MySQL 8's binary collation pads
    // nothing (utf8mb4_bin would take "x" for "x ").
    const exact = (table: { charset(name: string): unknown; collate(name: string): unknown }) => {
      if (this.db.dialect.name !== 'mysql') return
      table.charset('utf8mb4')
      table.collate('utf8mb4_0900_bin')
    }
    this.schema.alterTable(this.tableName, (table) => {
      // Stored past its category's throttle, so it arrived without a toast.
      table.boolean('throttled').notNullable().defaultTo(false)
      // The Snoozed tab and the check for snoozes that are due.
      table.index(
        ['notifiable_type', 'notifiable_id', 'tenant_id', 'snoozed_until'],
        'inbox_notifications_snoozed'
      )
      // The sweep of every owner's ended snoozes (the inbox:unsnooze command).
      table.index(['snoozed_until'], 'inbox_notifications_snoozed_until')
      // The open collapsing item of a group.
      table.index(
        ['notifiable_type', 'notifiable_id', 'tenant_id', 'group_key', 'collapses_until'],
        'inbox_notifications_collapse'
      )
      // The by-key actions for every recipient (updateAll, retractAll...):
      // every row with a key, in id order. 255 + 255 characters, at most
      // 2040 bytes on MySQL's utf8mb4.
      table.index(['unique_key', 'id'], 'inbox_notifications_key')
    })

    // The groups each notifiable muted, per tenant like every inbox read.
    this.schema.createTable(this.mutesTableName, (table) => {
      exact(table)
      table.increments('id')
      table.string('notifiable_type', 100).notNullable()
      table.string('notifiable_id', 100).notNullable()
      table.string('tenant_id', 100).notNullable().defaultTo('')
      table.string('group_key', 255).notNullable()
      table.dateTime('created_at').notNullable()

      table.unique(['notifiable_type', 'notifiable_id', 'tenant_id', 'group_key'], {
        indexName: 'inbox_mutes_unique',
      })
    })
  }

  async down() {
    this.schema.dropTable(this.mutesTableName)
    this.schema.alterTable(this.tableName, (table) => {
      table.dropIndex(
        ['notifiable_type', 'notifiable_id', 'tenant_id', 'group_key', 'collapses_until'],
        'inbox_notifications_collapse'
      )
      table.dropIndex(
        ['notifiable_type', 'notifiable_id', 'tenant_id', 'snoozed_until'],
        'inbox_notifications_snoozed'
      )
      table.dropIndex(['unique_key', 'id'], 'inbox_notifications_key')
      table.dropIndex(['snoozed_until'], 'inbox_notifications_snoozed_until')
      table.dropColumn('throttled')
    })
  }
}
