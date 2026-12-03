import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Adds the table of notification preferences (and of the pause) to an app
 * that published the create migration of adonis-inertia-notifications
 * before preferences existed. Apps that started later got it from the
 * create migration and never publish this one.
 */
export default class extends BaseSchema {
  protected tableName = 'inbox_preferences'

  async up() {
    // The choices of each notifiable, per tenant like every inbox read: one
    // row a category and channel, '*' standing for every category (the
    // channel's own switch) or both (the owner's settings, such as a pause).
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id')
      table.string('notifiable_type', 100).notNullable()
      table.string('notifiable_id', 100).notNullable()
      table.string('tenant_id', 100).notNullable().defaultTo('')
      table.string('category', 100).notNullable()
      table.string('channel', 100).notNullable()
      // Null on a settings row, and for "the default" should a row need one.
      table.boolean('enabled').nullable()
      // JSON read and written in JS after a locked select, never queried.
      table.jsonb('settings').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()

      // Five columns of 100 characters: 2000 bytes on MySQL's utf8mb4,
      // under its 3072-byte cap on an index key.
      table.unique(['notifiable_type', 'notifiable_id', 'tenant_id', 'category', 'channel'], {
        indexName: 'inbox_preferences_unique',
      })
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
