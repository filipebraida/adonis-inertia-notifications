import { args, BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

import type { AnnouncementAudience } from '../src/announcements/audiences.js'

const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 }

/**
 * Publishes an announcement from the terminal: `inbox.announcements.publish()`
 * with a title and the options as flags. The texts are stored as typed:
 * they are translated only when they are keys of the app's translations.
 * Prints the id; exits 1 with the error when the announcement is refused,
 * and while announcements are off.
 */
export default class InboxAnnounce extends BaseCommand {
  static commandName = 'inbox:announce'
  static description =
    'Publish an announcement to everyone, a tenant or an audience (prints its id)'
  static options: CommandOptions = { startApp: true }

  @args.string({ description: 'Its title (a translation key, or the text itself)' })
  declare title: string

  @flags.string({ description: 'Its body' })
  declare body?: string

  @flags.string({ description: 'The link it opens' })
  declare url?: string

  @flags.string({ description: 'Its icon name' })
  declare icon?: string

  @flags.string({ description: 'Its category (a person who switched it off does not see it)' })
  declare category?: string

  @flags.string({
    description: 'An audience of the config, with its parameters: name or name:p1,p2',
  })
  declare audience?: string

  @flags.string({ description: 'The tenant it shows in (every tenant without it)' })
  declare tenant?: string

  @flags.string({
    description: 'When it ends: 30m, 12h, 7d from now, or an ISO date (2027-01-31T18:00:00Z)',
  })
  declare expires?: string

  @flags.string({ description: 'Publishes once: running it again with the key prints the same id' })
  declare key?: string

  async run() {
    // Imported here: `node ace` loads every command module to list it.
    const { DateTime } = await import('luxon')
    const { InboxMessage } = await import('../src/inbox/inbox_message.js')
    const manager = await this.app.container.make('inbox.manager')
    if (!manager.announcements.enabled) {
      this.logger.error('Announcements are off: set "announcements" in config/inbox.ts')
      this.exitCode = 1
      return
    }
    let expiresAt: Date | undefined
    if (this.expires !== undefined) {
      const end = endOf(this.expires, manager.announcements.now(), (iso) => DateTime.fromISO(iso))
      if (end === null) {
        this.logger.error(
          `--expires must be a whole number of minutes, hours or days ahead (30m, 12h, 7d) or an ISO date, not "${this.expires}"`
        )
        this.exitCode = 1
        return
      }
      expiresAt = end
    }

    const message = InboxMessage.make(this.title)
    if (this.body !== undefined) message.body(this.body)
    if (this.url !== undefined) message.url(this.url)
    if (this.icon !== undefined) message.icon(this.icon)
    if (this.category !== undefined) message.category(this.category)
    try {
      const announcement = await manager.announcements.publish(message, {
        audience: audienceOf(this.audience),
        tenantId: this.tenant,
        expiresAt,
        key: this.key,
      })
      this.logger.success(`Published announcement ${announcement.id}`)
    } catch (error) {
      const code = (error as { code?: unknown })?.code
      if (typeof code !== 'string' || !code.startsWith('E_INBOX_')) throw error
      this.logger.error((error as Error).message)
      this.exitCode = 1
    }
  }
}

/** `name` alone, or `name:p1,p2` as the name and its parameters. */
function audienceOf(given: string | undefined): AnnouncementAudience | undefined {
  if (given === undefined) return undefined
  const colon = given.indexOf(':')
  if (colon === -1) return given
  return [given.slice(0, colon), ...given.slice(colon + 1).split(',')]
}

/** `30m`, `12h`, `7d` after `now`, or an ISO date; `null` when it is neither. */
function endOf(
  given: string,
  now: Date,
  fromIso: (iso: string) => { isValid: boolean; toJSDate(): Date }
): Date | null {
  const relative = /^(\d+)([mhd])$/.exec(given)
  if (relative) {
    const amount = Number(relative[1])
    if (amount <= 0) return null
    return new Date(now.getTime() + amount * UNITS[relative[2]])
  }
  const date = fromIso(given)
  return date.isValid ? date.toJSDate() : null
}
