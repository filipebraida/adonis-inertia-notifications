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

## The two clients (React and Vue)

`./react` and `./vue` are thin layers over one client core
(`src/client/core`, `src/client/ui`):

- **A change of behaviour goes to the core**, with its test there
  (`tests/client/*.spec.ts`, `tests/client/ui`), and both layers pick it up. A
  timer, a listener, a rule about the url, the focus or the keyboard is
  behaviour.
- **A change of markup** (an element, a class, an attribute, a text) goes
  to **both** layers, with a scenario in `tests/client/parity/`: the
  parity driver runs each scenario on React and on Vue and compares the
  markup. Classes live in `src/client/ui/classes.ts` only.
- A new export goes to both entries (`tests/client/vue/exports.spec.ts`
  fails otherwise), and a new public type to `tests/types/vue_parity.ts`.
- A new prop goes to both layers: a React prop, render prop or callback
  and its Vue prop, slot or event (`tests/types/vue_react_props.ts` fails
  otherwise, until the pair or the reason for a one-sided prop is in its
  table). So does a new key of a texts, classes or options type.
- The Vue components are render functions (`defineComponent` + `h()`) in
  `.ts` files; their tests mount them with `tests/client/vue/harness.ts`,
  which fails a test on any Vue warning.
- What an app writes in a `.vue` template (a slot and its props, an event
  and its payload, `v-model:open`) is compiled by `vue-tsc` in
  `pnpm typecheck`, from `tests/types/vue_templates/`; each wrong form there
  is marked `<!-- @vue-expect-error -->`. A changed slot, event or prop type
  adds its use there.

The Vue example (`examples/vue`) is outside the package, its lint, its
type check and its tests; its README says how to run it against a packed
build. A ` ```vue ` block of the documentation (the README and `docs/`) mirrors a
`<!-- #region readme -->` of a file there (`tests/readme_mirrors.spec.ts`),
so run the example's `npm run typecheck` after changing one.

## Documentation

The README is the front page: what the package is, a first look and how to
install it. Everything else lives in `docs/`, one page per subject. A new fact
goes to the page that owns its subject, not to the README, and it is written
once: other pages link it. The menu in `site/.vitepress/config.ts` lists the
pages. A change to the setup or a new page may also need a line in
`skills/adonis-inertia-notifications/SKILL.md`.

`tests/readme_mirrors.spec.ts` checks the README and `docs/`: every
relative link reaches a file and a heading, no code fence is left open, and a
block tagged `<!-- mirror: … -->` equals the code that compiles.

`site/` turns these pages into the documentation site; its README says how to
run it. Where React and Vue differ, mark the two sides, and the site shows the
one the reader chose. The marks do not show on GitHub:

```md
<!-- react -->

**React**

What only React needs.

<!-- vue -->

**Vue**

What only Vue needs.

<!-- /framework -->
```

Text for both goes after `<!-- /framework -->`, and a heading goes before the
first mark. A page new to `docs/` also needs its line in the menu, in
`site/.vitepress/config.ts`.

## Changelog

A change an app can notice gets a line in `CHANGELOG.md`, which the site also
shows. Under the version goes the date, then the changes by kind, in this
order, leaving out the empty ones: `### Breaking`, `### Deprecated`,
`### Added`, `### Changed`, `### Fixed`, `### Documentation`.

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
