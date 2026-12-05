import User from '#models/user'
import { BaseSeeder } from '@adonisjs/lucid/seeders'

/** The two people of the example: sign in as one, send to the other. */
export default class extends BaseSeeder {
  async run() {
    await User.updateOrCreateMany('email', [
      { fullName: 'Alice Martin', email: 'alice@example.com', password: 'secret-password' },
      { fullName: 'Bob Silva', email: 'bob@example.com', password: 'secret-password' },
    ])
  }
}
