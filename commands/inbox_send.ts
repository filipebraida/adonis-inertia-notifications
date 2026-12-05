import { args, BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * A notification class `inbox:send` can try out: one with
 * `static sample(to)`, which gives the params the real flow would pass,
 * given the notifiable (to use their name or language).
 */
type Sampleable = Function & {
  options: { name: string }
  sample(to: unknown): unknown
}

/** What `inbox:send` needs of Facteur (the container's `notifications.manager`). */
type FacteurLike = {
  discoverer: { discoverNotifications(): Promise<Function[]> }
  notification(notification: Function): {
    params(params: unknown): {
      to(notifiable: unknown): {
        throwOnError(value: boolean): {
          send(): Promise<{
            results: Array<{ channel: string; status: 'success' | 'failed'; error?: unknown }>
          }>
        }
      }
    }
  }
}

/**
 * Sends one of the app's notifications to a user, to see how it looks: the
 * bell, the toast, the page, the mail. The notifications are the classes
 * Facteur found in `app/` that have `static sample(to)`, named by their
 * `options.name`; the user comes from
 * `findNotifiable` in `config/inbox.ts`. Every channel of the notification
 * runs, as on a real send, and each one is printed: `inbox: sent`,
 * `mail: failed (reason)`. Asks for what is left out.
 *
 * @example
 *   node ace inbox:send
 *   node ace inbox:send member-invited ana@example.com
 */
export default class InboxSend extends BaseCommand {
  static commandName = 'inbox:send'
  static description =
    'Send one of the app notifications to a user, with the sample data of its class'
  static options: CommandOptions = { startApp: true }

  @args.string({
    description: 'The notification, by its options.name',
    required: false,
  })
  declare notification?: string

  @args.string({
    description: 'The user who gets it, as findNotifiable looks them up (an id, an email)',
    required: false,
  })
  declare user?: string

  async run() {
    if (!this.app.container.hasBinding('notifications.manager' as any)) {
      return this.#fail(
        'Facteur is not set up: install and configure @facteurjs/adonisjs to send notifications'
      )
    }
    const facteur = (await this.app.container.make('notifications.manager' as any)) as FacteurLike
    const manager = await this.app.container.make('inbox.manager')
    const findNotifiable = manager.config.findNotifiable
    if (findNotifiable === null) {
      return this.#fail(
        'Add "findNotifiable" to config/inbox.ts, to look the user up from what is typed: findNotifiable: (search) => User.find(search)'
      )
    }

    const samples = new Map<string, Sampleable>()
    for (const notification of await facteur.discoverer.discoverNotifications()) {
      const candidate = notification as Sampleable
      if (typeof candidate.sample !== 'function') continue
      samples.set(candidate.options.name, candidate)
    }
    const names = [...samples.keys()]
    if (names.length === 0) {
      return this.#fail(
        'No notification class has a "static sample(to)": add one, giving the params, to try it out'
      )
    }

    const name = this.notification ?? (await this.prompt.choice('Which notification?', names)) ?? ''
    const notification = samples.get(name)
    if (!notification) {
      return this.#fail(`Unknown notification "${name}". Known: ${names.join(', ')}`)
    }

    const search = (this.user ?? (await this.prompt.ask('Send it to')) ?? '').trim()
    const notifiable = await findNotifiable(search)
    if (notifiable === null || notifiable === undefined) {
      return this.#fail(`No user found for "${search}"`)
    }

    const params = await notification.sample(notifiable)
    const { results } = await facteur
      .notification(notification)
      .params(params)
      .to(notifiable)
      .throwOnError(false)
      .send()
    for (const result of results) {
      if (result.status === 'success') {
        this.logger.info(`${result.channel}: sent`)
      } else {
        this.logger.error(`${result.channel}: failed (${reasonOf(result.error)})`)
        this.exitCode = 1
      }
    }
    if (this.exitCode !== 1) this.logger.success(`Sent "${name}" to "${search}"`)
  }

  #fail(message: string) {
    this.logger.error(message)
    this.exitCode = 1
  }
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
