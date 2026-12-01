import app from '@adonisjs/core/services/app'
import type { NormalizeConstructor } from '@adonisjs/core/types/helpers'
import type { BaseModel } from '@adonisjs/lucid/orm'

import { defineConfig } from '../../define_config.js'
import type { InboxConfig, InboxCounts, NotifiableRef, ResolvedInboxConfig } from '../../types.js'
import { type InboxQuery, inboxQuery } from '../inbox_query.js'

/**
 * What the mixin adds to each instance of the model.
 */
export interface InboxNotifiable {
  inboxTarget(): NotifiableRef
  inbox(): InboxQuery
  inboxCounts(): Promise<InboxCounts>
}

type WithInbox<T extends NormalizeConstructor<typeof BaseModel>> = {
  new (...args: any[]): InstanceType<T> & InboxNotifiable
} & Omit<T, 'constructor'>

/**
 * Adds `inbox()` and `inboxCounts()` to the notifiable model, for code that
 * already holds the user (jobs, commands, other controllers).
 *
 * The app is looked up on every call instead of being captured once: tests
 * boot several apps, and a captured reference would stay on the first one.
 */
export function withInbox() {
  // Annotated because the inferred class type drags in Lucid internals that
  // cannot be named in the emitted declarations.
  return <T extends NormalizeConstructor<typeof BaseModel>>(superclass: T): WithInbox<T> => {
    class ModelWithInbox extends superclass implements InboxNotifiable {
      /**
       * Always tenantless: a model instance has no request to take a tenant
       * from. Tenant-scoped reads go through the manager with a full target.
       */
      inboxTarget(): NotifiableRef {
        // Read straight from the config because `inbox()` must stay
        // synchronous, and the manager can only be resolved asynchronously.
        const raw = app.config.get<InboxConfig | ResolvedInboxConfig>('inbox', {})
        const { notifiableType } = defineConfig(raw as InboxConfig)
        return { type: notifiableType, id: String((this as any).id), tenantId: null }
      }

      /**
       * The items of this notifiable, already scoped by type and id. Extra
       * `where` calls only narrow it; an `orWhere` has to go inside a grouped
       * `where((q) => ...)`, or it would reach rows of other notifiables.
       */
      inbox(): InboxQuery {
        return inboxQuery(this.inboxTarget())
      }

      async inboxCounts(): Promise<InboxCounts> {
        const manager = await app.container.make('inbox.manager')
        return manager.counts(this.inboxTarget())
      }
    }
    return ModelWithInbox as unknown as WithInbox<T>
  }
}
