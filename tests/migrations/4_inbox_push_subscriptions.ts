import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Adds the table of web push subscriptions to an app that published the
 * create migration of adonis-inertia-notifications before push existed.
 * Apps that started later got it from the create migration and never
 * publish this one.
 */
export default class extends BaseSchema {
  protected tableName = 'inbox_push_subscriptions'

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
    // The browsers a person turned push on in: a device belongs to the
    // person, in every tenant, so there is no tenant column.
    this.schema.createTable(this.tableName, (table) => {
      exact(table)
      table.string('id', 36).primary()
      table.string('notifiable_type', 100).notNullable()
      table.string('notifiable_id', 100).notNullable()
      // Up to 2048 characters, past what MySQL indexes: its SHA-256 is the key.
      table.text('endpoint').notNullable()
      table.specificType('endpoint_hash', 'char(64)').notNullable()
      // The browser's keys, URL-safe base64: a P-256 point and 16 bytes.
      table.string('p256dh', 100).notNullable()
      table.string('auth', 50).notNullable()
      // Where the browser subscribed from, for the absolute link of a push
      // (null when the request gave no http(s) origin: push.url is then used).
      table.string('origin', 255).nullable()
      table.text('user_agent').nullable()
      // A DATETIME on MySQL: a browser may name a time past 2038.
      table.dateTime('expires_at').nullable()
      // The VAPID key the browser subscribed with: a rotated key needs a new subscription.
      table.string('vapid_public_key', 100).notNullable()
      table.dateTime('created_at').notNullable()
      table.dateTime('updated_at').notNullable()

      table.unique(['endpoint_hash'], { indexName: 'inbox_push_subscriptions_endpoint_hash' })
      table.index(
        ['notifiable_type', 'notifiable_id', 'updated_at'],
        'inbox_push_subscriptions_owner'
      )
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
