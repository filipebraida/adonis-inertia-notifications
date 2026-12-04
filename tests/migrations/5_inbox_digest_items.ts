import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Adds the table of held messages (digests) to an app that published the
 * create migration of adonis-inertia-notifications before digests existed.
 * Apps that started later got it from the create migration and never
 * publish this one.
 */
export default class extends BaseSchema {
  protected tableName = 'inbox_digest_items'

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
    // Messages held for a later send: a digest, a send that waits to see
    // whether it is read (unlessReadWithin), a push that waits. One row per
    // send and channel, by owner and tenant ('' without one).
    this.schema.createTable(this.tableName, (table) => {
      exact(table)
      // Rows come and go all day: a 64-bit id never runs out.
      table.bigIncrements('id')
      table.string('notifiable_type', 100).notNullable()
      table.string('notifiable_id', 100).notNullable()
      table.string('tenant_id', 100).notNullable().defaultTo('')
      // The id the send stored its inbox row under (a v7 uuid).
      table.specificType('send_id', 'char(36)').notNullable()
      // digest, redeliver or push.
      table.string('kind', 16).notNullable()
      table.string('channel', 100).notNullable()
      table.string('category', 100).nullable()
      // The send's key and group, as long as the inbox table's columns.
      table.string('item_key', 255).nullable()
      table.string('item_group', 255).nullable()
      // JSON read and written in JS, never queried.
      table.jsonb('data').notNullable()
      table.boolean('unless_read').notNullable().defaultTo(false)
      table.boolean('in_inbox').notNullable().defaultTo(false)
      // Whether the send's inbox row was stored: set by the inbox, or by the
      // hold when the row was there first. A row never stored is not a row
      // removed: the sender sends such an item rather than drop it.
      table.boolean('row_stored').notNullable().defaultTo(false)
      // A mention passes a mute: the sender's mute check leaves it in.
      table.boolean('mention').notNullable().defaultTo(false)
      // Failed sends so far: the next try waits 1, 2, 4… minutes, at most 60.
      table.integer('attempts').notNullable().defaultTo(0)
      // DATETIME on MySQL: no session zone, no 2038 end. Always compared
      // with a time computed in JS, never the database's clock.
      table.dateTime('digest_at').nullable()
      // The end of an unlessReadWithin() wait: a digest item waiting to be
      // read never goes before it, whatever the frequency becomes.
      table.dateTime('wait_until').nullable()
      table.dateTime('send_at').notNullable()
      // The sender that claimed it, until when.
      table.specificType('claimed_by', 'char(36)').nullable()
      table.dateTime('claimed_until').nullable()
      table.dateTime('created_at').notNullable()
      table.dateTime('updated_at').notNullable()

      // Four columns of 100 characters and one of 36: 1744 bytes on
      // MySQL's utf8mb4, under its 3072-byte cap on an index key.
      table.unique(['notifiable_type', 'notifiable_id', 'tenant_id', 'send_id', 'channel'], {
        indexName: 'inbox_digest_items_unique',
      })
      table.index(['send_at'], 'inbox_digest_items_send_at')
      // A sender reads back what it claimed by its token, every minute.
      // The owner needs no index of its own: the unique key starts with it.
      table.index(['claimed_by'], 'inbox_digest_items_claimed_by')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
