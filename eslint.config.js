import { configPkg } from '@adonisjs/eslint-config'

// The preset lints `**/*.ts` only; the React components and their specs
// are `.tsx`, so the same rules cover them too.
const withTsx = (config) =>
  config.files?.includes('**/*.ts') ? { ...config, files: [...config.files, '**/*.tsx'] } : config

export default [{ ignores: ['build', 'coverage', 'playground', 'examples'] }, ...configPkg().map(withTsx)]
