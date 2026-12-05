/**
 * The route names the package's tests and the documentation's examples use,
 * declared the way an app's generated `.adonisjs/server/routes.d.ts` declares
 * its own. `routeUrl()` and `toRoute()` take their names and params from
 * `RoutesList`, as AdonisJS's `urlFor` does. Never imported by the package:
 * an app's names come from its own generated file.
 */
import '@adonisjs/core/types/http'

type ParamValue = string | number | bigint | boolean

type TestRoutes = {
  ALL: {
    'invoices.show': { paramsTuple: [ParamValue]; params: { id: ParamValue } }
    'invoices.receipt': { paramsTuple: [ParamValue]; params: { id: ParamValue } }
    'issues.show': { paramsTuple: [ParamValue]; params: { id: ParamValue } }
    'home': { paramsTuple?: []; params?: {} }
  }
  GET: {
    'invoices.show': { paramsTuple: [ParamValue]; params: { id: ParamValue } }
    'issues.show': { paramsTuple: [ParamValue]; params: { id: ParamValue } }
    'home': { paramsTuple?: []; params?: {} }
  }
  POST: {
    'invoices.receipt': { paramsTuple: [ParamValue]; params: { id: ParamValue } }
  }
}

declare module '@adonisjs/core/types/http' {
  export interface RoutesList extends TestRoutes {}
}
