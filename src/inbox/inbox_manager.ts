import type { EmitterService } from '@adonisjs/core/types'
import type { Database } from '@adonisjs/lucid/database'
import type { ResolvedInboxConfig } from '../types.js'

export class InboxManager {
  constructor(
    readonly config: ResolvedInboxConfig,
    protected db: Database,
    protected emitter: EmitterService
  ) {}
}
