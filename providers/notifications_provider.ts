import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { HttpContext, Router } from '@adonisjs/core/http'
import type { ApplicationService } from '@adonisjs/core/types'

import { defineConfig, PUSH_CHANNEL, pushWithoutKeys } from '../src/define_config.js'
import { E_INBOX_INVALID_CONFIG } from '../src/errors.js'
import { loadLuxon } from '../src/digests/luxon.js'
import { createZoneMath } from '../src/digests/zone_math.js'
import { missingBuilders, missingDeliverBy } from '../src/digests/digest_manager.js'
import { InboxDigestItem } from '../src/digests/models/inbox_digest_item.js'
import { InboxAnnouncement } from '../src/announcements/models/inbox_announcement.js'
import { InboxNotification } from '../src/inbox/models/inbox_notification.js'
import { InboxMute } from '../src/inbox/models/inbox_mute.js'
import { InboxPreference } from '../src/inbox/models/inbox_preference.js'
import { PushSubscription } from '../src/push/models/push_subscription.js'
import { vapidKeyProblem } from '../src/push/keys.js'
import { registerSessionListeners, type SessionListeners } from '../src/push/session_listeners.js'
import { InboxManager } from '../src/inbox/inbox_manager.js'
import { assertTabMetaSupported } from '../src/inbox/inbox_query.js'
import { createThrottle, type LimiterManagerLike } from '../src/inbox/throttle.js'
import { registerInboxRoutes, type InboxRoutesOptions } from '../src/http/routes.js'
import { setActiveManager, setInboxUrlResolver, setRouteUrlBuilder } from '../src/registry.js'
import { ToastQueue } from '../src/toast/toast_queue.js'
import type { InboxConfig, ResolvedInboxConfig } from '../src/types.js'
import type { Translator } from '../src/i18n.js'
import type { TransmitLike } from '../src/realtime/transmit_broadcaster.js'

const managers = new WeakMap<Router, InboxManager>()

/**
 * The service worker's file. Read from this entry, which stays at
 * `providers/` in the build as in the sources, so the path is right in
 * both: `copy:templates` puts the file at `build/src/push/worker.js`.
 */
export const PUSH_WORKER_FILE = fileURLToPath(new URL('../src/push/worker.js', import.meta.url))

export default class NotificationsProvider {
  /** The push sign-in listeners, while push is configured. */
  #sessionListeners: SessionListeners | null = null

  constructor(protected app: ApplicationService) {}

  /**
   * Resolved once the config is known so the model follows the table the
   * app configured, without the model importing the container.
   */
  async boot() {
    const manager = await this.app.container.make('inbox.manager')
    InboxNotification.table = manager.config.table
    InboxMute.table = manager.config.mutesTable
    InboxPreference.table = manager.config.preferencesTable
    PushSubscription.table = manager.config.pushTable
    InboxDigestItem.table = manager.config.digestTable
    InboxAnnouncement.table = manager.config.announcementsTable
    await this.#checkTabMeta(manager)
    await this.#wireLuxon(manager)
    await this.#warnUnknownChannels(manager)
    await this.#wireThrottle(manager)
    await this.#wirePush(manager)
    await this.#wireDigests(manager)
    setActiveManager(manager)
    // A previous app in the same process (tests) may have registered its
    // routes; until this one does, the url falls back to the config.
    setInboxUrlResolver(null)

    // Each router remembers its own manager: the macro lives on the Router
    // class, which is shared by every app in the process (tests boot many).
    const router = await this.app.container.make('router')
    managers.set(router, manager)
    // For `toRoute()` on messages and toast actions. The builder's types
    // only accept the route names of the app being compiled, which a
    // package cannot know, hence the cast.
    setRouteUrlBuilder((name, params, options) => {
      // Only the HTTP server commits the routes, and the url builder knows
      // none before that: a command or a worker that sends a notification
      // would fail to resolve any name. Ace's own route commands do the same.
      if (!router.commited) router.commit()
      const urlFor = router.urlBuilder.urlFor as unknown as (...args: unknown[]) => string
      return urlFor(name, params, options)
    })
    Router.macro('notifications', function (this: Router, opts?: InboxRoutesOptions) {
      const owner = managers.get(this)
      if (!owner) {
        throw new Error('router.notifications() needs the notifications provider to be booted')
      }
      return registerInboxRoutes(this, owner, opts)
    })

    // One queue per request: the getter is a singleton on each context,
    // created the first time a toast is queued or read.
    HttpContext.getter('toast', () => new ToastQueue(), true)

    await this.#wireRealtime(manager)
  }

  /**
   * Tab meta needs JSON functions the package only writes for Postgres,
   * MySQL and SQLite. Checked here so a wrong database fails the boot rather
   * than every user's first request. Only the connection config is read
   * (the inbox uses the default connection): no connection is opened, so
   * commands that never touch the database are unaffected.
   */
  async #checkTabMeta(manager: InboxManager) {
    if (!manager.config.tabs.some((tab) => Object.keys(tab.meta ?? {}).length > 0)) return
    const client = manager.connectionClient()
    if (client) assertTabMetaSupported(client, manager.config.tabs)
  }

  /**
   * A preference channel whose `via` names a channel Facteur's config
   * (`config/notifications.ts`) does not have: its switches save and never
   * skip a send. One warning per column, never a failure: Facteur's config
   * is another file, and an app may build it another way. Nothing is
   * checked when that config cannot be read. `inbox` is always known (the
   * inbox applies its own column), and so is `push` while web push is
   * configured.
   */
  async #warnUnknownChannels(manager: InboxManager) {
    const preferences = manager.config.preferences
    if (!preferences) return
    const facteur = this.app.config.get<unknown>('notifications', null)
    const channels =
      typeof facteur === 'object' && facteur !== null
        ? (facteur as { channels?: unknown }).channels
        : undefined
    if (typeof channels !== 'object' || channels === null) return
    // `push` names web push (decision 14 of Stage 5), known while configured.
    const known = new Set([
      ...Object.keys(channels),
      'inbox',
      ...(manager.config.push || pushWithoutKeys(manager.config) ? [PUSH_CHANNEL] : []),
    ])
    let logger: { warn(message: string): void } | null = null
    for (const channel of preferences.channels) {
      const unknown = channel.via.filter((name) => !known.has(name))
      if (unknown.length === 0) continue
      logger ??= await this.app.container.make('logger')
      logger.warn(
        `adonis-inertia-notifications: the preference channel "${channel.key}" covers ${unknown
          .map((name) => `"${name}"`)
          .join(
            ', '
          )}, which config/notifications.ts does not configure: its switches never skip a send (set its "via" to the Facteur channel names)`
      )
    }
  }

  /**
   * `@adonisjs/limiter` is an optional peer, needed only by `throttle`: it is
   * resolved from the container (`limiter.manager`, bound by its provider)
   * when a throttle is configured, and never touched otherwise. A throttle
   * without it, or naming a store it does not have, fails the boot rather
   * than leave every send uncounted.
   */
  async #wireThrottle(manager: InboxManager) {
    const { throttle, throttleStore } = manager.config
    if (Object.keys(throttle).length === 0) return
    if (!this.app.container.hasBinding('limiter.manager')) {
      throw new E_INBOX_INVALID_CONFIG([
        '"throttle" needs @adonisjs/limiter: install it with "node ace add @adonisjs/limiter"',
      ])
    }
    const limiter = (await this.app.container.make('limiter.manager' as any)) as LimiterManagerLike
    const stores = limiter.config?.stores
    if (throttleStore && stores && !Object.hasOwn(stores, throttleStore)) {
      throw new E_INBOX_INVALID_CONFIG([
        `throttleStore "${throttleStore}" is not a store of config/limiter.ts`,
      ])
    }
    manager.setThrottle(createThrottle(limiter, { throttle, throttleStore }))
  }

  /**
   * Luxon is an optional peer (decision 10 of Stage 6), needed only by the
   * time math of digests and notification hours: imported at boot while
   * either is on, so a missing install fails here rather than on the first
   * send, and never imported otherwise.
   */
  async #wireLuxon(manager: InboxManager) {
    if (manager.config.digests === null && manager.config.notificationHours === null) return
    manager.setZoneMath(createZoneMath(await loadLuxon()))
  }

  /**
   * Digests, only when configured: the class that sends them is loaded
   * now (`digests.notification`, else the package's), so a bad import or a
   * class without the builder or the `deliverBy` entry of a digest channel
   * stops the boot rather than every digest. Facteur is the container's `notifications.manager`
   * (`@facteurjs/adonisjs`), resolved on the first `sendDue()`. Digests are
   * translated with `@adonisjs/i18n` when the app has it, as pushes are.
   */
  async #wireDigests(manager: InboxManager) {
    if (manager.config.digests === null) return
    let notification
    try {
      notification = await manager.digests.notificationClass()
    } catch (error) {
      throw new E_INBOX_INVALID_CONFIG(
        [`"digests.notification" could not be imported: ${(error as Error)?.message}`],
        { cause: error }
      )
    }
    if (typeof notification !== 'function') {
      throw new E_INBOX_INVALID_CONFIG([
        '"digests.notification" must import a class (a subclass of InboxDigestNotification) as its default export',
      ])
    }
    const missing = missingBuilders(notification, manager.config)
    if (missing.length > 0) {
      throw new E_INBOX_INVALID_CONFIG([
        `the digest class ${notification.name || '(anonymous)'} has no ${missing
          .map((channel) => `as${channel.charAt(0).toUpperCase()}${channel.slice(1)}Message()`)
          .join(', ')}, which "digests.channels" needs`,
      ])
    }
    const undelivered = missingDeliverBy(notification, manager.config)
    if (undelivered.length > 0) {
      throw new E_INBOX_INVALID_CONFIG([
        `the digest class ${notification.name || '(anonymous)'} has no deliverBy entry for ${undelivered.join(', ')}, which "digests.channels" needs (Facteur would never run it)`,
      ])
    }
    if (this.app.container.hasBinding('notifications.manager' as any)) {
      manager.digests.useFacteur(() => this.app.container.make('notifications.manager' as any))
    }
    if (this.app.container.hasBinding('i18n')) {
      manager.digests.useTranslator(async (locale) => {
        const i18n = (await this.app.container.make('i18n' as any)) as {
          locale(locale?: string): Translator & { locale: string }
          getSupportedLocaleFor(language: string): string | null
        }
        const supported = locale === undefined ? null : i18n.getSupportedLocaleFor(locale)
        const translator = supported === null ? i18n.locale() : i18n.locale(supported)
        return { translator, lang: translator.locale }
      })
    }
  }

  /**
   * Web push, only when configured (nothing is read otherwise): VAPID keys
   * that are not one P-256 pair stop the boot with the fix (decision 18
   * of Stage 5), rather than fail every push; the message never quotes a
   * key. The worker file is read once, for its route and its version.
   */
  async #wirePush(manager: InboxManager) {
    const push = manager.config.push
    if (!push) {
      // A block without its keys and subject (a machine whose environment
      // has none): push is off, said once so a deploy that forgot them shows.
      if (pushWithoutKeys(manager.config)) {
        const logger = await this.app.container.make('logger')
        logger.warn(
          'adonis-inertia-notifications: web push is off: "push" in config/inbox.ts has no keys and no subject (set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT to turn it on)'
        )
        // Never used while push is off; `fakePush()` of ./testing turns
        // push on in such a test process, where its pushes are translated,
        // the worker is served and the listeners run as with keys (each of
        // them does nothing while push is off).
        await this.#wirePushParts(manager)
      }
      return
    }
    const problem = vapidKeyProblem(push.publicKey, push.privateKey)
    if (problem !== null) throw new E_INBOX_INVALID_CONFIG([problem])
    await this.#wirePushParts(manager)
  }

  /** The worker's source, the session listeners and the translator. */
  async #wirePushParts(manager: InboxManager) {
    manager.push.useWorker(await readFile(PUSH_WORKER_FILE, 'utf8'))
    // A shared browser stops receiving the previous person's pushes on a
    // sign-out or another user's sign-in (decision 13 of Stage 5): by event
    // name, without importing @adonisjs/auth.
    this.#sessionListeners = registerSessionListeners(await this.app.container.make('emitter'), {
      push: manager.push,
      notifiableType: manager.config.notifiableType,
      // Asked when the app is ready (`ready()`) and at each sign-in: an app
      // sets its resolver after this boot, in a preload or a provider.
      hasNotifiableResolver: () => manager.hasNotifiableResolver(),
      logger: await this.app.container.make('logger'),
    })
    this.#wireTranslator(manager)
  }

  /**
   * A push is translated in its person's locale (`push.localeOf`), else
   * the app's default one (a stored row carries none), when the app has
   * @adonisjs/i18n; resolved on the first push, not at boot. A locale the
   * app does not support falls back as the i18n manager says.
   */
  #wireTranslator(manager: InboxManager) {
    if (!this.app.container.hasBinding('i18n')) return
    manager.push.useTranslator(async (locale) => {
      const i18n = (await this.app.container.make('i18n' as any)) as {
        locale(locale?: string): Translator & { locale: string }
        getSupportedLocaleFor(language: string): string | null
      }
      const supported = locale === undefined ? null : i18n.getSupportedLocaleFor(locale)
      const translator = supported === null ? i18n.locale() : i18n.locale(supported)
      return { translator, lang: translator.locale }
    })
  }

  /**
   * Transmit is an optional peer: it is only used when the app registered
   * its provider, and the broadcaster module is loaded only then, so an app
   * without it never pulls in any realtime code.
   */
  async #wireRealtime(manager: InboxManager) {
    if (manager.config.realtime === false) return
    if (!this.app.container.hasBinding('transmit')) return

    const transmit = (await this.app.container.make('transmit' as any)) as TransmitLike
    const { TransmitBroadcaster, authorizeInboxChannels } =
      await import('../src/realtime/transmit_broadcaster.js')
    manager.setBroadcaster(new TransmitBroadcaster(transmit))
    authorizeInboxChannels(transmit, manager)
  }

  /**
   * The app key, as a string, or `null` when the app has none: it keys the
   * identity hash of the shared prop (`InboxManager.identityOf`). Read
   * loosely: depending on the AdonisJS version it is a string or a Secret.
   */
  #appKey(): string | null {
    const key = this.app.config.get<unknown>('app.appKey', null)
    const value =
      typeof key === 'object' && key !== null && 'release' in key
        ? (key as { release(): unknown }).release()
        : key
    return typeof value === 'string' && value !== '' ? value : null
  }

  /**
   * After every provider started and every preload was imported: an app
   * that names its owners with `resolveNotifiableUsing(...)` has done it
   * by now, so a missing `push.ownerOf` is warned about at boot, not at
   * the first sign-in that carries a device cookie. A resolver set later
   * still (in a module imported lazily) is caught at that sign-in. Only in
   * the `web` environment, where sign-ins happen.
   */
  async ready() {
    // Sign-ins happen in the web process only: a command, a worker or a
    // test suite booting the app is not told (`inbox:push:check` says it).
    if (this.app.getEnvironment() !== 'web') return
    this.#sessionListeners?.checkResolver()
  }

  register() {
    this.app.container.singleton('inbox.manager', async () => {
      // The config key is "inbox" because "notifications" belongs to Facteur.
      // A config that already went through defineConfig carries its mark and
      // is returned as is; anything else (including a missing file) is
      // resolved with defaults.
      const raw = this.app.config.get<InboxConfig | ResolvedInboxConfig>('inbox', {})
      const config = defineConfig(raw as InboxConfig)
      const db = await this.app.container.make('lucid.db')
      const emitter = await this.app.container.make('emitter')
      const logger = await this.app.container.make('logger')
      const manager = new InboxManager(config, db, emitter, logger)
      manager.setIdentitySecret(this.#appKey())
      return manager
    })
  }
}
