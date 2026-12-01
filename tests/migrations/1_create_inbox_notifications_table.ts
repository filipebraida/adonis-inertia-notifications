import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'inbox_notifications'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.string('id').primary()
      table.string('notifiable_type').notNullable().defaultTo('users')
      table.string('notifiable_id').notNullable()
      // Never null: a unique index treats NULLs as distinct, so "no tenant"
      // is stored as '' to make the unique key work the same on every database.
      table.string('tenant_id').notNullable().defaultTo('')
      table.string('type').notNullable()
      table.string('category').nullable()
      table.string('group_key').nullable()
      table.string('unique_key').nullable()
      table.jsonb('data').notNullable()
      table.boolean('quiet').notNullable().defaultTo(false)
      table.timestamp('read_at').nullable()
      table.timestamp('seen_at').nullable()
      table.timestamp('archived_at').nullable()
      table.jsonb('result').nullable()
      // Reserved for later phases; unused in v1 to avoid extra migrations.
      table.timestamp('snoozed_until').nullable()
      table.timestamp('collapses_until').nullable()
      table.jsonb('collapsed').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()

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
