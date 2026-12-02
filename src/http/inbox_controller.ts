import type { HttpContext } from '@adonisjs/core/http'
import { errors as vineErrors } from '@vinejs/vine'

import type { InboxManager, MarkAction } from '../inbox/inbox_manager.js'
import { translatorOf } from '../i18n.js'
import { serializeItem } from '../inbox/serializer.js'
import type {
  ChangeResponse,
  CountsResponse,
  InboxChange,
  ItemResponse,
  ListResponse,
  NotifiableRef,
} from '../types.js'
import { TRANSMIT_UID_HEADER } from '../wire.js'
import { safeUrl } from './safe_url.js'
import {
  batchValidator,
  bulkValidator,
  completeValidator,
  listValidator,
  seenItemsValidator,
} from './validators.js'

/**
 * Thrown inside a handler to end the request with a plain status. Kept
 * internal: the routes answer JSON to `fetch` calls, so they do not go
 * through the app's exception handler (which may render Inertia pages).
 */
class HttpStop extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

type Handler = (ctx: HttpContext, target: NotifiableRef) => Promise<unknown>

/**
 * HTTP side of the inbox. Every handler works on the notifiable of the
 * request, so ownership is never taken from the url: an id that belongs to
 * someone else (or to another tenant) is simply not found.
 */
export class InboxController {
  #listValidator: ReturnType<typeof listValidator>
  #bulkValidator: ReturnType<typeof bulkValidator>

  constructor(protected manager: InboxManager) {
    this.#listValidator = listValidator(manager.config)
    this.#bulkValidator = bulkValidator(manager.config)
  }

  index = this.#handle(async (ctx, target): Promise<ListResponse> => {
    const query = await this.#listValidator.validate(ctx.request.qs())
    const { rows, nextCursor } = await this.manager.list(target, {
      filter: query.filter,
      tab: query.tab,
      category: query.category,
      cursor: query.cursor,
      perPage: query.per_page,
    })
    const translator = translatorOf(ctx)
    return {
      items: rows.map((row) => serializeItem(row, translator, this.manager.config.tabs)),
      nextCursor,
      counts: await this.manager.counts(target),
    }
  })

  counts = this.#handle(async (_ctx, target): Promise<CountsResponse> => {
    return { counts: await this.manager.counts(target) }
  })

  show = this.#handle(async (ctx, target): Promise<ItemResponse> => {
    const row = await this.#find(ctx, target)
    return {
      item: serializeItem(row, translatorOf(ctx), this.manager.config.tabs),
      counts: await this.manager.counts(target),
    }
  })

  /**
   * Single item state changes. The item is looked up first, so an item that
   * is the user's but already in the requested state answers 200 with no
   * ids, while a foreign one answers 404.
   */
  mark(action: Exclude<MarkAction, 'seen'>) {
    return this.#handle(async (ctx, target) => {
      this.#ensureEnabled(action)
      const row = await this.#find(ctx, target)
      const ids = await this.manager.mark(target, [row.id], action, this.#exceptUid(ctx))
      return this.#changed(target, { action, ids })
    })
  }

  complete = this.#handle(async (ctx, target) => {
    if (!this.manager.config.actions.complete) throw new HttpStop(404, 'Not found')
    const row = await this.#find(ctx, target)
    const payload = await completeValidator.validate(ctx.request.all())
    // As in the reference: only an action that declares a result completes
    // the item (an index out of range, or an action without one, is 422).
    if (!row.data.actions?.[payload.action]?.result) {
      throw new vineErrors.E_VALIDATION_ERROR([
        {
          field: 'action',
          message: 'The action does not exist or declares no result',
          rule: 'result',
        },
      ])
    }
    const done = await this.manager.complete(
      target,
      { id: row.id },
      { action: payload.action },
      this.#exceptUid(ctx)
    )
    return this.#changed(target, { action: 'complete', ids: done ? [row.id] : [] })
  })

  /**
   * "Mark all" over the visible list. `before` lets the client limit it to
   * what it had loaded, so items that arrived meanwhile stay untouched.
   */
  markAll(action: 'read' | 'seen' | 'archive') {
    return this.#handle(async (ctx, target) => {
      this.#ensureEnabled(action)
      const payload = await this.#bulkValidator.validate(ctx.request.all())
      const ids = await this.manager.markAll(
        target,
        action,
        {
          before: payload.before,
          category: payload.category,
          tab: payload.tab,
          onlyRead: action === 'archive' && payload.onlyRead === true,
        },
        this.#exceptUid(ctx)
      )
      return this.#changed(target, { action, ids })
    })
  }

  /**
   * Ids of other notifiables are dropped by the manager's scoped query, so a
   * mixed batch still succeeds for the user's own items. With selection
   * turned off (`selectable: false`) the route behaves as if it did not
   * exist, like a disabled action.
   */
  batch = this.#handle(async (ctx, target) => {
    if (!this.manager.config.selectable) throw new HttpStop(404, 'Not found')
    const payload = await batchValidator.validate(ctx.request.all())
    const { action } = payload
    // The validator already knows snoozing; the manager learns it with the
    // snooze routes. Until then the batch answers as for a disabled action.
    if (action === 'snooze' || action === 'unsnooze') throw new HttpStop(404, 'Not found')
    this.#ensureEnabled(action)
    const ids = await this.manager.mark(target, payload.ids, action, this.#exceptUid(ctx))
    return this.#changed(target, { action, ids })
  })

  /**
   * Marks the given items seen, such as the ones a panel showed. Unlike
   * `/batch` it does not depend on `selectable`: the panel needs it whether
   * or not users may select items (the reference's `seenItems`). Seen is
   * always allowed, like `/seen`.
   */
  seenItems = this.#handle(async (ctx, target) => {
    this.#ensureEnabled('seen')
    const payload = await seenItemsValidator.validate(ctx.request.all())
    const ids = await this.manager.mark(target, payload.ids, 'seen', this.#exceptUid(ctx))
    return this.#changed(target, { action: 'seen', ids })
  })

  /**
   * Lets an item be opened through a plain link (emails, a context menu
   * "open in new tab"): it is marked read on the way. A link made before
   * the row moved to the top under a new id (an email, an old tab) still
   * opens it: the lookup also goes by the ids the row had before. An id
   * nobody's row has ever had answers 404, as any unknown id does.
   */
  open = this.#handle(async (ctx, target) => {
    const row = await this.manager.findByAnyId(target, ctx.params.id)
    if (!row) throw new HttpStop(404, 'Not found')
    await this.manager.mark(target, [row.id], 'read', this.#exceptUid(ctx))
    ctx.response.redirect().toPath(safeUrl(row.data.url))
  })

  /**
   * Shared plumbing: resolves the notifiable (401 without one) and turns
   * validation errors and stops into responses.
   */
  #handle(handler: Handler) {
    return async (ctx: HttpContext) => {
      try {
        const target = await this.#target(ctx)
        if (!target) throw new HttpStop(401, 'Unauthenticated')
        return await handler(ctx, target)
      } catch (error) {
        if (error instanceof vineErrors.E_VALIDATION_ERROR) {
          return ctx.response.unprocessableEntity({ errors: error.messages })
        }
        if (error instanceof HttpStop) {
          return ctx.response.status(error.status).send({ message: error.message })
        }
        throw error
      }
    }
  }

  async #target(ctx: HttpContext): Promise<NotifiableRef | null> {
    // Apps usually only initialize auth globally; when the route itself was
    // not authenticated, a silent check loads the user without failing.
    const auth = (ctx as { auth?: { user?: unknown; check?: () => Promise<unknown> } }).auth
    if (auth && auth.user === undefined && typeof auth.check === 'function') {
      try {
        await auth.check()
      } catch (error) {
        // A guard that throws while checking (a store that is down, a
        // malformed token) means "not authenticated": with no user loaded
        // the default rule finds nobody and the route answers 401 rather
        // than a 500. A custom notifiable resolver still gets its say.
        ctx.logger.debug({ err: error }, 'adonis-inertia-notifications: auth check failed')
      }
    }
    return this.manager.targetFor(ctx)
  }

  async #find(ctx: HttpContext, target: NotifiableRef) {
    const row = await this.manager.find(target, ctx.params.id)
    if (!row) throw new HttpStop(404, 'Not found')
    return row
  }

  /**
   * Actions turned off in the config behave as if the route did not exist.
   * Read and seen are always available: they are the inbox itself.
   */
  #ensureEnabled(action: MarkAction) {
    const { actions } = this.manager.config
    const enabled =
      action === 'unread'
        ? actions.unread
        : action === 'archive' || action === 'unarchive'
          ? actions.archive
          : action === 'delete'
            ? actions.delete
            : true
    if (!enabled) throw new HttpStop(404, 'Not found')
  }

  #exceptUid(ctx: HttpContext): string | undefined {
    return ctx.request.header(TRANSMIT_UID_HEADER) || undefined
  }

  async #changed(target: NotifiableRef, change: InboxChange): Promise<ChangeResponse> {
    return { change, counts: await this.manager.counts(target) }
  }
}
