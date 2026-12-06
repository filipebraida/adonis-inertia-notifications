import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Messages held for a later send: a digest, a send that waits to see if it
 * is read, a push that waits. One row per send and channel.
 */
export default class extends BaseSchema {
  protected tableName = 'inbox_digest_items'

  async up() {
    // On MySQL, strings compare exactly (case, accents), as on other databases.
    const exact = (table: { charset(name: string): unknown; collate(name: string): unknown }) => {
      if (this.db.dialect.name !== 'mysql') return
      table.charset('utf8mb4')
      table.collate('utf8mb4_0900_bin')
    }
    this.schema.createTable(this.tableName, (table) => {
      exact(table)
      table.bigIncrements('id')
      table.string('notifiable_type', 100).notNullable()
      table.string('notifiable_id', 100).notNullable()
      table.string('tenant_id', 100).notNullable().defaultTo('')
      // The id of the send's inbox row.
      table.specificType('send_id', 'char(36)').notNullable()
      // digest, redeliver or push.
      table.string('kind', 16).notNullable()
      table.string('channel', 100).notNullable()
      table.string('category', 100).nullable()
      table.string('item_key', 255).nullable()
      table.string('item_group', 255).nullable()
      table.jsonb('data').notNullable()
      table.boolean('unless_read').notNullable().defaultTo(false)
      table.boolean('in_inbox').notNullable().defaultTo(false)
      table.boolean('row_stored').notNullable().defaultTo(false)
      table.boolean('mention').notNullable().defaultTo(false)
      // Failed sends so far.
      table.integer('attempts').notNullable().defaultTo(0)
      table.dateTime('digest_at').nullable()
      table.dateTime('wait_until').nullable()
      table.dateTime('send_at').notNullable()
      // The sender that claimed it, and until when.
      table.specificType('claimed_by', 'char(36)').nullable()
      table.dateTime('claimed_until').nullable()
      table.dateTime('created_at').notNullable()
      table.dateTime('updated_at').notNullable()

      table.unique(['notifiable_type', 'notifiable_id', 'tenant_id', 'send_id', 'channel'], {
        indexName: 'inbox_digest_items_unique',
      })
      table.index(['send_at'], 'inbox_digest_items_send_at')
      table.index(['claimed_by'], 'inbox_digest_items_claimed_by')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
