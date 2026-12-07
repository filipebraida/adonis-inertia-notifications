import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Announcements, stored once for everyone, a tenant or an audience, and
 * each person's state of them (a row only once they act on one).
 */
export default class extends BaseSchema {
  protected tableName = 'inbox_announcements'
  protected statesTableName = 'inbox_announcement_states'

  async up() {
    // On MySQL, strings compare exactly (case, accents), as on other databases.
    const exact = (table: { charset(name: string): unknown; collate(name: string): unknown }) => {
      if (this.db.dialect.name !== 'mysql') return
      table.charset('utf8mb4')
      table.collate('utf8mb4_0900_bin')
    }
    this.schema.createTable(this.tableName, (table) => {
      exact(table)
      table.string('id', 36).primary()
      table.string('unique_key', 255).nullable()
      // An audience of config/inbox.ts with its parameters; null for everyone.
      table.string('audience', 255).nullable()
      // Null for every tenant.
      table.string('tenant_id', 100).nullable()
      table.string('type', 100).notNullable()
      table.string('category').nullable()
      table.jsonb('data').notNullable()
      // When it ends, in epoch milliseconds.
      table.bigInteger('expires_at').nullable()
      table.dateTime('created_at').notNullable()
      table.dateTime('updated_at').notNullable()

      table.unique(['unique_key'], { indexName: 'inbox_announcements_unique_key' })
      table.index(['audience'], 'inbox_announcements_audience')
      table.index(['tenant_id'], 'inbox_announcements_tenant')
      table.index(['expires_at'], 'inbox_announcements_expires_at')
    })

    this.schema.createTable(this.statesTableName, (table) => {
      exact(table)
      table.string('announcement_id', 36).notNullable()
      table.string('notifiable_type', 100).notNullable()
      table.string('notifiable_id', 100).notNullable()
      table.dateTime('read_at').nullable()
      table.dateTime('seen_at').nullable()
      table.dateTime('archived_at').nullable()
      table.dateTime('snoozed_until').nullable()
      // Removed from this person's notification center.
      table.dateTime('dismissed_at').nullable()
      table.dateTime('state_changed_at').notNullable()

      table.primary(['announcement_id', 'notifiable_type', 'notifiable_id'])
      table.index(['notifiable_type', 'notifiable_id'], 'inbox_announcement_states_owner')
      table
        .foreign('announcement_id', 'inbox_announcement_states_announcement')
        .references('id')
        .inTable(this.tableName)
        .onDelete('CASCADE')
    })
  }

  async down() {
    this.schema.dropTable(this.statesTableName)
    this.schema.dropTable(this.tableName)
  }
}
