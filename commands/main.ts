import type { CommandMetaData } from '@adonisjs/core/types/ace'

/**
 * Static index of the commands this package ships. AdonisJS resolves the
 * commands of a package by importing its "commands" entry and calling
 * getMetaData() / getCommand(), so the commands are only loaded on demand.
 */
const commands: Array<{
  commandName: string
  importer: () => Promise<{ default: { serialize(): CommandMetaData } & Function }>
}> = [
  { commandName: 'inbox:prune', importer: () => import('./inbox_prune.js') },
  { commandName: 'inbox:unsnooze', importer: () => import('./inbox_unsnooze.js') },
  { commandName: 'inbox:send', importer: () => import('./inbox_send.js') },
  { commandName: 'inbox:digests:send', importer: () => import('./inbox_digests_send.js') },
  { commandName: 'inbox:announce', importer: () => import('./inbox_announce.js') },
  {
    commandName: 'inbox:announcements:withdraw',
    importer: () => import('./inbox_announcements_withdraw.js'),
  },
  { commandName: 'inbox:push:vapid', importer: () => import('./push_vapid.js') },
  { commandName: 'inbox:push:check', importer: () => import('./push_check.js') },
  { commandName: 'inbox:push:test', importer: () => import('./push_test.js') },
  {
    commandName: 'make:inbox-notification',
    importer: () => import('./make_inbox_notification.js'),
  },
]

let metaDataCache: CommandMetaData[] | null = null

export async function getMetaData(): Promise<CommandMetaData[]> {
  if (metaDataCache) return metaDataCache
  metaDataCache = await Promise.all(
    commands.map(async ({ importer }) => {
      const mod = await importer()
      return mod.default.serialize()
    })
  )
  return metaDataCache
}

export async function getCommand(metaData: CommandMetaData) {
  const match = commands.find(({ commandName }) => commandName === metaData.commandName)
  if (!match) return null
  const mod = await match.importer()
  return mod.default
}
