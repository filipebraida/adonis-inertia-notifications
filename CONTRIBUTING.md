# Contributing

## Checks

```sh
pnpm test        # lint + the whole suite (SQLite, happy-dom)
pnpm test:pg     # the same suite on Postgres (PG_HOST, PG_PORT, PG_USER, PG_PASSWORD, PG_DATABASE)
pnpm test:mysql  # the same suite on MySQL 8 (MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE)
pnpm typecheck
pnpm build
```

Write the failing test first, and explain the why of a change in comments
only where it is not obvious.

## Trying a change in a real app

The package can be installed from a local checkout. With pnpm, inject it so
the app keeps a single copy of React and Inertia (a symlink would resolve
them from this repo and break the hooks):

```jsonc
// the app's package.json
{
  "dependencies": {
    "adonis-inertia-notifications": "file:../adonis-notifications",
  },
  "dependenciesMeta": {
    "adonis-inertia-notifications": { "injected": true },
  },
}
```

After each change here:

```sh
pnpm build                     # in this repo
pnpm install                   # in the app, to copy the new build
rm -rf node_modules/.vite      # in the app: Vite keeps the old pre-bundle
```

`node ace configure adonis-inertia-notifications` runs the configure hook
against the app. A `file:` dependency only resolves on your machine, so do
not commit the app's lockfile with it.
