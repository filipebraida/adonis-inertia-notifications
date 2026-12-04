// The create migration exactly as the first release published it, frozen:
// the suite runs it and then 2_inbox_lifecycle (the alter stub), so every
// test runs on the schema of an upgraded app. tests/inbox/schema.spec.ts
// proves that schema is the one the current create stub gives a new app.
// One change since: the tables are binary on MySQL (Stage 7 ruling: exact
// strings on every database), as the stubs now create them.
import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'inbox_notifications'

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
    this.schema.createTable(this.tableName, (table) => {
      exact(table)
      table.string('id').primary()
      // The three owner columns are bounded: together with unique_key they
      // make one index, and MySQL refuses an index key over 3072 bytes
      // (four utf8mb4 columns of 255 characters are 4080).
      table.string('notifiable_type', 100).notNullable().defaultTo('users')
      table.string('notifiable_id', 100).notNullable()
      // Never null: a unique index treats NULLs as distinct, so "no tenant"
      // is stored as '' to make the unique key work the same on every database.
      table.string('tenant_id', 100).notNullable().defaultTo('')
      table.string('type').notNullable()
      table.string('category').nullable()
      table.string('group_key').nullable()
      table.string('unique_key').nullable()
      table.jsonb('data').notNullable()
      table.boolean('quiet').notNullable().defaultTo(false)
      table.dateTime('read_at').nullable()
      table.dateTime('seen_at').nullable()
      table.dateTime('archived_at').nullable()
      table.jsonb('result').nullable()
      // Reserved for later phases; unused in v1 to avoid extra migrations.
      table.dateTime('snoozed_until').nullable()
      table.dateTime('collapses_until').nullable()
      table.jsonb('collapsed').nullable()
      table.dateTime('created_at').notNullable()
      table.dateTime('updated_at').notNullable()

      table.unique(['notifiable_type', 'notifiable_id', 'tenant_id', 'unique_key'], {
        indexName: 'inbox_notifications_unique_key',
      })
      table.index(
        ['notifiable_type', 'notifiable_id', 'tenant_id', 'archived_at', 'id'],
        'inbox_notifications_list'
      )
      table.index(['notifiable_type', 'notifiable_id', 'read_at'], 'inbox_notifications_read')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
