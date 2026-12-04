import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Adds the announcements tables to an app that published the create
 * migration of adonis-inertia-notifications before announcements existed.
 * Apps that started later got them from the create migration and never
 * publish this one.
 */
export default class extends BaseSchema {
  protected tableName = 'inbox_announcements'
  protected statesTableName = 'inbox_announcement_states'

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
    // An announcement is stored once, for everyone, a tenant or a named
    // audience; each person's state of it lives in the states table.
    this.schema.createTable(this.tableName, (table) => {
      exact(table)
      // A v7 uuid minted when it is published.
      table.string('id', 36).primary()
      // Makes a publication idempotent: null without one (any number of them).
      table.string('unique_key', 255).nullable()
      // An audience of the config with its parameters (name:param,param);
      // null for everyone.
      table.string('audience', 255).nullable()
      // Null for every tenant.
      table.string('tenant_id', 100).nullable()
      table.string('type', 100).notNullable()
      table.string('category').nullable()
      // The message's data, as the inbox table keeps it: read in JS, never queried.
      table.jsonb('data').notNullable()
      // The end as an instant: epoch milliseconds, exact on every database
      // (no zone, no daylight saving hour, no second cut off). Always
      // compared with a time computed in JS, never the database's clock.
      table.bigInteger('expires_at').nullable()
      table.dateTime('created_at').notNullable()
      table.dateTime('updated_at').notNullable()

      table.unique(['unique_key'], { indexName: 'inbox_announcements_unique_key' })
      table.index(['audience'], 'inbox_announcements_audience')
      table.index(['tenant_id'], 'inbox_announcements_tenant')
      table.index(['expires_at'], 'inbox_announcements_expires_at')
    })

    // Each person's state of an announcement, in every tenant: a row only
    // once they act on it. No column shares a name with the announcements
    // table, so the lists can join the two without naming tables.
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
      // When this state last changed: the revision of the lists reads it.
      table.dateTime('state_changed_at').notNullable()

      // 36 + 100 + 100 characters: 944 bytes on MySQL's utf8mb4, under its
      // 3072-byte cap on an index key.
      table.primary(['announcement_id', 'notifiable_type', 'notifiable_id'])
      // Forgetting an owner removes their states.
      table.index(['notifiable_type', 'notifiable_id'], 'inbox_announcement_states_owner')
      // Hygiene only: the package deletes states itself, and SQLite applies
      // the cascade only with its foreign keys pragma on.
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
