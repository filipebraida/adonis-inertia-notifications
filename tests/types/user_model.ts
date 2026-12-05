/**
 * What `#models/user` gives the documentation's examples (tsconfig.types.json maps
 * it here): an app's Lucid user, composed with `withInbox()`, with the
 * columns the examples read. Compile-only.
 */
export default class User {
  declare id: number
  declare email: string
  declare locale: string | null
  declare timezone: string | null
  // The announcements example's audiences read these.
  declare role: string
  declare plan: string | null
  declare static find: (id: string | number) => Promise<User | null>
  declare static findBy: (column: string, value: unknown) => Promise<User | null>

  // The types project's mail channel is the test channel (`{ to }`); an
  // app's Facteur mail channel takes `{ email }`, as the documentation shows.
  notificationTargets() {
    return { inbox: { notifiableId: String(this.id) }, mail: { to: this.email } }
  }
}
