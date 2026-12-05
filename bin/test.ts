// First: keeps Node's own fetch before happy-dom replaces the global.
import '../tests/node_fetch.js'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { assert } from '@japa/assert'
import { configure, processCLIArgs, run } from '@japa/runner'

// Register a DOM so React component tests can run under Node.
GlobalRegistrator.register()

processCLIArgs(process.argv.splice(2))

configure({
  files: ['tests/**/*.spec.ts', 'tests/**/*.spec.tsx'],
  plugins: [assert()],
  // A test that sets an app up migrates its tables: a few ms on SQLite, up to
  // 2 s on a CI's MySQL (more on Postgres than SQLite too), past Japa's
  // default. A timeout there cuts a migration with its lock held, and the
  // next tests fail on that lock.
  timeout: process.env.DB ? 15_000 : 2_000,
})

run()
