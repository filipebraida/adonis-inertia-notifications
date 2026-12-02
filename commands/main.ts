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
