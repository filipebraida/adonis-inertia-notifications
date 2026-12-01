import { BaseCommand, args, flags } from '@adonisjs/core/ace'
import string from '@adonisjs/core/helpers/string'
import type { CommandOptions } from '@adonisjs/core/types/ace'

import { stubsRoot } from '../stubs/main.js'

export default class MakeInboxNotification extends BaseCommand {
  static commandName = 'make:inbox-notification'
  static description = 'Create a new Facteur notification delivered to the inbox'
  static options: CommandOptions = {}

  @args.string({ description: 'Name of the notification' })
  declare name: string

  @flags.boolean({ description: 'Forcefully overwrite existing files', alias: 'f' })
  declare force?: boolean

  async run() {
    /**
     * "InvoicePaidNotification", "invoice_paid" and "invoice-paid" all mean the
     * same notification, so the suffix is stripped before the stub re-adds it.
     */
    const base = string.pascalCase(this.name).replace(/Notification$/, '')
    const codemods = await this.createCodemods()
    codemods.overwriteExisting = this.force === true
    await codemods.makeUsingStub(stubsRoot, 'make/notification.stub', {
      name: base || string.pascalCase(this.name),
      string,
    })
  }
}
