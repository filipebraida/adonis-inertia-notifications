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
 * The service worker's file; `copy:templates` puts it at
 * `build/src/push/worker.js`, the same relative path as in the sources.
 */
export const PUSH_WORKER_FILE = fileURLToPath(new URL('../src/push/worker.js', import.meta.url))

export default class NotificationsProvider {
  /** The push sign-in listeners, while push is configured. */
  #sessionListeners: SessionListeners | null = null

  constructor(protected app: ApplicationService) {}

  /**
   * Resolved once the config is known, so the model follows the table the
   * app configured without importing the container.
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
    // A previous app in the same process (tests) may have registered routes.
    setInboxUrlResolver(null)

    // The macro lives on the Router class, shared by every app in the process.
    const router = await this.app.container.make('router')
    managers.set(router, manager)
    // For `toRoute()` on messages and toast actions; the cast is because a
    // package cannot know the app's route names.
    setRouteUrlBuilder((name, params, options) => {
      // Only the HTTP server commits the routes: a command or worker would
      // otherwise fail to resolve any name.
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

    // One queue per request, created on first use.
    HttpContext.getter('toast', () => new ToastQueue(), true)

    await this.#wireRealtime(manager)
  }

  /**
   * Tab meta needs JSON functions the package only writes for Postgres,
   * MySQL and SQLite: a wrong database fails the boot, not every first
   * request. Only the config is read; no connection is opened.
   */
  async #checkTabMeta(manager: InboxManager) {
    if (!manager.config.tabs.some((tab) => Object.keys(tab.meta ?? {}).length > 0)) return
    const client = manager.connectionClient()
    if (client) assertTabMetaSupported(client, manager.config.tabs)
  }

  /**
   * Warns, once per column, about a preference channel whose `via` names a
   * channel Facteur's config does not have: its switches would never skip a
   * send. Never fails the boot; skipped when that config cannot be read.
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
    // `push` names web push, known while configured.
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
   * `@adonisjs/limiter` is an optional peer, needed only by `throttle`. A
   * throttle without it, or naming a store it does not have, fails the boot
   * rather than leave every send uncounted.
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
   * Luxon is an optional peer, needed only by digests and notification hours:
   * imported at boot while either is on, so a missing install fails here.
   */
  async #wireLuxon(manager: InboxManager) {
    if (manager.config.digests === null && manager.config.notificationHours === null) return
    manager.setZoneMath(createZoneMath(await loadLuxon()))
  }

  /**
   * Digests, only when configured: the sending class is loaded at boot, so a
   * bad import or a class without the builder or the `deliverBy` entry of a
   * digest channel stops the boot rather than every digest.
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
   * Web push, only when configured. VAPID keys that are not one P-256 pair
   * stop the boot with the fix; the message never quotes a key.
   */
  async #wirePush(manager: InboxManager) {
    const push = manager.config.push
    if (!push) {
      // A block without keys and subject means push is off, said once.
      if (pushWithoutKeys(manager.config)) {
        const logger = await this.app.container.make('logger')
        logger.warn(
          'adonis-inertia-notifications: web push is off: "push" in config/inbox.ts has no keys and no subject (set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT to turn it on)'
        )
        // `fakePush()` may turn push on in a test process: wire the parts anyway.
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
    // A shared browser stops receiving the previous person's pushes on sign-out
    // or a new sign-in, by event name (no @adonisjs/auth import).
    this.#sessionListeners = registerSessionListeners(await this.app.container.make('emitter'), {
      push: manager.push,
      notifiableType: manager.config.notifiableType,
      // Asked lazily: an app sets its resolver after this boot.
      hasNotifiableResolver: () => manager.hasNotifiableResolver(),
      logger: await this.app.container.make('logger'),
    })
    this.#wireTranslator(manager)
  }

  /**
   * A push is translated in its person's locale (`push.localeOf`), else the
   * app's default, when the app has @adonisjs/i18n; resolved on the first push.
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
   * Transmit is an optional peer: its broadcaster module is loaded only when
   * the app registered its provider.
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
   * The app key as a string, or `null`: it keys the identity hash of the
   * shared prop. A string or a Secret depending on the AdonisJS version.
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
   * After every provider started and every preload was imported, so an app's
   * `resolveNotifiableUsing(...)` is set: a missing `push.ownerOf` is warned
   * about at boot, not at the first sign-in. Web environment only.
   */
  async ready() {
    // Sign-ins happen in the web process only (`inbox:push:check` covers the rest).
    if (this.app.getEnvironment() !== 'web') return
    this.#sessionListeners?.checkResolver()
  }

  register() {
    this.app.container.singleton('inbox.manager', async () => {
      // The key is "inbox" because "notifications" belongs to Facteur. A config
      // that already went through defineConfig carries its mark.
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
