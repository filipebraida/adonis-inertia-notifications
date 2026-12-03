// Adapted from inertiaui/notifications (src/Console/VapidCommand.php), MIT, © Protone Media B.V.
import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

import { generateVapidKeys } from '../src/push/keys.js'

/**
 * Generates one VAPID key pair for web push and prints it with the lines
 * that use it: the three environment variables, their declaration in
 * `start/env.ts` and the `push` block of `config/inbox.ts`. Unlike the
 * reference, it writes no file (decision 17 of Stage 5): the app's `.env`
 * is the app's, so the command is safe to run anywhere, and there is
 * nothing to overwrite (no `--force`). It needs no app boot, no database.
 * This output is the only place the package ever prints a private key.
 */
export default class PushVapid extends BaseCommand {
  static commandName = 'inbox:push:vapid'
  static description =
    'Generate a VAPID key pair for web push and print the env lines and config to use it (writes no file)'
  static options: CommandOptions = { startApp: false }

  async run() {
    const keys = generateVapidKeys()
    const lines = [
      'Add these lines to the environment of the app (its .env, or your deploy):',
      '',
      `VAPID_PUBLIC_KEY=${keys.publicKey}`,
      `VAPID_PRIVATE_KEY=${keys.privateKey}`,
      'VAPID_SUBJECT=mailto:you@example.com',
      '',
      'Replace the subject with a mailto: address or an https:// URL of your own where a push service can reach you (not localhost nor example.com, which Apple refuses).',
      '',
      'Declare them in start/env.ts, optional so a machine without them still boots (push is then off):',
      '',
      '  VAPID_PUBLIC_KEY: Env.schema.string.optional(),',
      '  VAPID_PRIVATE_KEY: Env.schema.string.optional(),',
      '  VAPID_SUBJECT: Env.schema.string.optional(),',
      '',
      "Read them in config/inbox.ts (import env from '#start/env'):",
      '',
      '  push: {',
      "    publicKey: env.get('VAPID_PUBLIC_KEY'),",
      "    privateKey: env.get('VAPID_PRIVATE_KEY'),",
      "    subject: env.get('VAPID_SUBJECT'),",
      '  },',
      '',
      'The private key is a secret: keep it out of version control and logs. Rotating the keys makes every device subscribe again.',
      'Then check the setup with "node ace inbox:push:check".',
    ]
    for (const line of lines) this.logger.log(line)
  }
}
