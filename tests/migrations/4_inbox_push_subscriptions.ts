import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The browsers each person turned web push on in. A device belongs to the
 * person in every tenant, so there is no tenant column.
 */
export default class extends BaseSchema {
  protected tableName = 'inbox_push_subscriptions'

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
      table.string('notifiable_type', 100).notNullable()
      table.string('notifiable_id', 100).notNullable()
      // The endpoint can be long; its SHA-256 is the unique key.
      table.text('endpoint').notNullable()
      table.specificType('endpoint_hash', 'char(64)').notNullable()
      table.string('p256dh', 100).notNullable()
      table.string('auth', 50).notNullable()
      // The site the browser subscribed from, for the push's link.
      table.string('origin', 255).nullable()
      table.text('user_agent').nullable()
      table.dateTime('expires_at').nullable()
      // The VAPID key it subscribed with: a new key needs a new subscription.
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
