/**
 * Compile-only (`pnpm typecheck`, tsconfig.types.json): an app listening to
 * `inbox:preferences_changed` gets its payload typed, through the
 * `EventsList` augmentation the package's types bring. Never executed.
 */
import type { EmitterService } from '@adonisjs/core/types'
import type { InboxPreferencesChanged } from 'adonis-inertia-notifications'

export function listen(emitter: EmitterService) {
  emitter.on('inbox:preferences_changed', (event) => {
    const payload: InboxPreferencesChanged = event
    const mail: boolean | undefined = event.channels.mail
    const tenant: string | null = event.target.tenantId
    return { payload, mail, tenant }
  })
}

export async function emitWrong(emitter: EmitterService) {
  // @ts-expect-error the payload names its target
  await emitter.emit('inbox:preferences_changed', { categories: {}, channels: {} })
}
