import { configPkg } from '@adonisjs/eslint-config'

// The preset lints `**/*.ts` only; the React components and their specs
// are `.tsx`, so the same rules cover them too.
const withTsx = (config) =>
  config.files?.includes('**/*.ts') ? { ...config, files: [...config.files, '**/*.tsx'] } : config

export default [
  { ignores: ['build', 'coverage', 'playground', 'examples', 'site'] },
  ...configPkg().map(withTsx),
  // The size fixtures are named after the report rows (`react-first-screen`).
  { files: ['size/fixtures/*.ts'], rules: { '@unicorn/filename-case': 'off' } },
]
